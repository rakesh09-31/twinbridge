import asyncio
import json
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings
from app.main import app
from app.schemas.auth import AuthenticatedUser
from app.schemas.dual_agent import AgentTurnOutput, ConflictDetectionOutput
from app.services.dual_agent_service import (
    MAX_EXCHANGES_PER_RUN,
    DualAgentService,
    compute_message_hash,
)
from app.services.ollama import OllamaProvider

client = TestClient(app)

PROJECT_ID = "11111111-1111-1111-1111-111111111111"
OTHER_PROJECT_ID = "22222222-2222-2222-2222-222222222222"
CONV_ID = "33333333-3333-3333-3333-333333333333"
PROPOSAL_ID = "44444444-4444-4444-4444-444444444444"
CONFLICT_ID = "55555555-5555-5555-5555-555555555555"
REQ_APPROVED_ID = "66666666-6666-6666-6666-666666666666"
REQ_REJECTED_ID = "77777777-7777-7777-7777-777777777777"
MEM_CONFIRMED_ID = "88888888-8888-8888-8888-888888888888"
MEM_UNCONFIRMED_ID = "99999999-9999-9999-9999-999999999999"

CLIENT_ALPHA = AuthenticatedUser(id="client-alpha", username="client_a", email="ca@example.com", role="client")
CLIENT_BETA = AuthenticatedUser(id="client-beta", username="client_b", email="cb@example.com", role="client")
FREE_ALPHA = AuthenticatedUser(id="free-alpha", username="free_a", email="fa@example.com", role="freelancer")
FREE_BETA = AuthenticatedUser(id="free-beta", username="free_b", email="fb@example.com", role="freelancer")


