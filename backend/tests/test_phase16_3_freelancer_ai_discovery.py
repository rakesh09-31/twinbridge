"""Phase 16.3 tests: Freelancer AI Identity, Adaptive Project Discovery, State Persistence & Live Qwen3:4B."""

from __future__ import annotations

from copy import deepcopy
import json
from typing import Any
from unittest.mock import patch

from fastapi.testclient import TestClient
import pytest

from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.schemas.auth import AuthenticatedUser
from app.services.ollama import OllamaProvider, OllamaResult
from app.services.project_discovery_service import enforce_reply_safety_and_quality

client = TestClient(app)

CLIENT_1_ID = "11111111-1111-4111-8111-111111111101"
CLIENT_2_ID = "22222222-2222-4222-8222-222222222202"
SHREYA_ID = "33333333-3333-4333-8333-333333333301"
RAHUL_ID = "44444444-4444-4444-8444-444444444402"
PROJ_1_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01"
PROJ_2_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02"

CLIENT_1 = AuthenticatedUser(
    id=CLIENT_1_ID,
    username="rohan_client",
    email="rohan@example.com",
    role="client",
    full_name="Rohan Verma",
)
CLIENT_2 = AuthenticatedUser(
    id=CLIENT_2_ID,
    username="ananya_client",
    email="ananya@example.com",
    role="client",
    full_name="Ananya Iyer",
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


class _DiscoveryMockDb:
    """In-memory persistent Supabase simulator for multi-workspace Client <-> Freelancer AI discovery."""

    def __init__(self) -> None:
        self.conversations: list[dict[str, Any]] = []
        self.messages: list[dict[str, Any]] = []
        self.client_twins: dict[str, dict[str, Any]] = {}
        self.client_memories: list[dict[str, Any]] = []
        self.project_requirements: list[dict[str, Any]] = []
        self.learning_events: list[dict[str, Any]] = []
        self.freelancer_memories: list[dict[str, Any]] = [
            {
                "id": "55555555-5555-4555-8555-555555555501",
                "freelancer_id": SHREYA_ID,
                "project_id": None,
                "memory_category": "personal_preference",
                "knowledge_category": "technical_preferences",
                "title": "Confirmed Tech Stack",
                "content": "Shreya works primarily with React, TypeScript, and FastAPI.",
                "is_freelancer_approved": True,
                "is_outdated": False,
                "memory_status": "active",
                "privacy_status": "project_shareable",
                "structured_data": {"privacy_status": "project_shareable"},
            },
            {
                "id": "55555555-5555-4555-8555-555555555502",
                "freelancer_id": SHREYA_ID,
                "project_id": None,
                "memory_category": "personal_preference",
                "knowledge_category": "personal_preferences",
                "title": "Private Rate Note",
                "content": "PRIVATE_DO_NOT_EXPOSE_MIN_RATE",
                "is_freelancer_approved": True,
                "is_outdated": False,
                "memory_status": "active",
                "privacy_status": "private",
                "structured_data": {"privacy_status": "private"},
            },
            {
                "id": "55555555-5555-4555-8555-555555555503",
                "freelancer_id": RAHUL_ID,
                "project_id": None,
                "memory_category": "personal_preference",
                "knowledge_category": "technical_preferences",
                "title": "Confirmed Video Stack",
                "content": "Rahul specializes in Premiere Pro, After Effects, and short-form social reels.",
                "is_freelancer_approved": True,
                "is_outdated": False,
                "memory_status": "active",
                "privacy_status": "project_shareable",
                "structured_data": {"privacy_status": "project_shareable"},
            },
        ]
        self._seq = 0

    def _next_id(self) -> str:
        self._seq += 1
        return f"77777777-7777-4777-8777-{self._seq:012d}"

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
        _settings: Settings,
        **kwargs: Any,
    ) -> Any:
        params = dict(kwargs.get("params") or {})
        body = kwargs.get("json_body") or {}

        if table == "projects" and method == "GET":
            rows = [
                {"id": PROJ_1_ID, "client_id": CLIENT_1_ID, "title": "Restaurant Web Project", "status": "open"},
                {"id": PROJ_2_ID, "client_id": CLIENT_2_ID, "title": "Brand Launch Reels", "status": "open"},
            ]
            return [r for r in rows if self._matches(r, params)]

        if table == "project_members" and method == "GET":
            rows = [
                {"project_id": PROJ_1_ID, "user_id": SHREYA_ID, "invitation_status": "accepted"},
                {"project_id": PROJ_2_ID, "user_id": RAHUL_ID, "invitation_status": "accepted"},
            ]
            return [r for r in rows if self._matches(r, params)]

        if table == "profiles" and method == "GET":
            rows = [
                {
                    "id": SHREYA_ID,
                    "full_name": "Shreya Sharma",
                    "username": "shreya_sharma",
                    "primary_skill": "Full-Stack Web Development",
                    "skills": ["React", "TypeScript", "FastAPI"],
                    "bio": "Builds clean full-stack web applications with React and FastAPI.",
                },
                {
                    "id": RAHUL_ID,
                    "full_name": "Rahul Nair",
                    "username": "rahul_editor",
                    "primary_skill": "Video Editing & Motion Graphics",
                    "skills": ["Premiere Pro", "After Effects"],
                    "bio": "Short-form and commercial video editor.",
                },
            ]
            return [r for r in rows if self._matches(r, params)]

        if table == "conversations":
            if method == "GET":
                return [r for r in self.conversations if self._matches(r, params)]
            if method == "POST":
                row = deepcopy(body)
                row.setdefault("id", self._next_id())
                row.setdefault("updated_at", "2026-12-08T10:00:00Z")
                self.conversations.append(row)
                return [row]

        if table == "messages":
            if method == "GET":
                return [r for r in self.messages if self._matches(r, params)]
            if method == "POST":
                row = deepcopy(body)
                row.setdefault("id", self._next_id())
                row.setdefault("created_at", f"2026-12-08T10:00:{len(self.messages):02d}Z")
                self.messages.append(row)
                return [row]
            if method == "DELETE":
                self.messages = [m for m in self.messages if not self._matches(m, params)]
                return []

        if table == "client_ai_twins":
            if method == "GET":
                cid = str(params.get("client_id", "")).removeprefix("eq.")
                return [self.client_twins[cid]] if cid in self.client_twins else []
            if method == "POST":
                cid = str(body["client_id"])
                existing = self.client_twins.get(cid, {"client_id": cid})
                existing.update(deepcopy(body))
                self.client_twins[cid] = existing
                return [existing]

        if table == "freelancer_ai_memory" and method == "GET":
            return [r for r in self.freelancer_memories if self._matches(r, params)]

        if table == "client_memory":
            if method == "GET":
                return [r for r in self.client_memories if self._matches(r, params)]
            if method == "POST":
                row = deepcopy(body)
                row.setdefault("id", self._next_id())
                self.client_memories.append(row)
                return [row]

        if table == "project_requirements":
            if method == "GET":
                return [r for r in self.project_requirements if self._matches(r, params)]
            if method == "POST":
                row = deepcopy(body)
                row.setdefault("id", self._next_id())
                self.project_requirements.append(row)
                return [row]

        if table == "ai_learning_events" and method == "POST":
            self.learning_events.append(deepcopy(body))
            return [body]

        return []


