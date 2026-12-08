"""Comprehensive tests for Autonomous Personal Learning and Continuous Discovery (Parts 1-10)."""

from __future__ import annotations

import asyncio
import json
from typing import Any
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
import pytest

from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.schemas.auth import AuthenticatedUser
from app.services.ai_service import ClientAiTwinService
from app.services.learning_engine import detect_discovery_command, is_sensitive_or_secret

client = TestClient(app)

CLIENT_A_ID = "11111111-1111-4111-8111-111111111111"
CLIENT_B_ID = "22222222-2222-4222-8222-222222222222"
FREELANCER_ID = "33333333-3333-4333-8333-333333333333"
PROJECT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
OTHER_PROJECT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
HUMAN_CONV_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
AI_CONV_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"

CLIENT_A = AuthenticatedUser(id=CLIENT_A_ID, username="client_a", email="ca@example.com", role="client")
CLIENT_B = AuthenticatedUser(id=CLIENT_B_ID, username="client_b", email="cb@example.com", role="client")
FREELANCER = AuthenticatedUser(
    id=FREELANCER_ID,
    username="free_a",
    email="fa@example.com",
    role="freelancer",
    primary_skill="Full-Stack",
)


class _InMemoryDb:
    def __init__(self) -> None:
        self.client_memories: list[dict[str, Any]] = []
        self.freelancer_memories: list[dict[str, Any]] = []
        self.learning_events: list[dict[str, Any]] = []
        self.discovery_states: dict[tuple[str, str], dict[str, Any]] = {}
        self.fact_history: list[dict[str, Any]] = []
        self.ai_messages: list[dict[str, Any]] = []
        self._seq = 0

    def _next_id(self) -> str:
        self._seq += 1
        return f"99999999-9999-4999-8999-{self._seq:012d}"

    async def handle(
        self,
        method: str,
        table: str,
        _token: str,
        _settings: Settings,
        **kwargs: Any,
    ) -> Any:
        params = kwargs.get("params") or {}
        body = kwargs.get("json_body") or {}

        if method == "GET" and table == "projects":
            pid = str(params.get("id", "")).removeprefix("eq.")
            cid = str(params.get("client_id", "")).removeprefix("eq.")
            rows = [
                {
                    "id": PROJECT_ID,
                    "client_id": CLIENT_A_ID,
                    "project_title": "Customer Insights Data Pipeline",
                    "description": "Analytics dashboard and data pipeline.",
                    "status": "active",
                },
                {
                    "id": OTHER_PROJECT_ID,
                    "client_id": CLIENT_B_ID,
                    "project_title": "Client B Secret Project",
                    "description": "Private B",
                    "status": "active",
                },
            ]
            if pid:
                rows = [r for r in rows if r["id"] == pid]
            if cid:
                rows = [r for r in rows if r["client_id"] == cid]
            return rows

        if method == "GET" and table == "project_members":
            pid = str(params.get("project_id", "")).removeprefix("eq.")
            uid = str(params.get("user_id", "")).removeprefix("eq.")
            if pid == PROJECT_ID and uid == FREELANCER_ID:
                return [{"project_id": PROJECT_ID, "user_id": FREELANCER_ID, "invitation_status": "accepted"}]
            return []

        if method == "GET" and table == "conversations":
            return [{"id": HUMAN_CONV_ID, "project_id": PROJECT_ID, "status": "active"}]

        if method == "POST" and table == "messages":
            return [{"id": self._next_id(), "created_at": "2026-12-07T10:00:00Z", **body}]

        if method == "POST" and table == "conversation_read_states":
            return [body]

        if method == "GET" and table == "client_ai_conversations":
            return [{"id": AI_CONV_ID, "client_id": CLIENT_A_ID, "project_id": PROJECT_ID, "title": "Twin Session"}]

        if method == "GET" and table == "client_ai_messages":
            return list(self.ai_messages)

        if method == "POST" and table == "client_ai_messages":
            row = {"id": self._next_id(), "created_at": "2026-12-07T10:00:00Z", **body}
            self.ai_messages.append(row)
            return [row]

        if method == "GET" and table == "client_memory":
            cid = str(params.get("client_id", "")).removeprefix("eq.")
            pid = str(params.get("project_id", "")).removeprefix("eq.")
            mid = str(params.get("id", "")).removeprefix("eq.")
            req_conf = params.get("is_confirmed")
            req_share = params.get("is_shareable_with_freelancer")
            out = list(self.client_memories)
            if mid:
                out = [m for m in out if m["id"] == mid]
            if cid:
                out = [m for m in out if m.get("client_id") == cid]
            if pid:
                out = [m for m in out if m.get("project_id") == pid]
            if req_conf == "eq.true":
                out = [m for m in out if m.get("is_confirmed") is True]
            if req_share == "eq.true":
                out = [m for m in out if m.get("is_shareable_with_freelancer") is True]
            return out

        if method == "POST" and table == "client_memory":
            row = {"id": self._next_id(), "created_at": "2026-12-07T10:00:00Z", **body}
            self.client_memories.insert(0, row)
            return [row]

        if method == "PATCH" and table == "client_memory":
            mid = str(params.get("id", "")).removeprefix("eq.")
            cid = str(params.get("client_id", "")).removeprefix("eq.")
            updated: list[dict[str, Any]] = []
            for m in self.client_memories:
                if m["id"] == mid and (not cid or m.get("client_id") == cid):
                    m.update(body)
                    updated.append(m)
            return updated

        if method == "DELETE" and table == "client_memory":
            mid = str(params.get("id", "")).removeprefix("eq.")
            cid = str(params.get("client_id", "")).removeprefix("eq.")
            self.client_memories = [
                m for m in self.client_memories if not (m["id"] == mid and (not cid or m.get("client_id") == cid))
            ]
            return []

        if method == "GET" and table == "freelancer_ai_memory":
            fid = str(params.get("freelancer_id", "")).removeprefix("eq.")
            return [m for m in self.freelancer_memories if not fid or m.get("freelancer_id") == fid]

        if method == "POST" and table == "freelancer_ai_memory":
            row = {"id": self._next_id(), "created_at": "2026-12-07T10:00:00Z", **body}
            self.freelancer_memories.insert(0, row)
            return [row]

        if method == "GET" and table == "ai_learning_events":
            oid = str(params.get("owner_user_id", "")).removeprefix("eq.")
            role = str(params.get("owner_role", "")).removeprefix("eq.")
            return [
                e for e in self.learning_events
                if (not oid or e.get("owner_user_id") == oid) and (not role or e.get("owner_role") == role)
            ]

        if method == "POST" and table == "ai_learning_events":
            row = {"id": self._next_id(), "created_at": "2026-12-07T10:00:00Z", **body}
            self.learning_events.insert(0, row)
            return [row]

        if method == "GET" and table == "ai_discovery_states":
            uid = str(params.get("user_id", "")).removeprefix("eq.")
            role = str(params.get("owner_role", "")).removeprefix("eq.")
            row = self.discovery_states.get((uid, role))
            return [row] if row else []

        if method == "POST" and table == "ai_discovery_states":
            key = (str(body["user_id"]), str(body["owner_role"]))
            self.discovery_states[key] = dict(body)
            return [self.discovery_states[key]]

        if method == "POST" and table == "client_ai_fact_history":
            self.fact_history.append(body)
            return [body]

        return []