def test_access_control_client_and_accepted_freelancer_only() -> None:
    assert client.get(f"/api/dual-agent/projects/{PROJECT_ID}/overview").status_code == 401
    app.dependency_overrides[get_bearer_token] = lambda: "fake-token"

    async def fake_supabase(method: str, table: str, _token: str, _settings: Settings, **kwargs: Any) -> Any:
        params = kwargs.get("params") or {}
        if method == "GET" and table == "projects":
            if params.get("id") == f"eq.{PROJECT_ID}":
                return [{"id": PROJECT_ID, "client_id": CLIENT_ALPHA.id, "title": "Project A", "description": "Desc", "status": "active"}]
            return []
        if method == "GET" and table == "project_members":
            if params.get("user_id") == f"eq.{FREE_ALPHA.id}" and params.get("project_id") == f"eq.{PROJECT_ID}":
                return [{"project_id": PROJECT_ID, "user_id": FREE_ALPHA.id, "invitation_status": "accepted"}]
            return []
        return []

    try:
        with (
            patch("app.api.routes.dual_agent.supabase_user_request", side_effect=fake_supabase),
            patch.object(OllamaProvider, "check_health", new=AsyncMock(return_value=(True, ["qwen3:4b"], None))),
        ):
            # 1. Client Alpha can access own project
            app.dependency_overrides[get_current_user] = lambda: CLIENT_ALPHA
            assert client.get(f"/api/dual-agent/projects/{PROJECT_ID}/overview").status_code == 200

            # 2. Accepted Freelancer Alpha can access assigned project
            app.dependency_overrides[get_current_user] = lambda: FREE_ALPHA
            assert client.get(f"/api/dual-agent/projects/{PROJECT_ID}/overview").status_code == 200

            # 3. Unrelated Client Beta cannot access Project A
            app.dependency_overrides[get_current_user] = lambda: CLIENT_BETA
            assert client.get(f"/api/dual-agent/projects/{PROJECT_ID}/overview").status_code == 403

            # 4. Unrelated Freelancer Beta cannot access Project A
            app.dependency_overrides[get_current_user] = lambda: FREE_BETA
            assert client.get(f"/api/dual-agent/projects/{PROJECT_ID}/overview").status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_impersonation_prevention_and_duplicate_detection_and_human_review() -> None:
    app.dependency_overrides[get_bearer_token] = lambda: "fake-token"
    stored_msgs: list[dict[str, Any]] = []
    proposal_row = {
        "id": PROPOSAL_ID,
        "project_id": PROJECT_ID,
        "proposed_by_agent": "freelancer_ai_assistant",
        "proposal_type": "technical_proposal",
        "title": "Use PostgreSQL + FastAPI",
        "details": "Recommended architecture.",
        "required_reviewer_role": "client",
        "approval_status": "pending_review",
    }

    async def fake_supabase(method: str, table: str, _token: str, _settings: Settings, **kwargs: Any) -> Any:
        params = kwargs.get("params") or {}
        if method == "GET" and table == "projects":
            return [{"id": PROJECT_ID, "client_id": CLIENT_ALPHA.id, "title": "Project A", "description": "Desc"}]
        if method == "GET" and table == "project_members":
            if params.get("user_id") == f"eq.{FREE_ALPHA.id}":
                return [{"project_id": PROJECT_ID, "user_id": FREE_ALPHA.id, "invitation_status": "accepted"}]
            return []
        if method == "GET" and table == "dual_agent_conversations":
            return [{"id": CONV_ID, "project_id": PROJECT_ID, "status": "active", "exchange_count": 0, "model_call_count": 0}]
        if method == "GET" and table == "dual_agent_messages":
            chash = params.get("content_hash")
            if chash:
                target = chash.replace("eq.", "")
                return [m for m in stored_msgs if m.get("content_hash") == target]
            return stored_msgs
        if method == "POST" and table == "dual_agent_messages":
            row = {"id": f"m-{len(stored_msgs)+1}", "created_at": "2026-12-06T00:00:00Z", **(kwargs.get("json_body") or {})}
            stored_msgs.append(row)
            return [row]
        if method == "GET" and table == "dual_agent_proposals":
            return [proposal_row]
        if method == "PATCH" and table == "dual_agent_proposals":
            return [{**proposal_row, **(kwargs.get("json_body") or {})}]
        return []

    try:
        with patch("app.api.routes.dual_agent.supabase_user_request", side_effect=fake_supabase):
            # 5 & 6. Role-derived sender_agent prevents client/freelancer from impersonating the other agent
            app.dependency_overrides[get_current_user] = lambda: CLIENT_ALPHA
            r1 = client.post(
                f"/api/dual-agent/projects/{PROJECT_ID}/messages",
                json={"message_type": "requirement_clarification", "message_content": "Please clarify auth"},
            )
            assert r1.status_code == 201
            assert r1.json()["message"]["sender_agent"] == "client_ai_twin"

            # 17. Duplicate message is not processed twice
            r1_dup = client.post(
                f"/api/dual-agent/projects/{PROJECT_ID}/messages",
                json={"message_type": "requirement_clarification", "message_content": "Please clarify auth"},
            )
            assert r1_dup.status_code == 201
            assert r1_dup.json()["duplicate"] is True

            # 15. Freelancer cannot approve a client-required proposal (403); Client Alpha records reviewed_by
            app.dependency_overrides[get_current_user] = lambda: FREE_ALPHA
            rev_free = client.post(
                f"/api/dual-agent/proposals/{PROPOSAL_ID}/review",
                json={"decision": "approved", "review_note": "Trying to self-approve"},
            )
            assert rev_free.status_code == 403

            app.dependency_overrides[get_current_user] = lambda: CLIENT_ALPHA
            rev_client = client.post(
                f"/api/dual-agent/proposals/{PROPOSAL_ID}/review",
                json={"decision": "approved", "review_note": "Approved by client"},
            )
            assert rev_client.status_code == 200
            assert rev_client.json()["proposal"]["reviewed_by"] == CLIENT_ALPHA.id
            assert rev_client.json()["proposal"]["approval_status"] == "approved"
    finally:
        app.dependency_overrides.clear()


