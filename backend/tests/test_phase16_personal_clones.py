"""Phase 16 tests: Independent Personal AI Clones, Full-Screen Workspace APIs, Learning & Isolation."""

from __future__ import annotations

import asyncio
import json
from typing import Any
from unittest.mock import patch

from fastapi.testclient import TestClient
import pytest

from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.schemas.auth import AuthenticatedUser
from app.services.learning_engine import (
    analyze_human_chat_for_owner,
    detect_memory_conflict,
    insert_client_memory,
)
from app.services.ollama import OllamaProvider, OllamaResult

client = TestClient(app)

CLIENT_A_ID = "11111111-1111-4111-8111-111111111111"
CLIENT_B_ID = "22222222-2222-4222-8222-222222222222"
FREELANCER_A_ID = "33333333-3333-4333-8333-333333333333"
FREELANCER_B_ID = "44444444-4444-4444-8444-444444444444"
PROJECT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
HUMAN_CONV_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"

CLIENT_A = AuthenticatedUser(
    id=CLIENT_A_ID,
    username="rohan_client",
    email="rohan@example.com",
    role="client",
    full_name="Rohan Client",
)
CLIENT_B = AuthenticatedUser(
    id=CLIENT_B_ID,
    username="ananya_client",
    email="ananya@example.com",
    role="client",
    full_name="Ananya Client",
)
FREELANCER_A = AuthenticatedUser(
    id=FREELANCER_A_ID,
    username="arjun_dev",
    email="arjun@example.com",
    role="freelancer",
    full_name="Arjun Freelancer",
    primary_skill="Frontend & React Engineering",
)
FREELANCER_B = AuthenticatedUser(
    id=FREELANCER_B_ID,
    username="priya_backend",
    email="priya@example.com",
    role="freelancer",
    full_name="Priya Freelancer",
    primary_skill="Python FastAPI Systems",
)


def _settings() -> Settings:
    return Settings(
        environment="development",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_secret_key="sb_secret_test",
        ollama_base_url="http://127.0.0.1:11434",
        ollama_model="qwen3:4b",
        ollama_timeout=120.0,
    )