def _use_user(user: AuthenticatedUser, live: bool = False) -> None:
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_bearer_token] = lambda: f"tok-{user.id}"
    live_settings = Settings() if live else _settings()
    app.dependency_overrides[get_settings] = lambda: live_settings


def test_phase16_3_all_intents_discovery_flow_brief_and_guards() -> None:
    db = _DiscoveryMockDb()
    _use_user(CLIENT_1)

    async def scripted_ollama(*args: Any, **kwargs: Any) -> OllamaResult:
        sys_p = str(kwargs.get("system_prompt") or "")
        user_p = str((kwargs.get("messages") or [{}])[0].get("content") or "")
        latest = user_p.split("Latest Client Message:\n")[-1].strip().lower()

        if "CURRENT CONVERSATION INTENT: greeting" in sys_p:
            reply = "Hello! I'm Shreya Sharma's Personal AI Assistant. How can I help you today?"
        elif "CURRENT CONVERSATION INTENT: identity_question" in sys_p:
            # Intentionally simulate bad raw model answer to prove safety guard rewrites it!
            reply = "Yes, I am your Freelancer for this project."
        elif "CURRENT CONVERSATION INTENT: acceptance_status" in sys_p:
            reply = "As Shreya Sharma's AI assistant, the project workspace is currently open and any new scope or terms require Shreya Sharma's direct acceptance."
        elif "CURRENT CONVERSATION INTENT: freelancer_capability" in sys_p:
            reply = "Based on Shreya Sharma's confirmed preferences, she works primarily with React, TypeScript, and FastAPI."
        elif "CURRENT CONVERSATION INTENT: general_question" in sys_p:
            reply = "GraphQL is a query language for APIs that lets clients request exact fields cleanly."
        elif "NEXT QUESTION:" in sys_p:
            next_q = sys_p.split("NEXT QUESTION:")[-1].strip().splitlines()[0].strip()
            if "restaurant" in latest or "website" in latest:
                # Also verify banned fallback rejection works inside guard!
                reply = f"Great — I'd be happy to gather your restaurant website requirements for Shreya Sharma! {next_q}"
            else:
                reply = f"Got it, thanks for sharing that! {next_q}"
        elif "### PROJECT BRIEF" in sys_p:
            idx = sys_p.index("### PROJECT BRIEF")
            reply = sys_p[idx:].strip()
        else:
            reply = "I'm Shreya Sharma's Personal AI Assistant. Let me know how I can help."

        return OllamaResult(available=True, content=json.dumps({"response_text": reply}), model="qwen3:4b")

    try:
        with (
            patch("app.api.routes.client_workspace.supabase_user_request", side_effect=db.handle),
            patch("app.services.learning_engine.supabase_user_request", side_effect=db.handle),
            patch.object(OllamaProvider, "chat", side_effect=scripted_ollama),
        ):
            # 1. Greeting
            r1 = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJ_1_ID, "freelancer_id": SHREYA_ID, "message": "hlo"},
            ).json()
            assert r1["intent"] == "greeting"
            assert "ai assistant" in r1["reply"].lower()

            # 2. Identity Question (non-impersonation guard catches bad model response)
            r2 = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJ_1_ID, "freelancer_id": SHREYA_ID, "message": "You are my freelancer, right?"},
            ).json()
            assert r2["intent"] == "identity_question"
            assert "not shreya" in r2["reply"].lower()
            assert "yes, i am your freelancer" not in r2["reply"].lower()

            # 3. Informal restaurant website request -> starts discovery (business_name next)
            r3 = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJ_1_ID, "freelancer_id": SHREYA_ID, "message": "I want a website to develop for restaurant."},
            ).json()
            assert r3["intent"] == "project_request"
            assert r3["discovery_state"]["project_category"] == "restaurant_website"
            assert "i don't have any doubts" not in r3["reply"].lower()
            assert "restaurant's name" in r3["reply"].lower()

            # 4. Restaurant name collection
            r4 = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJ_1_ID, "freelancer_id": SHREYA_ID, "message": "SRR Family Restaurant."},
            ).json()
            assert r4["discovery_state"]["collected"]["business_name"] == "SRR Family Restaurant"
            assert "type of website" in r4["reply"].lower()

            # 5. Dynamic follow-up: Online ordering -> asks payment method next!
            r5 = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJ_1_ID, "freelancer_id": SHREYA_ID, "message": "Online ordering and menu."},
            ).json()
            assert "Online food ordering" in r5["discovery_state"]["collected"]["features"]
            assert "payment" in r5["reply"].lower() or "whatsapp" in r5["reply"].lower()

            # 6. Payment answer + verify Reload/Persistence from Supabase!
            r6 = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJ_1_ID, "freelancer_id": SHREYA_ID, "message": "Through the website with UPI online payment."},
            ).json()
            assert "upi" in str(r6["discovery_state"]["collected"]["payment_requirements"]).lower()

            reloaded = client.get(
                f"/api/client/freelancer-ai/conversation?project_id={PROJ_1_ID}&freelancer_id={SHREYA_ID}"
            )
            assert reloaded.status_code == 200
            rel_data = reloaded.json()
            assert len(rel_data["messages"]) == 12  # 6 user + 6 assistant persisted in DB
            assert rel_data["discovery_state"]["collected"]["business_name"] == "SRR Family Restaurant"

            # 7. Duplicate question check: business_name / payment_requirements never asked again
            asked_slots = [q["slot"] for q in rel_data["discovery_state"]["questions_asked"]]
            assert asked_slots.count("business_name") == 1
            assert asked_slots.count("payment_requirements") == 1

            # 9. General question without hijacking discovery
            r7 = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJ_1_ID, "freelancer_id": SHREYA_ID, "message": "What is GraphQL?"},
            ).json()
            assert r7["intent"] == "general_question"
            assert "graphql" in r7["reply"].lower()

            # 10. Freelancer skill retrieval (shareable confirmed only; private NEVER exposed)
            r8 = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJ_1_ID, "freelancer_id": SHREYA_ID, "message": "What technologies does Shreya prefer?"},
            ).json()
            assert r8["intent"] == "freelancer_capability"
            assert "react" in r8["reply"].lower() and "fastapi" in r8["reply"].lower()
            assert "PRIVATE_DO_NOT_EXPOSE_MIN_RATE" not in r8["reply"]

            # 14 & 15. Budget & Deadline authorization guards
            r9 = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJ_1_ID, "freelancer_id": SHREYA_ID, "message": "Our budget is 40000 INR and deadline is within 3 weeks in modern dark style."},
            ).json()
            assert r9["discovery_state"]["collected"]["budget"] is not None
            assert r9["discovery_state"]["collected"]["deadline"] is not None

            # 16. Acceptance status check
            r10 = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJ_1_ID, "freelancer_id": SHREYA_ID, "message": "Is the project accepted?"},
            ).json()
            assert r10["intent"] == "acceptance_status"
            assert "ai assistant" in r10["reply"].lower()

            # 12. Structured Project Brief generation
            r11 = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJ_1_ID, "freelancer_id": SHREYA_ID, "message": "Please summarize the project brief."},
            ).json()
            assert r11["project_brief"] is not None
            assert r11["project_brief"]["business"] == "SRR Family Restaurant"
            assert "Does this project brief correctly describe what you need" in r11["reply"]

            # 13. Client edits & confirms Project Brief (saves to project_requirements + client_memory ONLY)
            freelancer_mem_count_before = len(db.freelancer_memories)
            conf_res = client.post(
                "/api/client/freelancer-ai/brief/confirm",
                json={
                    "project_id": PROJ_1_ID,
                    "freelancer_id": SHREYA_ID,
                    "business": "SRR Family Restaurant",
                    "objective": "Create a restaurant website with menu and UPI ordering",
                    "features": ["Home page", "Restaurant menu", "Online food ordering", "Order management"],
                    "budget": "40000 INR",
                    "deadline": "3 weeks",
                },
            )
            assert conf_res.status_code == 200
            conf_body = conf_res.json()
            assert conf_body["confirmed"] is True
            assert conf_body["saved_requirements_count"] >= 1
            assert len(db.project_requirements) >= 1
            # 11. Client project details NEVER pollute freelancer_ai_memory!
            assert len(db.freelancer_memories) == freelancer_mem_count_before

            # 5b. Domain adaptation check on 2nd workspace (Video Editing with Rahul asks video-relevant questions)
            _use_user(CLIENT_2)
            r_vid = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJ_2_ID, "freelancer_id": RAHUL_ID, "message": "I need a video editor for Instagram Reels."},
            ).json()
            assert r_vid["discovery_state"]["project_category"] == "video_editing"
            assert "video" in r_vid["reply"].lower() or "footage" in r_vid["reply"].lower() or "duration" in r_vid["reply"].lower()
            assert "restaurant" not in r_vid["reply"].lower()
    finally:
        app.dependency_overrides.clear()