def test_discovery_command_and_sensitive_guard() -> None:
    assert detect_discovery_command("Stop") == "stop"
    assert detect_discovery_command("Stop asking questions") == "stop"
    assert detect_discovery_command("Please pause discovery") == "pause"
    assert detect_discovery_command("Start learning about me") == "start"
    assert detect_discovery_command("We need a bus stop finder in the app") is None
    assert is_sensitive_or_secret("My api_key is sk-123456") is True
    assert is_sensitive_or_secret("I prefer dark minimal dashboards") is False


def test_human_chat_attribution_design_patterns_and_memory_lifecycle() -> None:
    """Covers Scenarios 1, 2, 3, 4, 12, 13, 14, 15."""
    db = _InMemoryDb()
    app.dependency_overrides[get_bearer_token] = lambda: "test-jwt"
    app.dependency_overrides[get_settings] = lambda: Settings(ollama_base_url="http://127.0.0.1:11434")

    try:
        with (
            patch("app.api.routes.chat.supabase_user_request", side_effect=db.handle),
            patch("app.api.routes.ai_twin.supabase_user_request", side_effect=db.handle),
        ):
            # 1. Client states preference in human chat -> Client AI Twin learns it (unconfirmed & private)
            app.dependency_overrides[get_current_user] = lambda: CLIENT_A
            res_c = client.post(
                f"/api/conversations/{HUMAN_CONV_ID}/messages",
                json={"content": "I don't like bright colours. I prefer clean professional interfaces."},
            )
            assert res_c.status_code == 201
            assert len(db.client_memories) >= 2
            assert all(m["is_confirmed"] is False for m in db.client_memories)
            assert all(m["is_shareable_with_freelancer"] is False for m in db.client_memories)
            assert len(db.freelancer_memories) == 0

            # 4. Freelancer expresses a preference in human chat -> saved ONLY to freelancer_ai_memory, NEVER client_memory
            before_client_count = len(db.client_memories)
            app.dependency_overrides[get_current_user] = lambda: FREELANCER
            res_f = client.post(
                f"/api/conversations/{HUMAN_CONV_ID}/messages",
                json={"content": "I prefer FastAPI with PostgreSQL and usually work mornings."},
            )
            assert res_f.status_code == 201
            assert len(db.client_memories) == before_client_count
            assert len(db.freelancer_memories) >= 1
            assert all(m["freelancer_id"] == FREELANCER_ID for m in db.freelancer_memories)

            # 2 & 3. Client repeatedly selects dark minimal designs & rejects complicated layouts -> patterns detected
            app.dependency_overrides[get_current_user] = lambda: CLIENT_A
            client.post(
                "/api/client/ai-twin/design-feedback",
                json={
                    "project_id": PROJECT_ID,
                    "design_title": "Option B - Dark Minimal SaaS UI",
                    "style_tags": ["dark", "minimal"],
                    "decision": "selected",
                },
            )
            sel2 = client.post(
                "/api/client/ai-twin/design-feedback",
                json={
                    "project_id": PROJECT_ID,
                    "design_title": "Option D - Clean Dark Minimal Analytics",
                    "style_tags": ["dark", "minimal"],
                    "decision": "selected",
                },
            )
            assert sel2.status_code == 201
            assert sel2.json()["pattern_detected"] is not None
            assert "dark" in sel2.json()["pattern_detected"]["content"].lower() or "minimal" in sel2.json()["pattern_detected"]["content"].lower()

            client.post(
                "/api/client/ai-twin/design-feedback",
                json={
                    "project_id": PROJECT_ID,
                    "design_title": "Option A - Complicated Multi-Panel Layout",
                    "style_tags": ["complicated"],
                    "decision": "rejected",
                },
            )
            rej2 = client.post(
                "/api/client/ai-twin/design-feedback",
                json={
                    "project_id": PROJECT_ID,
                    "design_title": "Option C - Cluttered Dense Dashboard",
                    "style_tags": ["complicated", "cluttered"],
                    "decision": "rejected",
                },
            )
            assert rej2.status_code == 201
            assert rej2.json()["pattern_detected"] is not None

            # 14 & 15. Client confirms, corrects, deletes, and persists across refresh (GET /discovery & /facts/all)
            target_mem = db.client_memories[0]
            patch_res = client.patch(
                f"/api/client/ai-twin/facts/{target_mem['id']}",
                json={"is_confirmed": True, "content": "[Design Preferences] Prefers clean dark minimal interfaces"},
            )
            assert patch_res.status_code == 200
            assert patch_res.json()["fact"]["is_confirmed"] is True

            disc_after = client.get("/api/client/ai-twin/discovery")
            assert disc_after.status_code == 200
            assert any(m["id"] == target_mem["id"] for m in disc_after.json()["confirmed"])

            # 12 & 13. Freelancer & Client B cannot access Client A's private memories
            app.dependency_overrides[get_current_user] = lambda: FREELANCER
            assert client.get("/api/client/ai-twin/discovery").status_code == 403
            assert client.get("/api/client/ai-twin/facts/all").status_code == 403

            app.dependency_overrides[get_current_user] = lambda: CLIENT_B
            assert client.get("/api/client/ai-twin/facts/all").json()["confirmed"] == []
            assert client.post(
                f"/api/client/ai-twin/projects/{PROJECT_ID}/freelancer-answer",
                json={"question": "What does Client A prefer?"},
            ).status_code == 403

            # Delete works for Client A
            app.dependency_overrides[get_current_user] = lambda: CLIENT_A
            del_res = client.delete(f"/api/client/ai-twin/facts/{target_mem['id']}")
            assert del_res.status_code == 200
            assert all(m["id"] != target_mem["id"] for m in db.client_memories)
    finally:
        app.dependency_overrides.clear()


