"""End-to-end automated QA suite for TwinBridge AI's assistant ecosystem.

Covers:
- 10 consecutive streaming messages for Client AI Twin
- 10 consecutive streaming messages for Freelancer AI Assistant
- Cross-account memory/conversation privacy isolation (2 clients, 2 freelancers)
- Role-based authorization guards
- Concurrent streaming requests with zero cross-talk
- Stream generator cleanup (aclose on early exit)
- Gemini HTTP status matrix (permanent 4xx fail-fast vs transient 429/5xx retry)
"""

from __future__ import annotations

import asyncio
import json
import time
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.auth import AuthenticatedUser, get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.main import create_app
from app.services.ai_provider import GeminiProvider
from app.services.ai_service import ClientAiTwinService
from app.services.orvyn_adapter import OrvynAdapter

TEN_TURN_SEQUENCE = [
    "Hello!",
    "What is the best approach for building a fast web app?",
    "Can you elaborate on the caching part?",
    "Based on your previous answer, which option is simpler for a small team?",
    "I prefer minimalist dark blue designs and concise updates.",
    "What projects am I currently working on?",
    "Wait, what color preference did I just mention earlier?",
    "Here is a longer detailed requirement note: " + ("We need clean API contracts, strict RBAC, automated tests, and responsive mobile layouts. " * 12),
    "Thanks, keep it short.",
    "What should our next milestone be?",
]


def _gemini_settings() -> Settings:
    return Settings(
        ai_provider="gemini",
        gemini_api_key="qa-fake-key-never-logged",
        gemini_model="gemini-2.5-flash",
        gemini_timeout=30.0,
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_qa",
        ai_temperature=0.4,
    )