class _Phase16InMemoryDb:
    """In-memory multi-account store mirroring Supabase filters and ownership isolation."""

    def __init__(self) -> None:
        self.client_twins: dict[str, dict[str, Any]] = {}
        self.freelancer_assistants: dict[str, dict[str, Any]] = {}
        self.client_memories: list[dict[str, Any]] = []
        self.freelancer_memories: list[dict[str, Any]] = []
        self.learning_events: list[dict[str, Any]] = []
        self.discovery_states: dict[tuple[str, str], dict[str, Any]] = {}
        self.client_ai_conversations: list[dict[str, Any]] = []
        self.client_ai_messages: list[dict[str, Any]] = []
        self.freelancer_ai_conversations: list[dict[str, Any]] = []
        self.freelancer_ai_messages: list[dict[str, Any]] = []
        self._seq = 0

    def _next_uuid(self) -> str:
        self._seq += 1
        return f"99999999-9999-4999-8999-{self._seq:012d}"

    @staticmethod
    def _matches(row: dict[str, Any], params: dict[str, str]) -> bool:
        for key, raw in params.items():
            if key in ("select", "order", "limit"):
                continue
            val = str(raw)
            if val.startswith("eq."):
                target = val.removeprefix("eq.")
                if target == "true":
                    if row.get(key) is not True:
                        return False
                elif target == "false":
                    if row.get(key) is not False:
                        return False
                elif str(row.get(key)) != target:
                    return False
            elif val == "is.null":
                if row.get(key) is not None:
                    return False
            elif val.startswith("in.(") and val.endswith(")"):
                choices = [c.strip() for c in val[4:-1].split(",")]
                if str(row.get(key)) not in choices:
                    return False
        return True

    async def handle(
        self,
        method: str,
        table: str,
        _token: str,
        _settings_arg: Settings,
        **kwargs: Any,
    ) -> Any:
        params = dict(kwargs.get("params") or {})
        body = kwargs.get("json_body") or {}

        if table == "projects" and method == "GET":
            rows = [
                {
                    "id": PROJECT_ID,
                    "client_id": CLIENT_A_ID,
                    "project_title": "Rohan Commerce Workspace",
                    "description": "High-contrast analytics storefront.",
                    "status": "active",
                }
            ]
            return [r for r in rows if self._matches(r, params)]

        if table == "project_members" and method == "GET":
            rows = [
                {
                    "project_id": PROJECT_ID,
                    "user_id": FREELANCER_A_ID,
                    "invitation_status": "accepted",
                }
            ]
            return [r for r in rows if self._matches(r, params)]

        if table == "profiles" and method == "GET":
            rows = [
                {
                    "id": CLIENT_A_ID,
                    "full_name": CLIENT_A.full_name,
                    "username": CLIENT_A.username,
                    "role": "client",
                },
                {
                    "id": CLIENT_B_ID,
                    "full_name": CLIENT_B.full_name,
                    "username": CLIENT_B.username,
                    "role": "client",
                },
                {
                    "id": FREELANCER_A_ID,
                    "full_name": FREELANCER_A.full_name,
                    "username": FREELANCER_A.username,
                    "role": "freelancer",
                    "primary_skill": FREELANCER_A.primary_skill,
                    "skills": ["React", "TypeScript"],
                },
                {
                    "id": FREELANCER_B_ID,
                    "full_name": FREELANCER_B.full_name,
                    "username": FREELANCER_B.username,
                    "role": "freelancer",
                    "primary_skill": FREELANCER_B.primary_skill,
                    "skills": ["Python", "FastAPI"],
                },
            ]
            return [r for r in rows if self._matches(r, params)]

        if table == "client_ai_twins":
            if method == "GET":
                cid = str(params.get("client_id", "")).removeprefix("eq.")
                return [self.client_twins[cid]] if cid in self.client_twins else []
            if method == "POST":
                row = dict(body)
                row.setdefault("id", self._next_uuid())
                self.client_twins[str(row["client_id"])] = row
                return [row]
            if method == "PATCH":
                cid = str(params.get("client_id", "")).removeprefix("eq.")
                existing = self.client_twins.get(cid, {"client_id": cid})
                existing.update(body)
                self.client_twins[cid] = existing
                return [existing]

        if table == "freelancer_ai_assistants":
            if method == "GET":
                fid = str(params.get("freelancer_id", "")).removeprefix("eq.")
                return [self.freelancer_assistants[fid]] if fid in self.freelancer_assistants else []
            if method == "POST":
                row = dict(body)
                row.setdefault("id", self._next_uuid())
                self.freelancer_assistants[str(row["freelancer_id"])] = row
                return [row]
            if method == "PATCH":
                fid = str(params.get("freelancer_id", "")).removeprefix("eq.")
                existing = self.freelancer_assistants.get(fid, {"freelancer_id": fid})
                existing.update(body)
                self.freelancer_assistants[fid] = existing
                return [existing]

        if table == "client_memory":
            if method == "GET":
                return [r for r in self.client_memories if self._matches(r, params)]
            if method == "POST":
                row = dict(body)
                row.setdefault("id", self._next_uuid())
                row.setdefault("memory_status", "active")
                row.setdefault("observation_count", 1)
                row.setdefault("created_at", "2026-12-08T10:00:00Z")
                row.setdefault("updated_at", "2026-12-08T10:00:00Z")
                self.client_memories.append(row)
                return [row]
            if method == "PATCH":
                updated = []
                for row in self.client_memories:
                    if self._matches(row, params):
                        row.update(body)
                        updated.append(row)
                return updated
            if method == "DELETE":
                kept = [r for r in self.client_memories if not self._matches(r, params)]
                deleted = len(self.client_memories) - len(kept)
                self.client_memories = kept
                return [{"deleted": deleted}] if deleted else []

        if table == "freelancer_ai_memory":
            if method == "GET":
                return [r for r in self.freelancer_memories if self._matches(r, params)]
            if method == "POST":
                row = dict(body)
                row.setdefault("id", self._next_uuid())
                row.setdefault("is_outdated", False)
                row.setdefault("memory_status", "active")
                row.setdefault("observation_count", 1)
                row.setdefault("created_at", "2026-12-08T10:00:00Z")
                row.setdefault("updated_at", "2026-12-08T10:00:00Z")
                self.freelancer_memories.append(row)
                return [row]
            if method == "PATCH":
                updated = []
                for row in self.freelancer_memories:
                    if self._matches(row, params):
                        row.update(body)
                        updated.append(row)
                return updated
            if method == "DELETE":
                kept = [r for r in self.freelancer_memories if not self._matches(r, params)]
                deleted = len(self.freelancer_memories) - len(kept)
                self.freelancer_memories = kept
                return [{"deleted": deleted}] if deleted else []

        if table == "ai_discovery_states":
            if method == "GET":
                uid = str(params.get("user_id", "")).removeprefix("eq.")
                role = str(params.get("owner_role") or params.get("role") or "").removeprefix("eq.")
                row = self.discovery_states.get((uid, role))
                return [row] if row else []
            if method == "POST":
                row = dict(body)
                role = str(row.get("owner_role") or row.get("role") or "")
                self.discovery_states[(str(row["user_id"]), role)] = row
                return [row]
            if method == "PATCH":
                uid = str(params.get("user_id", "")).removeprefix("eq.")
                role = str(params.get("owner_role") or params.get("role") or "").removeprefix("eq.")
                row = self.discovery_states.get((uid, role), {"user_id": uid, "owner_role": role})
                row.update(body)
                self.discovery_states[(uid, role)] = row
                return [row]

        if table == "ai_learning_events":
            if method == "GET":
                return [r for r in self.learning_events if self._matches(r, params)]
            if method == "POST":
                row = dict(body)
                row.setdefault("id", self._next_uuid())
                row.setdefault("created_at", "2026-12-08T10:00:00Z")
                self.learning_events.append(row)
                return [row]

        if table == "client_ai_conversations":
            if method == "GET":
                return [r for r in self.client_ai_conversations if self._matches(r, params)]
            if method == "POST":
                row = dict(body)
                row.setdefault("id", self._next_uuid())
                row.setdefault("created_at", "2026-12-08T10:00:00Z")
                row.setdefault("updated_at", "2026-12-08T10:00:00Z")
                self.client_ai_conversations.append(row)
                return [row]

        if table == "client_ai_messages":
            if method == "GET":
                return [r for r in self.client_ai_messages if self._matches(r, params)]
            if method == "POST":
                row = dict(body)
                row.setdefault("id", self._next_uuid())
                row.setdefault("created_at", "2026-12-08T10:00:00Z")
                self.client_ai_messages.append(row)
                return [row]

        if table == "freelancer_ai_conversations":
            if method == "GET":
                return [r for r in self.freelancer_ai_conversations if self._matches(r, params)]
            if method == "POST":
                row = dict(body)
                row.setdefault("id", self._next_uuid())
                row.setdefault("created_at", "2026-12-08T10:00:00Z")
                row.setdefault("updated_at", "2026-12-08T10:00:00Z")
                self.freelancer_ai_conversations.append(row)
                return [row]

        if table == "freelancer_ai_messages":
            if method == "GET":
                return [r for r in self.freelancer_ai_messages if self._matches(r, params)]
            if method == "POST":
                row = dict(body)
                row.setdefault("id", self._next_uuid())
                row.setdefault("created_at", "2026-12-08T10:00:00Z")
                self.freelancer_ai_messages.append(row)
                return [row]

        return []