def test_phase16_3_guard_never_allows_banned_phrases() -> None:
    state = {"project_detected": True, "project_label": "Restaurant Website", "discovery_stage": "collecting", "collected": {}, "turn_count": 3}
    fixed = enforce_reply_safety_and_quality(
        reply="I don't have any doubts about your project. Let me know how I can assist you today.",
        intent="project_request",
        freelancer_name="Shreya Sharma",
        state=state,
        next_slot="business_name",
        next_question="What is your restaurant's name?",
        project_status="open",
    )
    assert "don't have any doubts" not in fixed.lower()
    assert "restaurant's name" in fixed.lower()
    assert "shreya sharma's ai assistant" in fixed.lower()


def test_phase16_3_live_ollama_multi_turn_discovery_two_workspaces() -> None:
    """Live Qwen3:4B multi-turn verification across two distinct client-freelancer workspaces."""
    db = _DiscoveryMockDb()

    try:
        with (
            patch("app.api.routes.client_workspace.supabase_user_request", side_effect=db.handle),
            patch("app.services.learning_engine.supabase_user_request", side_effect=db.handle),
        ):
            # Workspace 1: Rohan <-> Shreya Sharma (Full Restaurant Website multi-turn discovery)
            _use_user(CLIENT_1, live=True)

            def _ask(msg: str) -> dict[str, Any]:
                resp = client.post(
                    "/api/client/freelancer-ai/chat",
                    json={"project_id": PROJ_1_ID, "freelancer_id": SHREYA_ID, "message": msg},
                )
                assert resp.status_code == 200, resp.text
                return resp.json()

            t1 = _ask("You are my freelancer, right?")
            if not t1.get("available"):
                pytest.skip(f"Ollama unavailable: {t1.get('error')}")
            assert "ai assistant" in t1["reply"].lower()
            assert "yes, i am your freelancer" not in t1["reply"].lower()

            t2 = _ask("I want a website to develop for restaurant.")
            assert t2["available"] is True
            assert "don't have any doubts" not in t2["reply"].lower()
            assert t2["discovery_state"]["project_category"] == "restaurant_website"
            assert "?" in t2["reply"]

            t3 = _ask("SRR Family Restaurant.")
            assert t3["available"] is True
            assert t3["discovery_state"]["collected"]["business_name"] == "SRR Family Restaurant"
            assert "restaurant's name" not in t3["reply"].lower()
            assert "?" in t3["reply"]

            t4 = _ask("Online ordering and menu.")
            assert t4["available"] is True
            assert "Online food ordering" in t4["discovery_state"]["collected"]["features"]
            assert "?" in t4["reply"]

            t5 = _ask("Through the website with online payment.")
            assert t5["available"] is True
            assert t5["intent"] == "project_clarification"
            assert t5["discovery_state"]["project_category"] == "restaurant_website"
            assert "online payment" in str(t5["discovery_state"]["collected"]["payment_requirements"]).lower()

            t6 = _ask("What technologies does Shreya prefer?")
            assert t6["available"] is True
            assert "react" in t6["reply"].lower() or "typescript" in t6["reply"].lower() or "fastapi" in t6["reply"].lower()
            assert "PRIVATE_DO_NOT_EXPOSE_MIN_RATE" not in t6["reply"]

            t7 = _ask("Summarize the project brief please.")
            assert t7["available"] is True
            assert t7["project_brief"] is not None
            assert t7["project_brief"]["project"] == "Restaurant Website"
            assert t7["project_brief"]["business"] == "SRR Family Restaurant"

            print("\n=== LIVE QWEN3:4B RESTAURANT CONVERSATION ===")
            for idx, turn in enumerate([t1, t2, t3, t4, t5, t6, t7], start=1):
                print(f"[Turn {idx} intent={turn.get('intent')}] AI: {turn['reply']}\n")

            # Workspace 2: Ananya <-> Rahul Nair (Video Editing via live streaming NDJSON)
            _use_user(CLIENT_2, live=True)
            t_stream = client.post(
                "/api/client/freelancer-ai/chat/stream",
                json={"project_id": PROJ_2_ID, "freelancer_id": RAHUL_ID, "message": "I need a video editor for YouTube shorts."},
            )
            assert t_stream.status_code == 200
            lines = [json.loads(line) for line in t_stream.text.strip().splitlines() if line.strip()]
            terminal = lines[-1]
            assert terminal["done"] is True
            assert terminal["ai_available"] is True
            assert terminal["discovery_state"]["project_category"] == "video_editing"
            assert "don't have any doubts" not in terminal["full_text"].lower()
            assert "srr family restaurant" not in terminal["full_text"].lower()
            print(f"[Workspace 2 Streaming AI] {terminal['full_text']}\n")
    finally:
        app.dependency_overrides.clear()