@pytest.mark.anyio
async def test_client_ai_twin_ten_consecutive_streaming_messages(monkeypatch) -> None:
    conv_id = "11111111-1111-4111-8111-111111111101"
    client_id = "22222222-2222-4222-8222-222222222201"
    stored_msgs: list[dict[str, Any]] = []
    stored_memories: list[dict[str, Any]] = []
    seen_prompts: list[str] = []
    latencies_ms: list[float] = []

    async def fake_supabase(method: str, table: str, token: str, settings: Settings, params=None, json_body=None, prefer=None):
        if method == "GET" and table == "client_ai_conversations":
            return [{"id": conv_id, "client_id": client_id, "project_id": None, "title": "QA General"}]
        if method == "GET" and table == "client_ai_messages":
            return list(stored_msgs)
        if method == "POST" and table == "client_ai_messages":
            row = {"id": f"c-msg-{len(stored_msgs) + 1}", **(json_body or {})}
            stored_msgs.append(row)
            return [row]
        if method == "GET" and table == "client_memory":
            return list(stored_memories)
        return []

    async def fake_get_discovery(**_kwargs):
        return {"status": "active", "answered_categories": [], "asked_questions": []}

    async def fake_save_discovery(**kwargs):
        return kwargs.get("state") or {"status": "active"}

    async def fake_get_profile(**_kwargs):
        return {"preferred_tone": "professional"}

    async def fake_insert_memory(**kwargs):
        mem = {
            "id": f"mem-{len(stored_memories) + 1}",
            "client_id": kwargs.get("client_id"),
            "knowledge_category": kwargs.get("category"),
            "content": kwargs.get("content"),
            "is_confirmed": False,
        }
        stored_memories.append(mem)
        return mem

    async def fake_stream_chat(*, user_message, user_prompt, twinbridge_role, **_kwargs):
        turn = len(seen_prompts) + 1
        seen_prompts.append(user_prompt or user_message)
        reply = f"Client AI Turn {turn} reply."
        yield {
            "assistant": "Client AI Twin",
            "twinbridge_role": twinbridge_role,
            "intent": "GENERAL",
            "badge": "General",
            "color": "#7047ff",
            "model": "gemini-2.5-flash",
            "content": reply,
            "done": False,
        }
        yield {
            "assistant": "Client AI Twin",
            "twinbridge_role": twinbridge_role,
            "intent": "GENERAL",
            "badge": "General",
            "color": "#7047ff",
            "model": "gemini-2.5-flash",
            "content": "",
            "full_text": reply,
            "ai_available": True,
            "done": True,
        }

    monkeypatch.setattr("app.api.routes.ai_twin.supabase_user_request", fake_supabase)
    monkeypatch.setattr("app.api.routes.ai_twin.get_discovery_state", fake_get_discovery)
    monkeypatch.setattr("app.api.routes.ai_twin.save_discovery_state", fake_save_discovery)
    monkeypatch.setattr("app.api.routes.ai_twin.get_personal_ai_profile", fake_get_profile)
    monkeypatch.setattr("app.api.routes.ai_twin.insert_client_memory", fake_insert_memory)
    monkeypatch.setattr("app.api.routes.ai_twin.OrvynAdapter.stream_chat", fake_stream_chat)

    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id=client_id, email="client1@example.com", role="client"
    )
    app.dependency_overrides[get_bearer_token] = lambda: "fake-client-1-token"

    with TestClient(app) as client:
        for idx, msg in enumerate(TEN_TURN_SEQUENCE, start=1):
            t0 = time.perf_counter()
            resp = client.post(
                "/api/client/ai-twin/chat/stream",
                json={"conversation_id": conv_id, "message": msg},
            )
            latencies_ms.append((time.perf_counter() - t0) * 1000)
            assert resp.status_code == 200, f"Turn {idx} HTTP {resp.status_code}"
            events = [json.loads(line) for line in resp.text.strip().splitlines() if line.strip()]
            assert events[-1]["done"] is True, f"Turn {idx} missing terminal done=True"
            assert events[-1]["ai_available"] is True, f"Turn {idx} unavailable"

    assert len(seen_prompts) == 10
    assert "(New conversation)" in seen_prompts[0]
    assert "Client AI Turn 1 reply." in seen_prompts[1]
    assert "Client AI Turn 9 reply." in seen_prompts[9]
    # Latest message must appear only once in its own prompt (never duplicated in history)
    assert seen_prompts[4].count(TEN_TURN_SEQUENCE[4]) == 1
    assert len(stored_msgs) == 20  # 10 user + 10 assistant messages
    assert len(stored_memories) >= 1  # preference turn learned
    get_settings.cache_clear()