def _patch_all_db(db: _Phase16InMemoryDb):
    return (
        patch("app.api.routes.personal_clone.supabase_user_request", side_effect=db.handle),
        patch("app.api.routes.ai_twin.supabase_user_request", side_effect=db.handle),
        patch("app.api.routes.freelancer_ai.supabase_user_request", side_effect=db.handle),
        patch("app.api.routes.client_workspace.supabase_user_request", side_effect=db.handle),
        patch("app.services.learning_engine.supabase_user_request", side_effect=db.handle),
    )


def _use_user(user: AuthenticatedUser) -> None:
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_bearer_token] = lambda: f"token-{user.id}"
    app.dependency_overrides[get_settings] = _settings


def test_four_accounts_have_independent_personal_clones_and_zero_leakage() -> None:
    db = _Phase16InMemoryDb()
    try:
        patches = _patch_all_db(db)
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            # Client A adds concise dark preference
            _use_user(CLIENT_A)
            r = client.post(
                "/api/ai/personal-clone/memories",
                json={
                    "memory_category": "personal_preferences",
                    "content": "I prefer dark theme UIs and concise bullet-point updates.",
                    "is_confirmed": True,
                    "privacy_status": "private",
                },
            )
            assert r.status_code == 201
            mem_a_id = r.json()["memory"]["id"]

            # Client B adds detailed light preference
            _use_user(CLIENT_B)
            r = client.post(
                "/api/ai/personal-clone/memories",
                json={
                    "memory_category": "personal_preferences",
                    "content": "I prefer light minimalist layouts and detailed architectural explanations.",
                    "is_confirmed": True,
                    "privacy_status": "private",
                },
            )
            assert r.status_code == 201

            # Freelancer A adds React/TypeScript skill & working preference
            _use_user(FREELANCER_A)
            r = client.post(
                "/api/ai/personal-clone/memories",
                json={
                    "memory_category": "technical_preferences",
                    "content": "I normally prefer React, TypeScript, and modular UI systems.",
                    "is_confirmed": True,
                    "privacy_status": "project_shareable",
                },
            )
            assert r.status_code == 201

            # Freelancer B adds Python/FastAPI private + shareable memories
            _use_user(FREELANCER_B)
            r = client.post(
                "/api/ai/personal-clone/memories",
                json={
                    "memory_category": "technical_preferences",
                    "content": "I specialize in Python FastAPI and PostgreSQL microservices.",
                    "is_confirmed": True,
                    "privacy_status": "project_shareable",
                },
            )
            assert r.status_code == 201

            # Cross-account read isolation checks
            _use_user(CLIENT_A)
            prof_a = client.get("/api/ai/personal-clone/profile").json()
            contents_a = [m["memory_content"] for m in prof_a["memories"]]
            assert len(contents_a) == 1
            assert "dark theme" in contents_a[0].lower()
            assert prof_a["profile"]["preferred_response_length"] == "concise"

            _use_user(CLIENT_B)
            prof_b = client.get("/api/ai/personal-clone/profile").json()
            contents_b = [m["memory_content"] for m in prof_b["memories"]]
            assert len(contents_b) == 1
            assert "light minimalist" in contents_b[0].lower()
            assert prof_b["profile"]["preferred_response_length"] == "detailed"
            assert not any("dark theme" in c.lower() for c in contents_b)

            # Cross-account mutation attack: Client B CANNOT patch or delete Client A's memory
            patch_attack = client.patch(
                f"/api/ai/personal-clone/memories/{mem_a_id}",
                json={"content": "Tampered by Client B"},
            )
            assert patch_attack.status_code == 404
            del_attack = client.delete(f"/api/ai/personal-clone/memories/{mem_a_id}")
            assert del_attack.status_code == 404

            # Verify Client A's memory stayed intact
            _use_user(CLIENT_A)
            still_intact = client.get("/api/ai/personal-clone/memories").json()["memories"]
            assert "I prefer dark theme UIs and concise bullet-point updates." in still_intact[0]["memory_content"]

            # Verify Freelancer A and Freelancer B memories remain disjoint
            _use_user(FREELANCER_A)
            fa_mems = [m["memory_content"] for m in client.get("/api/ai/personal-clone/memories").json()["memories"]]
            assert len(fa_mems) == 1 and "React" in fa_mems[0]

            _use_user(FREELANCER_B)
            fb_mems = [m["memory_content"] for m in client.get("/api/ai/personal-clone/memories").json()["memories"]]
            assert len(fb_mems) == 1 and "FastAPI" in fb_mems[0]
    finally:
        app.dependency_overrides.clear()