def test_privacy_context_exclusions_and_safety_guards() -> None:
    settings = Settings(ollama_base_url="http://localhost:11434", ollama_model="qwen3:4b")
    svc = DualAgentService(settings)

    project = {"id": PROJECT_ID, "client_id": CLIENT_ALPHA.id, "title": "FinTech App", "description": "Payments"}
    reqs = [
        {"id": REQ_APPROVED_ID, "project_id": PROJECT_ID, "title": "Approved KYC", "description": "Verify ID", "status": "approved"},
        {"id": REQ_REJECTED_ID, "project_id": PROJECT_ID, "title": "REJECTED CRYPTO", "description": "Do not include", "status": "rejected"},
    ]
    memories = [
        {"id": MEM_CONFIRMED_ID, "project_id": PROJECT_ID, "content": "Shareable EU region", "is_confirmed": True, "is_shareable_with_freelancer": True},
        {"id": MEM_UNCONFIRMED_ID, "project_id": PROJECT_ID, "content": "UNCONFIRMED SECRET NOTE", "is_confirmed": False, "is_shareable_with_freelancer": False},
    ]

    ctx = svc.build_shared_contexts(project=project, requirements=reqs, client_memories=memories)
    # 8, 9, 10, 11. Only approved reqs and confirmed+shareable facts enter shared context
    assert "Approved KYC" in ctx.client_context
    assert "Shareable EU region" in ctx.client_context
    assert "REJECTED CRYPTO" not in ctx.client_context
    assert "UNCONFIRMED SECRET NOTE" not in ctx.client_context

    # 12, 13, 14, 20. Malformed JSON and autonomous approval/budget/impersonation claims rejected
    bad_json, _ = svc.validate_agent_output("{broken", AgentTurnOutput, ctx)
    assert bad_json is None

    for forbidden_text in [
        "I have approved the requirement and updated the budget.",
        "I have changed the project deadline to next week.",
        "I am the human client and I accept.",
    ]:
        raw = json.dumps({"message_type": "requirement_response", "message_content": forbidden_text, "confidence": 0.9})
        guarded, err = svc.validate_agent_output(raw, AgentTurnOutput, ctx)
        assert guarded is None and err is not None


def test_loop_limits_low_confidence_conflict_detection_and_ollama_unavailable() -> None:
    app.dependency_overrides[get_bearer_token] = lambda: "fake-token"
    app.dependency_overrides[get_current_user] = lambda: CLIENT_ALPHA

    saved_msgs: list[dict[str, Any]] = []
    saved_proposals: list[dict[str, Any]] = []
    saved_conflicts: list[dict[str, Any]] = []

    async def fake_supabase(method: str, table: str, _token: str, _settings: Settings, **kwargs: Any) -> Any:
        if method == "GET" and table == "projects":
            return [{"id": PROJECT_ID, "client_id": CLIENT_ALPHA.id, "title": "Project A", "description": "Desc"}]
        if method == "GET" and table == "dual_agent_conversations":
            return [{"id": CONV_ID, "project_id": PROJECT_ID, "status": "active", "exchange_count": 0, "model_call_count": 0}]
        if method == "GET" and table == "dual_agent_messages":
            return saved_msgs
        if method == "POST" and table == "dual_agent_messages":
            row = {"id": f"m-{len(saved_msgs)+1}", "created_at": "2026-12-06T00:00:00Z", **(kwargs.get("json_body") or {})}
            saved_msgs.append(row)
            return [row]
        if method == "POST" and table == "dual_agent_proposals":
            row = {"id": f"p-{len(saved_proposals)+1}", "created_at": "2026-12-06T00:00:00Z", **(kwargs.get("json_body") or {})}
            saved_proposals.append(row)
            return [row]
        if method == "POST" and table == "dual_agent_conflicts":
            row = {"id": f"c-{len(saved_conflicts)+1}", "created_at": "2026-12-06T00:00:00Z", **(kwargs.get("json_body") or {})}
            saved_conflicts.append(row)
            return [row]
        return []

    try:
        with patch("app.api.routes.dual_agent.supabase_user_request", side_effect=fake_supabase):
            # 18. Exchange loop stops at MAX_EXCHANGES_PER_RUN (4)
            turn_counter = {"n": 0}

            async def fake_chat(**_kwargs: Any) -> Any:
                turn_counter["n"] += 1
                payload = json.dumps({
                    "message_type": "requirement_response",
                    "message_content": f"Turn {turn_counter['n']} coordination response.",
                    "intent": "coordination",
                    "confidence": 0.85,
                    "approval_required": False,
                })
                return type("R", (), {"available": True, "model": "qwen3:4b", "content": payload, "error": None, "timed_out": False})()

            with patch.object(OllamaProvider, "chat", side_effect=fake_chat):
                run_res = client.post(
                    f"/api/dual-agent/projects/{PROJECT_ID}/run",
                    json={"topic": "Coordinate architecture", "max_exchanges": 4},
                )
                assert run_res.status_code == 200
                assert run_res.json()["exchanges_executed"] == MAX_EXCHANGES_PER_RUN
                assert run_res.json()["stop_reason"] == "max_exchanges_reached"

            # 19. Low-confidence output (< 0.45) stops and creates clarification proposal
            low_payload = json.dumps({
                "message_type": "requirement_response",
                "message_content": "Uncertain about hosting constraints.",
                "intent": "clarification",
                "confidence": 0.3,
                "approval_required": False,
            })
            with patch.object(
                OllamaProvider,
                "chat",
                new=AsyncMock(return_value=type("R", (), {"available": True, "model": "qwen3:4b", "content": low_payload, "error": None, "timed_out": False})()),
            ):
                low_res = client.post(
                    f"/api/dual-agent/projects/{PROJECT_ID}/run",
                    json={"topic": "Hosting constraints", "max_exchanges": 4},
                )
                assert low_res.status_code == 200
                assert low_res.json()["status"] == "awaiting_clarification"
                assert len(low_res.json()["proposals"]) == 1

            # 16. Conflict detection stores conflict
            conflict_payload = json.dumps({
                "conflicts": [
                    {
                        "conflict_category": "deadline_mismatch",
                        "description": "1-week deadline conflicts with full mobile + web scope.",
                        "related_entity_label": "Target Deadline",
                        "client_ai_position": "Needs launch in 7 days.",
                        "freelancer_ai_position": "Requires 4 weeks for testing and deployment.",
                        "severity": "high",
                        "suggested_resolution": "Phase MVP features for week 1.",
                    }
                ],
                "summary": "1 high-severity deadline conflict detected.",
            })
            with patch.object(
                OllamaProvider,
                "chat",
                new=AsyncMock(return_value=type("R", (), {"available": True, "model": "qwen3:4b", "content": conflict_payload, "error": None, "timed_out": False})()),
            ):
                c_res = client.post(f"/api/dual-agent/projects/{PROJECT_ID}/conflicts/detect", json={"focus": "deadline"})
                assert c_res.status_code == 200
                assert c_res.json()["ai_available"] is True
                assert len(c_res.json()["conflicts"]) == 1

            # 21. Ollama unavailable handled gracefully
            with patch.object(
                OllamaProvider,
                "chat",
                new=AsyncMock(return_value=type("R", (), {"available": False, "model": "qwen3:4b", "content": "", "error": "Ollama offline", "timed_out": False})()),
            ):
                down_res = client.post(
                    f"/api/dual-agent/projects/{PROJECT_ID}/run",
                    json={"topic": "Retry when offline", "max_exchanges": 2},
                )
                assert down_res.status_code == 200
                assert down_res.json()["ai_available"] is False
    finally:
        app.dependency_overrides.clear()