@pytest.mark.anyio
async def test_freelancer_ai_ten_consecutive_streaming_messages(monkeypatch) -> None:
    conv_id = "33333333-3333-4333-8333-333333333301"
    freelancer_id = "44444444-4444-4444-8444-444444444401"
    stored_msgs: list[dict[str, Any]] = []
    seen_prompts: list[str] = []

    async def fake_supabase(method: str, table: str, token: str, settings: Settings, params=None, json_body=None, prefer=None):
        if method == "GET" and table == "freelancer_ai_conversations":
            return [{"id": conv_id, "freelancer_id": freelancer_id, "project_id": None, "title": "QA Freelancer"}]
        if method == "GET" and table == "freelancer_ai_messages":
            return list(stored_msgs)
        if method == "POST" and table == "freelancer_ai_messages":
            # Simulate a transient post-stream DB write failure on turn 5 AI message
            if (json_body or {}).get("sender_role") == "freelancer_ai_assistant" and len(stored_msgs) == 9:
                raise RuntimeError("Transient post-stream Supabase write failure")
            row = {"id": f"f-msg-{len(stored_msgs) + 1}", **(json_body or {})}
            stored_msgs.append(row)
            return [row]
        return []

    async def fake_safe_get(*_args, **_kwargs):
        return []

    async def fake_get_discovery(**_kwargs):
        return {"status": "active", "answered_categories": [], "asked_questions": []}

    async def fake_save_discovery(**kwargs):
        return kwargs.get("state") or {"status": "active"}

    async def fake_get_profile(**_kwargs):
        return {"preferred_tone": "concise"}

    async def fake_insert_memory(**_kwargs):
        return {"id": "f-mem-1", "content": "pref"}

    async def fake_stream_chat(*, user_message, user_prompt, twinbridge_role, **_kwargs):
        turn = len(seen_prompts) + 1
        seen_prompts.append(user_prompt or user_message)
        reply = f"Freelancer AI Turn {turn} reply."
        yield {
            "assistant": "Freelancer AI Assistant",
            "twinbridge_role": twinbridge_role,
            "intent": "GENERAL",
            "badge": "General",
            "color": "#7047ff",
            "model": "gemini-2.5-flash",
            "content": reply,
            "done": False,
        }
        yield {
            "assistant": "Freelancer AI Assistant",
            "twinbridge_role": twinbridge_role,
            "intent": "GENERAL",
            "badge": "General",
            "color": "#7047ff",
            "model": "gemini-2.5-flash",
            "content": "",
            "full_text": reply,
            "ai_available": True,
            "done": True,
        }

    monkeypatch.setattr("app.api.routes.freelancer_ai.supabase_user_request", fake_supabase)
    monkeypatch.setattr("app.api.routes.freelancer_ai.get_discovery_state", fake_get_discovery)
    monkeypatch.setattr("app.api.routes.freelancer_ai.save_discovery_state", fake_save_discovery)
    monkeypatch.setattr("app.api.routes.freelancer_ai.get_personal_ai_profile", fake_get_profile)
    monkeypatch.setattr("app.api.routes.freelancer_ai.insert_freelancer_memory", fake_insert_memory)
    monkeypatch.setattr("app.api.routes.freelancer_ai.OrvynAdapter.stream_chat", fake_stream_chat)

    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id=freelancer_id, email="freelancer1@example.com", role="freelancer"
    )
    app.dependency_overrides[get_bearer_token] = lambda: "fake-freelancer-1-token"

    with TestClient(app) as client:
        for idx, msg in enumerate(TEN_TURN_SEQUENCE, start=1):
            resp = client.post(
                "/api/freelancer/ai/chat/stream",
                json={"conversation_id": conv_id, "message": msg},
            )
            assert resp.status_code == 200, f"Freelancer turn {idx} HTTP {resp.status_code}"
            events = [json.loads(line) for line in resp.text.strip().splitlines() if line.strip()]
            assert events[-1]["done"] is True, f"Freelancer turn {idx} missing done=True"
            assert events[-1]["ai_available"] is True, f"Freelancer turn {idx} unavailable"

    assert len(seen_prompts) == 10
    get_settings.cache_clear()


def test_cross_account_memory_isolation_and_role_guards() -> None:
    svc = ClientAiTwinService(_gemini_settings())
    rag_a = svc.build_project_rag_context(
        project=None,
        client_id="client-a",
        memories=[
            {"id": "m-a", "client_id": "client-a", "knowledge_category": "design_preferences", "content": "SECRET_CLIENT_A_EMERALD", "is_confirmed": True},
            {"id": "m-b", "client_id": "client-b", "knowledge_category": "design_preferences", "content": "SECRET_CLIENT_B_CRIMSON", "is_confirmed": True},
        ],
    )
    assert "SECRET_CLIENT_A_EMERALD" in rag_a.context_text
    assert "SECRET_CLIENT_B_CRIMSON" not in rag_a.context_text

    # Role guard: freelancer cannot access Client AI Twin; client cannot access Freelancer AI
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id="freelancer-x", email="fx@example.com", role="freelancer"
    )
    with TestClient(app) as client:
        assert client.post("/api/client/ai-twin/chat/stream", json={"message": "hi"}).status_code == 403

    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id="client-x", email="cx@example.com", role="client"
    )
    with TestClient(app) as client:
        assert client.post("/api/freelancer/ai/chat/stream", json={"message": "hi"}).status_code == 403
    get_settings.cache_clear()