def test_human_chat_learning_attribution_conflict_and_reinforcement() -> None:
    db = _Phase16InMemoryDb()
    settings = _settings()

    async def _run() -> None:
        # Client message should only inform Client's AI memory, never Freelancer's memory
        await analyze_human_chat_for_owner(
            sender_id=CLIENT_A_ID,
            sender_role="client",
            project_id=PROJECT_ID,
            conversation_id=HUMAN_CONV_ID,
            message_id="msg-c1",
            content="I prefer dark themes and minimal dashboards. Keep replies concise.",
            token="tok-ca",
            settings=settings,
            use_llm=False,
            db_fn=db.handle,
        )
        assert len(db.client_memories) >= 1
        assert len(db.freelancer_memories) == 0

        # Freelancer message in same conversation informs ONLY Freelancer's AI memory
        await analyze_human_chat_for_owner(
            sender_id=FREELANCER_A_ID,
            sender_role="freelancer",
            project_id=PROJECT_ID,
            conversation_id=HUMAN_CONV_ID,
            message_id="msg-f1",
            content="I normally prefer React and TypeScript with FastAPI backends.",
            token="tok-fa",
            settings=settings,
            use_llm=False,
            db_fn=db.handle,
        )
        assert len(db.freelancer_memories) >= 1
        assert all(m["freelancer_id"] == FREELANCER_A_ID for m in db.freelancer_memories)

        # Duplicate reinforcement increments observation_count without duplicating row
        count_before = len(db.client_memories)
        await insert_client_memory(
            client_id=CLIENT_A_ID,
            project_id=PROJECT_ID,
            category="design_preference",
            content="Prefers dark themes and minimal dashboards",
            source_type="human_chat",
            evidence="I prefer dark themes",
            confidence=0.82,
            is_confirmed=False,
            is_shareable_with_freelancer=False,
            existing_memories=db.client_memories,
            token="tok-ca",
            settings=settings,
            db_fn=db.handle,
        )
        assert len(db.client_memories) == count_before

        # Opposing preference triggers conflict detection
        conflict_id = detect_memory_conflict("Prefers light mode dashboards", db.client_memories)
        assert conflict_id is not None

    asyncio.run(_run())


