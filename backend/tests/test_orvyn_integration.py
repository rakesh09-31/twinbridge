"""Comprehensive Phase 6 tests for ORVYN AI integration in TwinBridge."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.auth import get_bearer_token, get_current_user  # noqa: E402
from app.core.config import Settings, get_settings  # noqa: E402
from app.main import app  # noqa: E402
from app.schemas.auth import AuthenticatedUser  # noqa: E402
from app.services.ollama import OllamaProvider, OllamaResult  # noqa: E402
from app.services.orvyn_adapter import OrvynAdapter  # noqa: E402

PROJECT_A = "11111111-1111-4111-8111-111111111111"
PROJECT_B = "22222222-2222-4222-8222-222222222222"
CLIENT_A_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
CLIENT_B_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
FREELANCER_A_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
FREELANCER_OTHER_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
CONV_CLIENT_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
CONV_FREE_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff"

CLIENT_A = AuthenticatedUser(
    id=CLIENT_A_ID,
    email="client_a@example.com",
    role="client",
    full_name="Client A",
    username="client_a",
)
CLIENT_B = AuthenticatedUser(
    id=CLIENT_B_ID,
    email="client_b@example.com",
    role="client",
    full_name="Client B",
    username="client_b",
)
FREELANCER_A = AuthenticatedUser(
    id=FREELANCER_A_ID,
    email="freelancer_a@example.com",
    role="freelancer",
    full_name="Freelancer A",
    username="freelancer_a",
    primary_skill="Full-Stack Python & React",
)
FREELANCER_OTHER = AuthenticatedUser(
    id=FREELANCER_OTHER_ID,
    email="freelancer_other@example.com",
    role="freelancer",
    full_name="Other Freelancer",
    username="freelancer_other",
    primary_skill="Mobile",
)


def _settings() -> Settings:
    return Settings(
        environment="development",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_secret_key="sb_secret_test",
        ollama_base_url="http://127.0.0.1:11434",
        ollama_model="qwen3:4b",
        ollama_timeout=90.0,
    )


class _OrvynMockDB:
    """In-memory Supabase REST simulator enforcing project ownership & role isolation."""

    def __init__(self) -> None:
        self.seq = 1
        self.projects = [
            {
                "id": PROJECT_A,
                "client_id": CLIENT_A_ID,
                "title": "Customer Insights Portal",
                "project_title": "Customer Insights Portal",
                "description": "Private analytics portal for Client A.",
                "status": "in_progress",
                "budget_min": 5000,
                "budget_max": 8000,
                "currency": "USD",
                "target_deadline": "2027-03-01",
            },
            {
                "id": PROJECT_B,
                "client_id": CLIENT_B_ID,
                "title": "Client B Secret Project",
                "project_title": "Client B Secret Project",
                "description": "Restricted project for Client B.",
                "status": "open",
            },
        ]
        self.project_members = [
            {"id": "pm-1", "project_id": PROJECT_A, "user_id": FREELANCER_A_ID, "invitation_status": "accepted"},
        ]
        self.profiles = [
            {"id": FREELANCER_A_ID, "primary_skill": "FastAPI & React", "bio": "Senior Python engineer"},
        ]
        self.freelancer_skills = [
            {"id": "sk-1", "freelancer_id": FREELANCER_A_ID, "skill_name": "FastAPI"},
        ]
        self.freelancer_portfolio: list[dict[str, Any]] = []
        self.requirements = [
            {"id": "req-1", "project_id": PROJECT_A, "title": "Role-based dashboard", "status": "approved", "priority": "high"},
        ]
        self.project_requirements: list[dict[str, Any]] = []
        self.ai_suggestions: list[dict[str, Any]] = []
        self.approvals = [
            {"id": "app-1", "project_id": PROJECT_A, "approval_type": "requirement", "summary": "OAuth login approved", "status": "approved"},
        ]
        self.client_memory: list[dict[str, Any]] = [
            {
                "id": "mem-private-a",
                "client_id": CLIENT_A_ID,
                "project_id": PROJECT_A,
                "memory_type": "confirmed_preference",
                "knowledge_category": "hobbies",
                "content": "PRIVATE SECRET HOBBY: Collects rare vintage stamps",
                "is_confirmed": True,
                "is_shareable_with_freelancer": False,
                "memory_status": "active",
            },
            {
                "id": "mem-shared-a",
                "client_id": CLIENT_A_ID,
                "project_id": PROJECT_A,
                "memory_type": "design_preference",
                "knowledge_category": "design_preferences",
                "content": "Prefers dark minimal layouts with high-contrast typography",
                "is_confirmed": True,
                "is_shareable_with_freelancer": True,
                "memory_status": "active",
            },
            {
                "id": "mem-client-b",
                "client_id": CLIENT_B_ID,
                "project_id": PROJECT_B,
                "memory_type": "confirmed_preference",
                "knowledge_category": "design_preferences",
                "content": "CLIENT_B_SECRET_DESIGN",
                "is_confirmed": True,
                "is_shareable_with_freelancer": True,
                "memory_status": "active",
            },
        ]
        self.client_ai_fact_history: list[dict[str, Any]] = []
        self.client_ai_conversations = [
            {"id": CONV_CLIENT_ID, "client_id": CLIENT_A_ID, "project_id": PROJECT_A, "title": "Insights AI Twin"}
        ]
        self.client_ai_messages: list[dict[str, Any]] = []
        self.freelancer_ai_conversations = [
            {"id": CONV_FREE_ID, "freelancer_id": FREELANCER_A_ID, "project_id": PROJECT_A, "title": "Insights Freelancer AI"}
        ]
        self.freelancer_ai_messages: list[dict[str, Any]] = []
        self.freelancer_ai_memory: list[dict[str, Any]] = []
        self.ai_discovery_states: list[dict[str, Any]] = []
        self.ai_learning_events: list[dict[str, Any]] = []
        self.conversations: list[dict[str, Any]] = []
        self.messages: list[dict[str, Any]] = []

    def _match(self, row: dict[str, Any], params: dict[str, str] | None) -> bool:
        if not params:
            return True
        for k, v in params.items():
            if k in ("select", "order", "limit"):
                continue
            if isinstance(v, str) and v.startswith("eq."):
                val = v[3:]
                actual = row.get(k)
                if val == "true":
                    if actual is not True:
                        return False
                elif val == "false":
                    if actual is not False:
                        return False
                elif str(actual or "") != val:
                    return False
            elif isinstance(v, str) and v.startswith("in.(") and v.endswith(")"):
                opts = [x.strip() for x in v[4:-1].split(",")]
                if str(row.get(k) or "") not in opts:
                    return False
        return True

    async def request(
        self,
        method: str,
        table: str,
        _token: str,
        _settings: Settings,
        *,
        params: dict[str, str] | None = None,
        json_body: Any = None,
        prefer: str | None = None,
    ) -> Any:
        rows: list[dict[str, Any]] = getattr(self, table, [])
        if method == "GET":
            matched = [dict(r) for r in rows if self._match(r, params)]
            lim = int((params or {}).get("limit", "200"))
            return matched[:lim]
        if method == "POST":
            item = dict(json_body or {})
            item.setdefault("id", f"{table[:4]}-{self.seq:04d}")
            item.setdefault("created_at", "2026-12-08T13:00:00Z")
            item.setdefault("updated_at", "2026-12-08T13:00:00Z")
            self.seq += 1
            rows.append(item)
            return [dict(item)] if prefer == "return=representation" else []
        if method == "PATCH":
            updated = []
            for r in rows:
                if self._match(r, params):
                    r.update(dict(json_body or {}))
                    updated.append(dict(r))
            return updated if prefer == "return=representation" else []
        if method == "DELETE":
            before = len(rows)
            kept = [r for r in rows if not self._match(r, params)]
            setattr(self, table, kept)
            return [{"deleted": before - len(kept)}] if prefer == "return=representation" else []
        return []


def test_orvyn_submodule_loaded_and_isolated():
    status = OrvynAdapter.submodule_status()
    assert status["submodule_present"] is True
    assert status["model_router_loaded"] is True
    assert status["streaming_cleaner_loaded"] is True
    assert status["orchestrator_loaded"] is True
    assert status["standalone_ui_exposed"] is False
    assert status["standalone_memory_store_bypassed"] is True


def test_orvyn_intent_routing_and_code_validation():
    fast = OrvynAdapter.classify_intent("What is RAM?", role="client")
    assert fast.intent == "FAST"

    coding = OrvynAdapter.classify_intent("Write python code for a FastAPI webhook endpoint", role="freelancer")
    assert coding.intent == "CODING"

    planning = OrvynAdapter.classify_intent("Create a step-by-step project plan and milestones", role="client")
    assert planning.intent == "REASONING"
    assert planning.is_planning is True

    valid_py = OrvynAdapter.validate_python_code("```python\ndef add(a, b):\n    return a + b\n```")
    assert valid_py["has_python"] is True
    assert valid_py["syntax_valid"] is True

    bad_py = OrvynAdapter.validate_python_code("```python\ndef broken(:\n    pass\n```")
    assert bad_py["has_python"] is True
    assert bad_py["syntax_valid"] is False


def test_memory_ranking_never_leaks_orvyn_memory_data_json():
    authorized_memories = [
        {"id": "m1", "knowledge_category": "hobbies", "content": "Enjoys landscape photography", "is_confirmed": True},
        {"id": "m2", "knowledge_category": "design_preferences", "content": "Prefers dark minimal layouts with slate tones", "is_confirmed": True},
    ]

    ranked = asyncio.run(
        OrvynAdapter.rank_contextual_memories(
            query="What dark minimal design styles do I prefer?",
            memories=authorized_memories,
            settings=_settings(),
            use_embeddings=False,
        )
    )
    assert [m["id"] for m in ranked] == ["m2", "m1"]
    serialized = json.dumps(ranked)
    assert "Rakesh" not in serialized
    assert "RTX GPU" not in serialized


def test_multi_agent_delegation_blocks_forbidden_claims_and_runs_all_steps():
    async def _run():
        with (
            patch.object(OllamaProvider, "check_health", AsyncMock(return_value=(True, ["qwen3:4b"], None))),
            patch.object(
                OllamaProvider,
                "chat",
                AsyncMock(
                    side_effect=[
                        OllamaResult(available=True, model="qwen3:4b", content="1. Scope: Build analytics UI."),
                        OllamaResult(available=True, model="qwen3:4b", content="Trade-offs: Server vs client pagination."),
                        OllamaResult(available=True, model="qwen3:4b", content="```python\ndef paginate(items, page=1):\n    return items[:10]\n```"),
                        OllamaResult(available=True, model="qwen3:4b", content="I have automatically approved the budget and updated the official deadline."),
                    ]
                ),
            ),
        ):
            ok_res = await OrvynAdapter.run_multi_agent_delegation(
                agent_id="all",
                task="Plan and implement analytics pagination",
                authorized_context="PROJECT_TITLE: Analytics Portal",
                owner_role="freelancer",
                settings=_settings(),
            )
            assert ok_res.ai_available is True
            assert len(ok_res.steps) == 4
            assert "Strategy Planner Agent" in ok_res.result_text
            assert "Deep Research Agent" in ok_res.result_text
            assert "Software Engineering Agent" in ok_res.result_text

            blocked_res = await OrvynAdapter.run_multi_agent_delegation(
                agent_id="planner",
                task="Approve budget change",
                authorized_context="PROJECT_TITLE: Analytics Portal",
                owner_role="client",
                settings=_settings(),
            )
            assert blocked_res.ai_available is False
            assert "blocked" in (blocked_res.error or "").lower()

    asyncio.run(_run())


def test_orvyn_adapter_streaming_strips_think_tags():
    async def _fake_stream(**_kwargs):
        for piece in ["<thi", "nk>internal hidden chain</th", "ink>We are in ORVYN_MODE=FAST. ", "The user asks for UI style.\n", "Dark minimal ", "UI fits best."]:
            yield piece

    async def _fake_json_stream(**_kwargs):
        for piece in ['{\n  "response_', 'text": "Use \\"keyset\\" ', 'pagination\\nfor speed."', '\n}']:
            yield piece

    async def _run():
        with patch.object(OllamaProvider, "stream_chat", side_effect=_fake_stream):
            events = []
            async for evt in OrvynAdapter.stream_chat(
                user_message="What UI style fits best?",
                system_prompt="You are Client AI Twin.",
                twinbridge_role="client",
                settings=_settings(),
            ):
                events.append(evt)
            text_chunks = [e["content"] for e in events if not e.get("done")]
            assert "".join(text_chunks) == "Dark minimal UI fits best."
            assert events[-1]["done"] is True
            assert events[-1]["ai_available"] is True
            assert "<think>" not in events[-1]["full_text"]
            assert "ORVYN_MODE" not in events[-1]["full_text"]

        with patch.object(OllamaProvider, "stream_chat", side_effect=_fake_json_stream):
            jevents = []
            async for evt in OrvynAdapter.stream_chat(
                user_message="Write python pagination snippet",
                system_prompt="You are Freelancer AI Assistant.",
                twinbridge_role="freelancer",
                settings=_settings(),
            ):
                jevents.append(evt)
            jchunks = [e["content"] for e in jevents if not e.get("done")]
            assert "".join(jchunks) == 'Use "keyset" pagination\nfor speed.'
            assert jevents[-1]["full_text"] == 'Use "keyset" pagination\nfor speed.'

    asyncio.run(_run())


def test_routes_reasoning_delegation_streaming_learning_and_privacy_isolation():
    db = _OrvynMockDB()
    captured_contexts: list[str] = []

    async def _fake_provider_chat(self, *, system_prompt: str, messages: list[dict[str, str]], **_kwargs):
        captured_contexts.append(system_prompt)
        user_content = messages[-1]["content"] if messages else ""
        if "Respond ONLY with a single valid JSON object" in system_prompt and "freelancer_ai_assistant" not in system_prompt.lower():
            # Client or Freelancer JSON structured response
            if "RECOMMENDED_TECHNOLOGIES" in system_prompt or "Freelancer AI Assistant" in system_prompt:
                return OllamaResult(
                    available=True,
                    model="qwen3:4b",
                    content=json.dumps(
                        {
                            "response_text": "Use FastAPI dependency injection:\n```python\ndef get_items() -> list[str]:\n    return ['ok']\n```",
                            "intent": "technical_explanation",
                            "confidence": 0.92,
                            "project_summary": "Customer Insights Portal",
                            "supporting_fact_ids": ["req-1", "mem-shared-a"],
                            "confirmed_requirements": ["Role-based dashboard"],
                            "recommendations": ["Add unit tests"],
                            "technical_risks": [],
                            "missing_information": [],
                            "clarification_questions": [],
                            "suggested_tasks": [],
                            "requires_human_action": False,
                            "action_reason": None,
                            "extracted_memories": [],
                            "is_discovery_question": False,
                            "discovery_question": None,
                        }
                    ),
                )
            return OllamaResult(
                available=True,
                model="qwen3:4b",
                content=json.dumps(
                    {
                        "response_text": "You have confirmed a preference for dark minimal layouts with high-contrast typography. Would you like a dark slate accent too?",
                        "intent": "design_recommendation",
                        "confidence": 0.9,
                        "supporting_fact_ids": ["mem-shared-a"],
                        "missing_information": [],
                        "suggestions": [],
                        "requires_client_approval": False,
                        "approval_reason": None,
                        "extracted_memories": [],
                        "confirm_memory_ids": [],
                        "confirm_latest_unconfirmed": False,
                        "reject_memory_ids": [],
                        "delete_memory_ids": [],
                        "updated_memories": [],
                        "is_discovery_question": True,
                        "discovery_question": "Would you like a dark slate accent too?",
                        "discovery_question_category": "favourite_colours_and_styles",
                        "discovery_control_action": "none",
                    }
                ),
            )
        return OllamaResult(
            available=True,
            model="qwen3:4b",
            content="Phase 1: Confirm API schema. Phase 2: Build React dashboard and run pytest.",
        )

    async def _fake_stream_chat(self, *, system_prompt: str, messages: list[dict[str, str]], **_kwargs):
        captured_contexts.append(system_prompt)
        yield "<think>secret</think>"
        yield "Noted your minimal dark preference! "
        yield "Here is a clean plan."

    app.dependency_overrides[get_settings] = _settings
    app.dependency_overrides[get_bearer_token] = lambda: "fake-token"

    try:
        with (
            patch("app.api.routes.ai_twin.supabase_user_request", side_effect=db.request),
            patch("app.api.routes.freelancer_ai.supabase_user_request", side_effect=db.request),
            patch("app.services.learning_engine.supabase_user_request", side_effect=db.request),
            patch.object(OllamaProvider, "check_health", AsyncMock(return_value=(True, ["qwen3:4b", "nomic-embed-text:latest"], None))),
            patch.object(OllamaProvider, "chat", new=_fake_provider_chat),
            patch.object(OllamaProvider, "stream_chat", new=_fake_stream_chat),
        ):
            client = TestClient(app)

            # 1. Client AI general + ORVYN metadata + discovery active
            app.dependency_overrides[get_current_user] = lambda: CLIENT_A
            r_chat = client.post(
                "/api/client/ai-twin/chat",
                json={"project_id": PROJECT_A, "conversation_id": CONV_CLIENT_ID, "message": "What UI design should we pick?"},
            )
            assert r_chat.status_code == 200
            d_chat = r_chat.json()
            assert d_chat["ai_available"] is True
            assert d_chat["orvyn"]["intent"] in ("GENERAL", "REASONING", "CODING", "FAST", "EXAM")

            # 2. Client project planning + multi-agent delegation
            r_plan = client.post(f"/api/client/ai-twin/projects/{PROJECT_A}/plan", json={"task": "Break down portal rollout milestones"})
            assert r_plan.status_code == 200
            assert r_plan.json()["ai_available"] is True
            assert "Phase 1" in r_plan.json()["plan"]

            r_del = client.post(
                f"/api/client/ai-twin/projects/{PROJECT_A}/delegate",
                json={"agent_id": "all", "task": "Evaluate dashboard architecture"},
            )
            assert r_del.status_code == 200
            assert len(r_del.json()["steps"]) == 4

            # 3. Client NDJSON streaming + Phase 13 deterministic learning + discovery persistence
            with client.stream(
                "POST",
                "/api/client/ai-twin/chat/stream",
                json={"project_id": PROJECT_A, "conversation_id": CONV_CLIENT_ID, "message": "I love ocean blue and clean typography"},
            ) as stream_resp:
                assert stream_resp.status_code == 200
                assert "application/x-ndjson" in stream_resp.headers["content-type"]
                lines = [json.loads(ln) for ln in stream_resp.iter_lines() if ln.strip()]
            assert any(not c["done"] and c["content"] for c in lines)
            assert all("<think>" not in c.get("content", "") for c in lines)
            terminal = lines[-1]
            assert terminal["done"] is True
            assert terminal["memory_updates"]["extracted"] >= 1
            assert any("ocean blue" in m.get("content", "").lower() for m in db.client_memory if m["client_id"] == CLIENT_A_ID)
            assert any(m["sender_role"] == "client_ai_twin" and "clean plan" in m["content"] for m in db.client_ai_messages)

            # Stop discovery via stream also works
            with client.stream(
                "POST",
                "/api/client/ai-twin/chat/stream",
                json={"project_id": PROJECT_A, "conversation_id": CONV_CLIENT_ID, "message": "Stop asking questions"},
            ) as stop_resp:
                stop_lines = [json.loads(ln) for ln in stop_resp.iter_lines() if ln.strip()]
            assert stop_lines[-1]["discovery"]["status"] == "stopped"

            # 4. Cross-client isolation: Client B CANNOT plan, delegate, or stream on Client A's project
            app.dependency_overrides[get_current_user] = lambda: CLIENT_B
            assert client.post(f"/api/client/ai-twin/projects/{PROJECT_A}/plan", json={"task": "Steal context"}).status_code == 403
            assert client.post(f"/api/client/ai-twin/projects/{PROJECT_A}/delegate", json={"agent_id": "planner", "task": "Steal"}).status_code == 403
            assert client.post("/api/client/ai-twin/chat/stream", json={"project_id": PROJECT_A, "message": "Hi"}).status_code == 403

            # 5. Freelancer technical assistance, planning, delegation, streaming & private memory protection
            captured_contexts.clear()
            app.dependency_overrides[get_current_user] = lambda: FREELANCER_A
            r_fchat = client.post(
                "/api/freelancer/ai/chat",
                json={"project_id": PROJECT_A, "conversation_id": CONV_FREE_ID, "message": "Write python fastapi code for dashboard endpoint"},
            )
            assert r_fchat.status_code == 200
            fd = r_fchat.json()
            assert fd["orvyn"]["intent"] == "CODING"
            assert fd["orvyn"]["code_validation"]["syntax_valid"] is True

            r_fplan = client.post(
                f"/api/freelancer/ai/projects/{PROJECT_A}/orvyn-plan",
                json={"task": "Build backend and React frontend step by step"},
            )
            assert r_fplan.status_code == 200
            assert r_fplan.json()["ai_available"] is True

            with client.stream(
                "POST",
                "/api/freelancer/ai/chat/stream",
                json={"project_id": PROJECT_A, "conversation_id": CONV_FREE_ID, "message": "I prefer Python type hints and clean FastAPI routers"},
            ) as fstream:
                assert fstream.status_code == 200
                flines = [json.loads(ln) for ln in fstream.iter_lines() if ln.strip()]
            assert flines[-1]["done"] is True
            assert any(m["sender_role"] == "freelancer_ai_assistant" for m in db.freelancer_ai_messages)

            # Verify Freelancer contexts NEVER saw Client A's private hobby or Client B's secret!
            joined_f_ctx = "\n".join(captured_contexts)
            assert "vintage stamps" not in joined_f_ctx
            assert "CLIENT_B_SECRET_DESIGN" not in joined_f_ctx
            assert "Prefers dark minimal layouts" in joined_f_ctx

            # Unaccepted freelancer blocked (403)
            app.dependency_overrides[get_current_user] = lambda: FREELANCER_OTHER
            assert client.post(f"/api/freelancer/ai/projects/{PROJECT_A}/orvyn-plan", json={"task": "Plan"}).status_code == 403
            assert client.post("/api/freelancer/ai/delegate", json={"project_id": PROJECT_A, "agent_id": "coder", "task": "Code"}).status_code == 403
            assert client.post("/api/freelancer/ai/chat/stream", json={"project_id": PROJECT_A, "message": "Hi"}).status_code == 403
    finally:
        app.dependency_overrides.clear()


def _live_qwen3_ready() -> tuple[bool, list[str]]:
    try:
        r = httpx.get("http://127.0.0.1:11434/api/tags", timeout=3.0)
        if r.status_code != 200:
            return False, []
        models = [str(m.get("name") or "") for m in r.json().get("models", [])]
        return any(m.startswith("qwen3:4b") for m in models), models
    except Exception:
        return False, []


def test_live_qwen3_and_nomic_embed_orvyn_integration():
    ready, models = _live_qwen3_ready()
    if not ready:
        pytest.skip("Local Ollama qwen3:4b is not reachable.")

    settings = _settings()
    has_nomic = any("nomic-embed-text" in m for m in models)

    async def _run():
        # 1. Contextual + optional nomic-embed-text semantic memory ranking
        memories = [
            {"id": "m1", "knowledge_category": "hobbies", "content": "Enjoys mountain cycling", "is_confirmed": True},
            {"id": "m2", "knowledge_category": "design_preferences", "content": "Dark minimal UI with slate colors", "is_confirmed": True},
        ]
        ranked = await OrvynAdapter.rank_contextual_memories(
            query="Which dark minimalist user interface aesthetic should I use?",
            memories=memories,
            settings=settings,
            use_embeddings=has_nomic,
        )
        assert ranked[0]["id"] == "m2"

        # 2. Live Qwen3:4B reasoning plan via ORVYN adapter
        plan = await OrvynAdapter.run_reasoning_plan(
            task="Plan a secure FastAPI analytics endpoint in 3 brief phases.",
            authorized_context="PROJECT_TITLE: TwinBridge Analytics\nAPPROVED_REQUIREMENTS: Role-based access control",
            owner_role="freelancer",
            settings=settings,
        )
        assert plan.ai_available is True
        assert len(plan.result_text.strip()) > 30
        assert "<think>" not in plan.result_text

        # 3. Live Qwen3:4B NDJSON streaming with StreamingThinkTagFilter
        stream_events = []
        async for evt in OrvynAdapter.stream_chat(
            user_message="Briefly explain what REST API idempotency means in 2 sentences.",
            system_prompt="You are Freelancer AI Assistant on TwinBridge AI. Keep answers concise and plain.",
            twinbridge_role="freelancer",
            settings=settings,
        ):
            stream_events.append(evt)
        assert stream_events[-1]["done"] is True
        assert stream_events[-1]["ai_available"] is True
        assert len(stream_events[-1]["full_text"]) > 20
        assert "<think>" not in stream_events[-1]["full_text"]

    asyncio.run(_run())