@pytest.mark.anyio
async def test_orvyn_stream_closes_provider_generator_on_early_exit(monkeypatch) -> None:
    closed = {"flag": False}

    class FakeProvider:
        provider_name = "gemini"
        model = "gemini-2.5-flash"

        async def stream_chat(self, **_kwargs):
            try:
                yield '{"response_text": "Part 1 '
                yield 'Part 2"}'
            finally:
                closed["flag"] = True

    monkeypatch.setattr("app.services.orvyn_adapter.get_ai_provider", lambda *_a, **_kw: FakeProvider())

    gen = OrvynAdapter.stream_chat(
        user_message="hi",
        system_prompt="sys",
        twinbridge_role="client",
        settings=_gemini_settings(),
    )
    async for _evt in gen:
        await gen.aclose()
        break

    assert closed["flag"] is True


@pytest.mark.anyio
async def test_gemini_http_error_matrix(monkeypatch) -> None:
    async def no_sleep(_d: float) -> None:
        return None

    monkeypatch.setattr("app.services.ai_provider.asyncio.sleep", no_sleep)

    # Permanent 4xx errors fail immediately (1 attempt)
    for code in (400, 401, 403, 404):
        calls = {"n": 0}

        def make_handler(status_code: int, c=calls):
            def _h(_req: httpx.Request) -> httpx.Response:
                c["n"] += 1
                return httpx.Response(status_code, json={"error": {"message": f"err {status_code}"}})
            return _h

        async with httpx.AsyncClient(transport=httpx.MockTransport(make_handler(code))) as client:
            res = await GeminiProvider(_gemini_settings(), http_client=client).chat(
                system_prompt="s", messages=[{"role": "user", "content": "hi"}]
            )
        assert res.available is False
        assert calls["n"] == 1, f"HTTP {code} should not retry"

    # Transient 429 & 5xx errors retry up to max 2 retries (3 total attempts)
    for code in (429, 500, 502, 503, 504):
        calls = {"n": 0}

        def make_handler(status_code: int, c=calls):
            def _h(_req: httpx.Request) -> httpx.Response:
                c["n"] += 1
                return httpx.Response(status_code, json={"error": {"message": f"transient {status_code}"}})
            return _h

        async with httpx.AsyncClient(transport=httpx.MockTransport(make_handler(code))) as client:
            res = await GeminiProvider(_gemini_settings(), http_client=client).chat(
                system_prompt="s", messages=[{"role": "user", "content": "hi"}]
            )
        assert res.available is False
        assert calls["n"] == 3, f"HTTP {code} should try 3 times (1 + 2 retries)"


@pytest.mark.anyio
async def test_concurrent_orvyn_streams_have_no_cross_talk(monkeypatch) -> None:
    class FakeProvider:
        provider_name = "gemini"
        model = "gemini-2.5-flash"

        async def stream_chat(self, *, system_prompt, **_kwargs):
            tag = "ALPHA" if "ALPHA" in system_prompt else "BETA"
            yield f'{{"response_text": "{tag}-1 '
            await asyncio.sleep(0.02)
            yield f'{tag}-2"}}'

    monkeypatch.setattr("app.services.orvyn_adapter.get_ai_provider", lambda *_a, **_kw: FakeProvider())

    async def collect(role: str, sys_prompt: str) -> str:
        out = ""
        async for evt in OrvynAdapter.stream_chat(
            user_message="hi",
            system_prompt=sys_prompt,
            twinbridge_role=role,
            settings=_gemini_settings(),
        ):
            if evt.get("done"):
                out = evt.get("full_text", "")
        return out

    res_a, res_b = await asyncio.gather(
        collect("client", "CONTEXT ALPHA"),
        collect("freelancer", "CONTEXT BETA"),
    )
    assert res_a == "ALPHA-1 ALPHA-2"
    assert res_b == "BETA-1 BETA-2"