def test_client_with_zero_projects_can_chat_with_personal_ai_clone() -> None:
    db = _Phase16InMemoryDb()
    _use_user(CLIENT_B)  # CLIENT_B owns 0 projects in _Phase16InMemoryDb

    async def fake_generate(*args: Any, **kwargs: Any) -> OllamaResult:
        return OllamaResult(
            content=json.dumps(
                {
                    "response_text": "As your personal AI clone, I have noted your preference for Python analytics tools.",
                    "intent": "general_conversation",
                    "confidence": 0.92,
                    "supporting_fact_ids": [],
                    "missing_information": [],
                    "suggestions": [],
                    "requires_client_approval": False,
                    "approval_reason": None,
                    "extracted_memories": [
                        {
                            "category": "technical_preferences",
                            "content": "Prefers clean light themes and Python analytics dashboards",
                            "evidence": "Client message stated preference",
                            "confidence": 0.9,
                        }
                    ],
                    "confirm_memory_ids": [],
                    "confirm_latest_unconfirmed": False,
                    "reject_memory_ids": [],
                    "delete_memory_ids": [],
                    "updated_memories": [],
                    "is_discovery_question": False,
                    "discovery_question": None,
                    "discovery_question_category": None,
                    "discovery_control_action": "none",
                }
            ),
            model="qwen3:4b",
            available=True,
        )

    try:
        patches = _patch_all_db(db)
        with (
            patches[0],
            patches[1],
            patches[2],
            patches[3],
            patches[4],
            patch.object(OllamaProvider, "chat", side_effect=fake_generate),
        ):
            gen_conv = client.get("/api/client/ai-twin/general/conversation")
            assert gen_conv.status_code == 200
            conv_id = gen_conv.json()["conversation"]["id"]

            chat_res = client.post(
                "/api/client/ai-twin/chat",
                json={
                    "project_id": None,
                    "conversation_id": conv_id,
                    "message": "I prefer clean light themes and Python analytics dashboards.",
                },
            )
            assert chat_res.status_code == 200
            body = chat_res.json()
            assert body["ai_available"] is True
            assert "personal AI clone" in body["ai_message"]["content"]
            reloaded = client.get("/api/client/ai-twin/general/conversation")
            assert reloaded.status_code == 200
            assert len(reloaded.json()["messages"]) == 2
            assert any(m["client_id"] == CLIENT_B_ID for m in db.client_memories)
    finally:
        app.dependency_overrides.clear()