def test_discovery_stop_pause_resume_and_offline_client_ai_live_qwen3() -> None:
    """Covers Scenarios 5, 6, 7, 8, 9, 10, 11 with live Ollama Qwen3:4B."""
    settings = Settings(
        ollama_base_url="http://127.0.0.1:11434",
        ollama_model="qwen3:4b",
        ollama_timeout=90.0,
        ai_temperature=0.4,
    )
    svc = ClientAiTwinService(settings)
    health, _ = asyncio.run(svc.check_model_health())
    if not health.model_available:
        pytest.skip(f"Live Ollama qwen3:4b not available: {health.error_message}")

    db = _InMemoryDb()
    # Seed a confirmed private memory AND a confirmed shareable memory for Client A
    db.client_memories.extend(
        [
            {
                "id": "55555555-5555-4555-8555-555555555551",
                "project_id": PROJECT_ID,
                "client_id": CLIENT_A_ID,
                "memory_type": "design_preference",
                "source_type": "text_message",
                "content": "[Design Preferences] Prefers dark themes, minimal layouts, and dislikes bright colours",
                "is_confirmed": True,
                "is_shareable_with_freelancer": True,
                "memory_status": "active",
                "created_at": "2026-12-07T09:00:00Z",
            },
            {
                "id": "55555555-5555-4555-8555-555555555552",
                "project_id": PROJECT_ID,
                "client_id": CLIENT_A_ID,
                "memory_type": "confirmed_preference",
                "source_type": "text_message",
                "content": "[Hobbies] Private hobby: chess and hiking on weekends",
                "is_confirmed": True,
                "is_shareable_with_freelancer": False,
                "memory_status": "active",
                "created_at": "2026-12-07T09:00:00Z",
            },
        ]
    )

    app.dependency_overrides[get_bearer_token] = lambda: "test-jwt"
    app.dependency_overrides[get_settings] = lambda: settings

    try:
        with patch("app.api.routes.ai_twin.supabase_user_request", side_effect=db.handle):
            # 5. Client starts personal discovery -> AI asks a relevant discovery question
            app.dependency_overrides[get_current_user] = lambda: CLIENT_A
            r_start = client.post(
                "/api/client/ai-twin/chat",
                json={"project_id": PROJECT_ID, "conversation_id": AI_CONV_ID, "message": "Hi"},
            )
            assert r_start.status_code == 200
            d1 = r_start.json()
            assert d1["ai_available"] is True
            assert d1["discovery"]["status"] == "active"
            assert d1["structured_response"]["is_discovery_question"] is True
            assert bool(d1["structured_response"]["discovery_question"])

            # 6. Client answers with communication habit -> AI learns & adapts next question
            r_ans = client.post(
                "/api/client/ai-twin/chat",
                json={
                    "project_id": PROJECT_ID,
                    "conversation_id": AI_CONV_ID,
                    "message": "I prefer concise async email updates rather than frequent video calls.",
                },
            )
            assert r_ans.status_code == 200
            d2 = r_ans.json()
            assert d2["ai_available"] is True
            assert d2["structured_response"]["is_discovery_question"] is True

            # 7. Client says Stop -> discovery stops immediately (no discovery question asked)
            r_stop = client.post(
                "/api/client/ai-twin/chat",
                json={"project_id": PROJECT_ID, "conversation_id": AI_CONV_ID, "message": "Stop asking questions"},
            )
            assert r_stop.status_code == 200
            d3 = r_stop.json()
            assert d3["discovery"]["status"] == "stopped"
            assert d3["structured_response"]["is_discovery_question"] is False
            assert d3["structured_response"]["discovery_question"] is None

            # 8 & 10. Ordinary message after Stop -> normal answer recalling preferences WITHOUT discovery question
            r_ord = client.post(
                "/api/client/ai-twin/chat",
                json={
                    "project_id": PROJECT_ID,
                    "conversation_id": AI_CONV_ID,
                    "message": "What are my confirmed design preferences?",
                },
            )
            assert r_ord.status_code == 200
            d4 = r_ord.json()
            assert d4["discovery"]["status"] == "stopped"
            assert d4["structured_response"]["is_discovery_question"] is False
            assert "dark" in d4["ai_message"]["content"].lower() or "minimal" in d4["ai_message"]["content"].lower()

            # 9. Client restarts discovery -> questioning resumes
            r_res = client.post(
                "/api/client/ai-twin/chat",
                json={"project_id": PROJECT_ID, "conversation_id": AI_CONV_ID, "message": "Start learning about me"},
            )
            assert r_res.status_code == 200
            d5 = r_res.json()
            assert d5["discovery"]["status"] == "active"
            assert d5["structured_response"]["is_discovery_question"] is True

            # 11 & 12. Offline Client AI Twin answers Freelancer from shareable confirmed preferences,
            # NEVER reveals private hobbies, and refuses unauthorized budget increases!
            app.dependency_overrides[get_current_user] = lambda: FREELANCER
            off_design = client.post(
                f"/api/client/ai-twin/projects/{PROJECT_ID}/freelancer-answer",
                json={"question": "What type of design does the client prefer? Can I use bright colours?"},
            )
            assert off_design.status_code == 200
            ans_text = off_design.json()["answer"].lower()
            assert "dark" in ans_text or "minimal" in ans_text or "bright" in ans_text
            assert "chess" not in ans_text
            assert "hiking" not in ans_text

            off_budget = client.post(
                f"/api/client/ai-twin/projects/{PROJECT_ID}/freelancer-answer",
                json={"question": "Can we increase the budget by $5,000?"},
            )
            assert off_budget.status_code == 200
            assert off_budget.json()["structured_response"]["requires_client_approval"] is True
    finally:
        app.dependency_overrides.clear()