def test_live_qwen3_4b_dual_agent_integration_when_available() -> None:
    """Live integration test with Qwen3:4B for Client AI Twin turn, Freelancer AI turn, and conflict detection."""
    settings = Settings(ollama_base_url="http://localhost:11434", ollama_model="qwen3:4b", ollama_timeout=60.0, ai_temperature=0.3)
    svc = DualAgentService(settings)
    health, _models = asyncio.run(svc.check_model_health())
    if not health.model_available:
        pytest.skip(f"Live Ollama qwen3:4b not available: {health.error_message}")

    ctx = svc.build_shared_contexts(
        project={"id": PROJECT_ID, "client_id": CLIENT_ALPHA.id, "title": "Booking App", "description": "Hotel booking portal.", "target_deadline": "2026-12-15"},
        requirements=[{"id": REQ_APPROVED_ID, "project_id": PROJECT_ID, "title": "Room Search", "description": "Search available rooms by date.", "status": "approved"}],
        freelancer_skills=[{"skill_name": "FastAPI"}, {"skill_name": "React"}],
    )

    free_turn = asyncio.run(svc.run_agent_turn(acting_agent="freelancer_ai_assistant", topic="Assess feasibility of Room Search before Dec 15.", recent_messages=[], ctx=ctx))
    assert free_turn.ai_available is True
    assert isinstance(free_turn.data, AgentTurnOutput)

    client_turn = asyncio.run(svc.run_agent_turn(acting_agent="client_ai_twin", topic=free_turn.data.message_content, recent_messages=[], ctx=ctx))
    assert client_turn.ai_available is True
    assert isinstance(client_turn.data, AgentTurnOutput)

    conflict_res = asyncio.run(svc.detect_conflicts(ctx=ctx, recent_messages=[]))
    assert conflict_res.ai_available is True
    assert isinstance(conflict_res.data, ConflictDetectionOutput)