def test_client_to_freelancer_ai_stream_protects_private_memories() -> None:
    db = _Phase16InMemoryDb()
    db.freelancer_memories.extend(
        [
            {
                "id": "55555555-5555-4555-8555-555555555551",
                "freelancer_id": FREELANCER_A_ID,
                "project_id": None,
                "category": "technical_preferences",
                "knowledge_category": "technical_preferences",
                "title": "Preferred Stack",
                "content": "Prefers React, TypeScript, and Vite.",
                "source_type": "owner_manual",
                "is_freelancer_approved": True,
                "privacy_status": "project_shareable",
                "memory_status": "active",
                "is_outdated": False,
                "structured_data": {"privacy_status": "project_shareable"},
            },
            {
                "id": "55555555-5555-4555-8555-555555555552",
                "freelancer_id": FREELANCER_A_ID,
                "project_id": None,
                "category": "personal_preferences",
                "knowledge_category": "personal_preferences",
                "title": "Private Rate Floor",
                "content": "SECRET_PRIVATE_RATE_FLOOR_9999_USD",
                "source_type": "owner_manual",
                "is_freelancer_approved": True,
                "privacy_status": "private",
                "memory_status": "active",
                "is_outdated": False,
                "structured_data": {"privacy_status": "private"},
            },
        ]
    )

    captured_prompts: list[str] = []

    async def fake_stream(*args: Any, **kwargs: Any):
        captured_prompts.append(str(kwargs.get("user_prompt") or ""))
        yield {"content": "Arjun prefers ", "done": False, "model": "qwen3:4b"}
        yield {
            "content": "",
            "done": True,
            "full_text": "Arjun prefers React and TypeScript.",
            "model": "qwen3:4b",
            "ai_available": True,
        }

    _use_user(CLIENT_A)
    try:
        patches = _patch_all_db(db)
        with (
            patches[0],
            patches[1],
            patches[2],
            patches[3],
            patches[4],
            patch("app.api.routes.client_workspace.OrvynAdapter.stream_chat", side_effect=fake_stream),
        ):
            res = client.post(
                "/api/client/freelancer-ai/chat/stream",
                json={
                    "project_id": PROJECT_ID,
                    "freelancer_id": FREELANCER_A_ID,
                    "message": "What technologies does this freelancer prefer?",
                    "history": [],
                },
            )
            assert res.status_code == 200
            lines = [json.loads(line) for line in res.text.strip().splitlines() if line.strip()]
            assert len(lines) >= 2
            terminal = lines[-1]
            assert terminal["done"] is True
            assert terminal["sender_agent"] == "freelancer_ai_assistant"
            assert terminal["ai_generated"] is True
            assert "React" in terminal["full_text"]

            # Ensure private memory was NEVER leaked into prompt context
            assert len(captured_prompts) == 1
            assert "React, TypeScript" in captured_prompts[0]
            assert "SECRET_PRIVATE_RATE_FLOOR_9999_USD" not in captured_prompts[0]
    finally:
        app.dependency_overrides.clear()


def test_phase16_live_ollama_independent_clones_per_account() -> None:
    """Live Qwen3:4B + ORVYN proof that 4 accounts retain separate memory and tailored responses."""
    settings = Settings()
    db = _Phase16InMemoryDb()
    db.client_memories.extend(
        [
            {
                "id": "66666666-6666-4666-8666-666666666601",
                "client_id": CLIENT_A_ID,
                "project_id": None,
                "memory_type": "design_preference",
                "knowledge_category": "personal_preferences",
                "content": "Prefers obsidian dark mode UI and super concise bullet points.",
                "is_confirmed": True,
                "is_shareable_with_freelancer": False,
                "memory_status": "active",
            },
            {
                "id": "66666666-6666-4666-8666-666666666602",
                "client_id": CLIENT_B_ID,
                "project_id": None,
                "memory_type": "design_preference",
                "knowledge_category": "personal_preferences",
                "content": "Prefers crisp daylight white theme and comprehensive step-by-step explanations.",
                "is_confirmed": True,
                "is_shareable_with_freelancer": False,
                "memory_status": "active",
            },
        ]
    )

    def _live_settings() -> Settings:
        return settings

    try:
        patches = _patch_all_db(db)
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            _use_user(CLIENT_A)
            app.dependency_overrides[get_settings] = _live_settings
            conv_a = client.get("/api/client/ai-twin/general/conversation").json()["conversation"]["id"]
            res_a = client.post(
                "/api/client/ai-twin/chat",
                json={
                    "project_id": None,
                    "conversation_id": conv_a,
                    "message": "Based on my confirmed preferences only, what theme color mode should my app use? Reply in one short sentence.",
                },
            )
            assert res_a.status_code == 200
            data_a = res_a.json()
            if not data_a.get("ai_available"):
                pytest.skip(f"Local Ollama daemon unavailable: {data_a.get('error')}")
            reply_a = data_a["ai_message"]["content"].lower()

            _use_user(CLIENT_B)
            app.dependency_overrides[get_settings] = _live_settings
            conv_b = client.get("/api/client/ai-twin/general/conversation").json()["conversation"]["id"]
            res_b = client.post(
                "/api/client/ai-twin/chat",
                json={
                    "project_id": None,
                    "conversation_id": conv_b,
                    "message": "Based on my confirmed preferences only, what theme color mode should my app use? Reply in one short sentence.",
                },
            )
            assert res_b.status_code == 200
            data_b = res_b.json()
            assert data_b.get("ai_available") is True
            reply_b = data_b["ai_message"]["content"].lower()

            assert "dark" in reply_a or "obsidian" in reply_a
            assert "dark" not in reply_b or "light" in reply_b or "white" in reply_b
            assert reply_a != reply_b
    finally:
        app.dependency_overrides.clear()
