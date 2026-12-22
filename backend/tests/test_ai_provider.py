"""Unit tests for the hybrid AI provider abstraction (Ollama + Google Gemini REST API)."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest
from pydantic import BaseModel

from app.core.config import Settings
from app.services.ai_provider import (
    DEFAULT_GEMINI_MODEL,
    GeminiProvider,
    convert_json_schema_to_gemini,
    get_ai_provider,
)
from app.services.ai_service import ClientAiTwinService
from app.services.dual_agent_service import DualAgentService
from app.services.freelancer_ai_service import FreelancerAiService
from app.services.learning_engine import extract_signals_with_llm
from app.services.ollama import OllamaProvider
from app.services.orvyn_adapter import OrvynAdapter
from app.services.solution_discovery_service import SolutionDiscoveryService


class _SampleNested(BaseModel):
    label: str
    score: float


class _SampleOutput(BaseModel):
    answer: str
    items: list[_SampleNested]
    note: str | None = None


def _make_gemini_settings(**overrides: Any) -> Settings:
    params: dict[str, Any] = {
        "ai_provider": "gemini",
        "gemini_api_key": "fake-gemini-key-secret-value",
        "gemini_model": DEFAULT_GEMINI_MODEL,
        "gemini_timeout": 30.0,
        "ollama_base_url": "http://127.0.0.1:11434",
        "ollama_model": "qwen3:4b",
        "ai_temperature": 0.4,
    }
    params.update(overrides)
    return Settings(**params)


def _make_ollama_settings(**overrides: Any) -> Settings:
    params: dict[str, Any] = {
        "ai_provider": "ollama",
        "ollama_base_url": "http://127.0.0.1:11434",
        "ollama_model": "qwen3:4b",
        "ai_temperature": 0.4,
    }
    params.update(overrides)
    return Settings(**params)


def test_provider_factory_selects_expected_provider() -> None:
    ollama_provider = get_ai_provider(_make_ollama_settings())
    assert isinstance(ollama_provider, OllamaProvider)
    assert ollama_provider.provider_name == "ollama"
    assert ollama_provider.model == "qwen3:4b"

    gemini_provider = get_ai_provider(_make_gemini_settings())
    assert isinstance(gemini_provider, GeminiProvider)
    assert gemini_provider.provider_name == "gemini"
    assert gemini_provider.model == DEFAULT_GEMINI_MODEL

    with pytest.raises(ValueError, match="Unsupported AI_PROVIDER"):
        get_ai_provider(_make_gemini_settings(ai_provider="invalid"))


def test_default_gemini_model_and_env_override_normalization() -> None:
    assert DEFAULT_GEMINI_MODEL == "gemini-3.5-flash-lite"
    default_settings = Settings(_env_file=None)
    assert default_settings.gemini_model == "gemini-3.5-flash-lite"

    override = _make_gemini_settings(gemini_model="models/gemini-3.5-flash-lite")
    provider = GeminiProvider(override)
    assert provider.model == "gemini-3.5-flash-lite"

    custom = _make_gemini_settings(gemini_model="gemini-2.5-flash", gemini_fallback_model="models/gemini-3.5-flash-lite")
    custom_provider = GeminiProvider(custom)
    assert custom_provider.model == "gemini-2.5-flash"
    assert custom_provider.fallback_model == "gemini-3.5-flash-lite"


@pytest.mark.anyio
async def test_gemini_404_error_guides_model_override() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            404,
            json={"error": {"status": "NOT_FOUND", "message": "Model is unavailable to new users."}},
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as client:
        provider = GeminiProvider(_make_gemini_settings(gemini_model="gemini-2.5-flash"), http_client=client)
        ok, models, err = await provider.check_health()

    assert ok is False
    assert models == []
    assert err is not None
    assert "HTTP 404" in err
    assert "GEMINI_MODEL" in err
    assert "gemini-3.5-flash-lite" in err


def test_schema_converter_handles_pydantic_defs_and_nullable() -> None:
    raw_schema = _SampleOutput.model_json_schema()
    converted = convert_json_schema_to_gemini(raw_schema)
    assert converted is not None
    assert converted["type"] == "OBJECT"
    assert "answer" in converted["properties"]
    assert converted["properties"]["answer"]["type"] == "STRING"
    assert converted["properties"]["items"]["type"] == "ARRAY"
    assert converted["properties"]["items"]["items"]["type"] == "OBJECT"
    assert converted["properties"]["items"]["items"]["properties"]["score"]["type"] == "NUMBER"
    assert converted["properties"]["note"]["type"] == "STRING"
    assert converted["properties"]["note"]["nullable"] is True
    assert "$defs" not in converted


@pytest.mark.anyio
async def test_gemini_chat_request_construction_and_parsing() -> None:
    captured: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["api_key_header"] = request.headers.get("x-goog-api-key")
        captured["body"] = json.loads(request.content.decode("utf-8"))
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"text": "internal thought", "thought": True},
                                {"text": "Hello from Gemini TwinBridge!"},
                            ]
                        },
                        "finishReason": "STOP",
                    }
                ]
            },
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as client:
        provider = GeminiProvider(_make_gemini_settings(gemini_model="gemini-2.5-flash"), http_client=client)
        res = await provider.chat(
            system_prompt="You are Client AI Twin.",
            messages=[
                {"role": "user", "content": "Hi"},
                {"role": "assistant", "content": "Hello!"},
                {"role": "user", "content": "Summarize my goals."},
            ],
            temperature=0.2,
            num_predict=512,
        )

    assert res.available is True
    assert res.model == "gemini-2.5-flash"
    assert res.content == "Hello from Gemini TwinBridge!"
    assert ":generateContent" in captured["url"]
    assert "fake-gemini-key-secret-value" not in captured["url"]
    assert captured["api_key_header"] == "fake-gemini-key-secret-value"
    body = captured["body"]
    assert body["systemInstruction"] == {"parts": [{"text": "You are Client AI Twin."}]}
    assert [c["role"] for c in body["contents"]] == ["user", "model", "user"]
    assert body["generationConfig"]["temperature"] == 0.2
    assert body["generationConfig"]["maxOutputTokens"] == 512
    assert body["generationConfig"]["thinkingConfig"] == {"thinkingBudget": 0}


@pytest.mark.anyio
async def test_gemini_structured_json_schema_mode() -> None:
    captured: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["body"] = json.loads(request.content.decode("utf-8"))
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"text": json.dumps({"answer": "ok", "items": [{"label": "a", "score": 0.9}]})}
                            ]
                        }
                    }
                ]
            },
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as client:
        provider = GeminiProvider(_make_gemini_settings(), http_client=client)
        res = await provider.chat(
            system_prompt="Return JSON.",
            messages=[{"role": "user", "content": "Test"}],
            response_format=_SampleOutput.model_json_schema(),
        )

    assert res.available is True
    parsed = _SampleOutput.model_validate_json(res.content)
    assert parsed.answer == "ok"
    assert parsed.items[0].label == "a"
    gen_cfg = captured["body"]["generationConfig"]
    assert gen_cfg["responseMimeType"] == "application/json"
    assert gen_cfg["responseSchema"]["type"] == "OBJECT"


@pytest.mark.anyio
async def test_gemini_stream_chat_sse_parsing() -> None:
    sse_payload = (
        'data: {"candidates":[{"content":{"parts":[{"text":"Hello "}]}}]}\n\n'
        'data: {"candidates":[{"content":{"parts":[{"text":"thought","thought":true}]}}]}\n\n'
        'data: {"candidates":[{"content":{"parts":[{"text":"world!"}]}}]}\n\n'
    )

    def handler(request: httpx.Request) -> httpx.Response:
        assert "streamGenerateContent?alt=sse" in str(request.url)
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            content=sse_payload.encode("utf-8"),
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as client:
        provider = GeminiProvider(_make_gemini_settings(), http_client=client)
        chunks = [
            chunk
            async for chunk in provider.stream_chat(
                system_prompt="Stream test",
                messages=[{"role": "user", "content": "Say hi"}],
            )
        ]

    assert "".join(chunks) == "Hello world!"


@pytest.mark.anyio
async def test_gemini_error_and_safety_block_handling() -> None:
    secret = "fake-gemini-key-secret-value"

    def auth_fail(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, json={"error": {"message": f"Invalid key {secret}"}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(auth_fail)) as client:
        provider = GeminiProvider(_make_gemini_settings(), http_client=client)
        res = await provider.chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])
        assert res.available is False
        assert res.error is not None
        assert "403" in res.error
        assert secret not in res.error

    def rate_limit(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": {"message": "Quota exceeded"}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(rate_limit)) as client:
        provider = GeminiProvider(_make_gemini_settings(), http_client=client)
        res = await provider.chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])
        assert res.available is False
        assert "429" in (res.error or "")

    def safety_block(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"promptFeedback": {"blockReason": "SAFETY"}},
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(safety_block)) as client:
        provider = GeminiProvider(_make_gemini_settings(), http_client=client)
        res = await provider.chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])
        assert res.available is False
        assert "blocked" in (res.error or "").lower()


@pytest.mark.anyio
async def test_gemini_health_check_and_services_use_provider_factory() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and f"/models/{DEFAULT_GEMINI_MODEL}" in str(request.url):
            return httpx.Response(200, json={"name": f"models/{DEFAULT_GEMINI_MODEL}"})
        if request.method == "POST" and ":generateContent" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "text": json.dumps(
                                            {
                                                "summary": "Plan ready",
                                                "steps": ["Step 1"],
                                                "risks": [],
                                                "recommendations": [],
                                            }
                                        )
                                    }
                                ]
                            }
                        }
                    ]
                },
            )
        return httpx.Response(404)

    settings = _make_gemini_settings()
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        client_svc = ClientAiTwinService(settings, http_client=client)
        freelancer_svc = FreelancerAiService(settings, http_client=client)
        dual_svc = DualAgentService(settings, http_client=client)
        discovery_svc = SolutionDiscoveryService(settings)

        assert isinstance(client_svc.provider, GeminiProvider)
        assert isinstance(freelancer_svc.provider, GeminiProvider)
        assert isinstance(dual_svc.provider, GeminiProvider)
        assert isinstance(discovery_svc.provider, GeminiProvider)

        health, models = await client_svc.check_model_health()
        assert health.provider == "gemini"
        assert health.configured_model == DEFAULT_GEMINI_MODEL
        assert health.ollama_status == "reachable"
        assert health.model_available is True
        assert models == [DEFAULT_GEMINI_MODEL]

        orvyn_res = await OrvynAdapter.run_multi_agent_delegation(
            agent_id="planner",
            task="Plan a FastAPI deployment",
            authorized_context="Project: TwinBridge AI",
            owner_role="freelancer",
            settings=settings,
            http_client=client,
        )
        assert orvyn_res.ai_available is True
        assert orvyn_res.model == DEFAULT_GEMINI_MODEL


@pytest.mark.anyio
async def test_gemini_retries_transient_503_with_retry_after_and_recovers(monkeypatch) -> None:
    calls = {"count": 0}
    sleeps: list[float] = []

    async def fake_sleep(delay: float) -> None:
        sleeps.append(delay)

    monkeypatch.setattr("app.services.ai_provider.asyncio.sleep", fake_sleep)

    def handler(_request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        if calls["count"] == 1:
            return httpx.Response(503, headers={"Retry-After": "1"}, json={"error": {"message": "Overloaded"}})
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": "Recovered after 503!"}]}}]},
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = GeminiProvider(_make_gemini_settings(), http_client=client)
        res = await provider.chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])

    assert res.available is True
    assert res.content == "Recovered after 503!"
    assert calls["count"] == 2
    assert sleeps == [1.0]


@pytest.mark.anyio
async def test_gemini_exhausts_max_two_retries_on_persistent_503_and_does_not_retry_403(monkeypatch) -> None:
    sleeps: list[float] = []

    async def fake_sleep(delay: float) -> None:
        sleeps.append(delay)

    monkeypatch.setattr("app.services.ai_provider.asyncio.sleep", fake_sleep)

    count_503 = {"n": 0}

    def always_503(_request: httpx.Request) -> httpx.Response:
        count_503["n"] += 1
        return httpx.Response(503, json={"error": {"message": "Unavailable"}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(always_503)) as client:
        provider = GeminiProvider(_make_gemini_settings(), http_client=client)
        res = await provider.chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])

    assert res.available is False
    assert "503" in (res.error or "")
    assert count_503["n"] == 3  # 1 initial + 2 retries
    assert len(sleeps) == 2

    count_403 = {"n": 0}
    sleeps.clear()

    def always_403(_request: httpx.Request) -> httpx.Response:
        count_403["n"] += 1
        return httpx.Response(403, json={"error": {"message": "Invalid key"}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(always_403)) as client:
        provider = GeminiProvider(_make_gemini_settings(), http_client=client)
        res = await provider.chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])

    assert res.available is False
    assert count_403["n"] == 1  # permanent error never retried
    assert sleeps == []


@pytest.mark.anyio
async def test_gemini_stream_chat_retries_transient_503_before_first_chunk(monkeypatch) -> None:
    sleeps: list[float] = []

    async def fake_sleep(delay: float) -> None:
        sleeps.append(delay)

    monkeypatch.setattr("app.services.ai_provider.asyncio.sleep", fake_sleep)

    calls = {"n": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(503, json={"error": {"message": "Overloaded"}})
        sse = 'data: {"candidates":[{"content":{"parts":[{"text":"Stream recovered"}]}}]}\n\n'
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=sse.encode("utf-8"))

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = GeminiProvider(_make_gemini_settings(), http_client=client)
        chunks = [c async for c in provider.stream_chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])]

    assert "".join(chunks) == "Stream recovered"
    assert calls["n"] == 2
    assert len(sleeps) == 1


@pytest.mark.anyio
async def test_client_ai_twin_two_consecutive_streaming_messages(monkeypatch) -> None:
    """Regression test: msg 1 succeeds, then msg 2 succeeds even when post-stream memory insert fails."""
    from fastapi.testclient import TestClient

    from app.core.auth import AuthenticatedUser, get_bearer_token, get_current_user
    from app.core.config import get_settings
    from app.main import create_app

    conv_id = "11111111-1111-4111-8111-111111111111"
    user_id = "22222222-2222-4222-8222-222222222222"
    stored_msgs: list[dict[str, Any]] = []
    seen_prompts: list[str] = []

    async def fake_supabase(method: str, table: str, token: str, settings: Settings, params=None, json_body=None, prefer=None):
        if method == "GET" and table == "client_ai_conversations":
            return [{"id": conv_id, "client_id": user_id, "project_id": None, "title": "General"}]
        if method == "GET" and table == "client_ai_messages":
            return list(stored_msgs)
        if method == "POST" and table == "client_ai_messages":
            row = {"id": f"msg-{len(stored_msgs) + 1}", **(json_body or {})}
            stored_msgs.append(row)
            return [row]
        if method == "GET" and table == "client_memory":
            return []
        return []

    async def fake_get_discovery(**_kwargs):
        return {"status": "active", "answered_categories": [], "asked_questions": []}

    async def fake_save_discovery(**kwargs):
        return kwargs.get("state") or {"status": "active"}

    async def fake_get_profile(**_kwargs):
        return {}

    async def fake_insert_memory(**_kwargs):
        raise RuntimeError("Simulated transient Supabase memory write failure")

    async def fake_stream_chat(*, user_message, user_prompt, system_prompt, twinbridge_role, settings, **_kwargs):
        seen_prompts.append(user_prompt or user_message)
        reply = f"Reply #{len(seen_prompts)} for: {user_message}"
        yield {
            "assistant": "Client AI Twin",
            "twinbridge_role": twinbridge_role,
            "intent": "GENERAL",
            "badge": "General",
            "color": "#7047ff",
            "model": DEFAULT_GEMINI_MODEL,
            "content": reply,
            "done": False,
        }
        yield {
            "assistant": "Client AI Twin",
            "twinbridge_role": twinbridge_role,
            "intent": "GENERAL",
            "badge": "General",
            "color": "#7047ff",
            "model": DEFAULT_GEMINI_MODEL,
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
        id=user_id, email="client@example.com", role="client"
    )
    app.dependency_overrides[get_bearer_token] = lambda: "fake-token"

    with TestClient(app) as client:
        r1 = client.post(
            "/api/client/ai-twin/chat/stream",
            json={"conversation_id": conv_id, "message": "Hello"},
        )
        assert r1.status_code == 200
        ev1 = [json.loads(line) for line in r1.text.strip().splitlines() if line.strip()]
        assert ev1[-1]["done"] is True
        assert ev1[-1]["ai_available"] is True

        # Second message includes a preference so insert_client_memory is invoked and raises
        r2 = client.post(
            "/api/client/ai-twin/chat/stream",
            json={"conversation_id": conv_id, "message": "I prefer minimalist dark blue designs"},
        )
        assert r2.status_code == 200
        ev2 = [json.loads(line) for line in r2.text.strip().splitlines() if line.strip()]
        assert ev2[-1]["done"] is True
        assert ev2[-1]["ai_available"] is True

    # Verify turn 2 includes turn 1 history without duplicating turn 2
    assert len(seen_prompts) == 2
    assert "(New conversation)" in seen_prompts[0]
    assert "Client: Hello" in seen_prompts[1]
    assert "Reply #1 for: Hello" in seen_prompts[1]
    assert seen_prompts[1].count("I prefer minimalist dark blue designs") == 1
    get_settings.cache_clear()


@pytest.mark.anyio
async def test_gemini_upstream_503_error_details_are_preserved_safely(monkeypatch) -> None:
    async def no_sleep(_d: float) -> None:
        return None

    monkeypatch.setattr("app.services.ai_provider.asyncio.sleep", no_sleep)

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            503,
            headers={"Retry-After": "2", "x-goog-request-id": "req-abc-123"},
            json={
                "error": {
                    "code": 503,
                    "status": "UNAVAILABLE",
                    "message": "This model is currently experiencing high demand. Please try again later.",
                }
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        res = await GeminiProvider(_make_gemini_settings(gemini_model="gemini-3.8-flash"), http_client=client).chat(
            system_prompt="s", messages=[{"role": "user", "content": "hi"}]
        )
    assert res.available is False
    assert "503" in (res.error or "")
    assert "UNAVAILABLE" in (res.error or "")
    assert "high demand" in (res.error or "").lower()
    assert "fake-gemini-key-secret-value" not in (res.error or "")


@pytest.mark.anyio
async def test_gemini_stream_falls_back_to_generate_content_on_persistent_503(monkeypatch) -> None:
    async def no_sleep(_d: float) -> None:
        return None

    monkeypatch.setattr("app.services.ai_provider.asyncio.sleep", no_sleep)
    hits: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        hits.append(url)
        if ":streamGenerateContent" in url:
            return httpx.Response(503, json={"error": {"status": "UNAVAILABLE", "message": "Stream busy"}})
        if ":generateContent" in url:
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": "Recovered via generateContent"}]}}]},
            )
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = GeminiProvider(_make_gemini_settings(gemini_model="gemini-3.8-flash"), http_client=client)
        chunks = [c async for c in provider.stream_chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])]

    assert "".join(chunks) == "Recovered via generateContent"
    assert sum(":streamGenerateContent" in u for u in hits) == 3
    assert sum(":generateContent" in u for u in hits) == 1


@pytest.mark.anyio
async def test_gemini_optional_fallback_model_activates_only_when_configured(monkeypatch) -> None:
    async def no_sleep(_d: float) -> None:
        return None

    monkeypatch.setattr("app.services.ai_provider.asyncio.sleep", no_sleep)
    models_hit: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "gemini-3.8-flash" in url:
            models_hit.append("gemini-3.8-flash")
            return httpx.Response(503, json={"error": {"status": "UNAVAILABLE", "message": "High demand"}})
        if "gemini-2.5-flash" in url:
            models_hit.append("gemini-2.5-flash")
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": "Fallback model succeeded"}]}}]},
            )
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        # With explicit fallback model configured -> recovers cleanly
        provider_with_fb = GeminiProvider(
            _make_gemini_settings(gemini_model="gemini-3.8-flash", gemini_fallback_model="gemini-2.5-flash"),
            http_client=client,
        )
        res = await provider_with_fb.chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])
        assert res.available is True
        assert res.model == "gemini-2.5-flash"
        assert res.content == "Fallback model succeeded"

        # Without fallback model -> never silently changes primary model
        models_hit.clear()
        provider_no_fb = GeminiProvider(
            _make_gemini_settings(gemini_model="gemini-3.8-flash", gemini_fallback_model=""),
            http_client=client,
        )
        res_no_fb = await provider_no_fb.chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])
        assert res_no_fb.available is False
        assert "gemini-2.5-flash" not in models_hit


@pytest.mark.anyio
async def test_gemini_404_preserves_sanitized_upstream_detail_and_no_secret() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            404,
            json={
                "error": {
                    "code": 404,
                    "status": "NOT_FOUND",
                    "message": "models/nonexistent-model is not found for API version v1beta.",
                }
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        res = await GeminiProvider(_make_gemini_settings(gemini_model="nonexistent-model"), http_client=client).chat(
            system_prompt="s", messages=[{"role": "user", "content": "hi"}]
        )
    assert res.available is False
    assert "404" in (res.error or "")
    assert "NOT_FOUND" in (res.error or "")
    assert "nonexistent-model" in (res.error or "")
    assert "fake-gemini-key-secret-value" not in (res.error or "")


@pytest.mark.anyio
async def test_gemini_connect_error_retries_and_recovers(monkeypatch) -> None:
    async def no_sleep(_d: float) -> None:
        return None

    monkeypatch.setattr("app.services.ai_provider.asyncio.sleep", no_sleep)
    calls = {"n": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            raise httpx.ConnectError("All connection attempts failed")
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": "Connected on retry"}]}}]},
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        res = await GeminiProvider(_make_gemini_settings(), http_client=client).chat(
            system_prompt="s", messages=[{"role": "user", "content": "hi"}]
        )
    assert res.available is True
    assert res.content == "Connected on retry"
    assert calls["n"] == 2


def test_client_discovery_prioritizes_design_and_app_preferences_before_hobbies() -> None:
    from app.services.learning_engine import CLIENT_DISCOVERY_CATEGORIES

    assert CLIENT_DISCOVERY_CATEGORIES.index("favourite_colours_and_styles") < CLIENT_DISCOVERY_CATEGORIES.index("hobbies")
    assert CLIENT_DISCOVERY_CATEGORIES.index("design_preferences") < CLIENT_DISCOVERY_CATEGORIES.index("hobbies")
    assert CLIENT_DISCOVERY_CATEGORIES.index("preferred_websites_and_apps") < CLIENT_DISCOVERY_CATEGORIES.index("hobbies")
    assert CLIENT_DISCOVERY_CATEGORIES.index("project_priorities") < CLIENT_DISCOVERY_CATEGORIES.index("personal_interests")


@pytest.mark.anyio
async def test_gemini_stream_timeout_before_first_chunk_falls_back_to_generate_content() -> None:
    hits: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        hits.append(url)
        if ":streamGenerateContent" in url:
            raise httpx.ReadTimeout("Simulated slow first token")
        if ":generateContent" in url:
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": "Recovered after stream timeout"}]}}]},
            )
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = GeminiProvider(_make_gemini_settings(gemini_timeout=45.0), http_client=client)
        chunks = [c async for c in provider.stream_chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])]

    assert "".join(chunks) == "Recovered after stream timeout"
    assert sum(":streamGenerateContent" in u for u in hits) == 1
    assert sum(":generateContent" in u for u in hits) == 1


@pytest.mark.anyio
async def test_gemini_stream_timeout_after_first_chunk_never_retries() -> None:
    hits: list[str] = []

    class SlowAfterFirstChunk(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b'data: {"candidates":[{"content":{"parts":[{"text":"First chunk "}]}}]}\n\n'
            raise httpx.ReadTimeout("Mid-stream stall")

    def handler(request: httpx.Request) -> httpx.Response:
        hits.append(str(request.url))
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            stream=SlowAfterFirstChunk(),
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = GeminiProvider(_make_gemini_settings(gemini_timeout=45.0), http_client=client)
        received: list[str] = []
        with pytest.raises(RuntimeError, match="timed out during read"):
            async for piece in provider.stream_chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}]):
                received.append(piece)

    assert received == ["First chunk "]
    assert len(hits) == 1  # NEVER retried or fell back after emitting first chunk


@pytest.mark.anyio
async def test_gemini_stream_timeout_skips_stalled_primary_when_fallback_model_configured() -> None:
    """Reproduces the exact ~23s remaining-budget path: stalled primary stream skips directly to fallback model."""
    hits: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        hits.append(url)
        if "gemini-3.8-flash" in url:
            raise httpx.ReadTimeout("Primary model stalled")
        if "gemini-2.5-flash" in url and ":generateContent" in url:
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": "Saved by fallback model"}]}}]},
            )
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = GeminiProvider(
            _make_gemini_settings(
                gemini_model="gemini-3.8-flash",
                gemini_fallback_model="gemini-2.5-flash",
                gemini_timeout=45.0,
            ),
            http_client=client,
        )
        chunks = [c async for c in provider.stream_chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])]

    assert "".join(chunks) == "Saved by fallback model"
    # Primary stream timed out once, then went straight to fallback model (did NOT re-stall primary generateContent)
    assert sum("gemini-3.8-flash" in u for u in hits) == 1
    assert sum("gemini-2.5-flash:generateContent" in u for u in hits) == 1


def test_effective_ai_provider_defaults_to_gemini_when_key_set() -> None:
    s_with_key = Settings(_env_file=None, ai_provider="", gemini_api_key="test-key")
    assert s_with_key.effective_ai_provider == "gemini"

    s_without_key = Settings(_env_file=None, ai_provider="", gemini_api_key="")
    assert s_without_key.effective_ai_provider == "ollama"

    s_explicit_ollama = Settings(_env_file=None, ai_provider="ollama", gemini_api_key="test-key")
    assert s_explicit_ollama.effective_ai_provider == "ollama"


@pytest.mark.anyio
async def test_gemini_non_default_model_auto_fallbacks_to_default_on_503() -> None:
    hits: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        hits.append(url)
        if "gemini-3.8-flash" in url:
            return httpx.Response(
                503,
                json={"error": {"status": "UNAVAILABLE", "message": "High demand"}},
            )
        if "gemini-3.5-flash-lite" in url and ":generateContent" in url:
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": "Recovered on flash-lite"}]}}]},
            )
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = GeminiProvider(
            _make_gemini_settings(
                gemini_model="gemini-3.8-flash",
                gemini_fallback_model="",
                gemini_timeout=45.0,
            ),
            http_client=client,
        )
        assert provider.fallback_model == DEFAULT_GEMINI_MODEL
        chunks = [c async for c in provider.stream_chat(system_prompt="s", messages=[{"role": "user", "content": "hi"}])]

    assert "".join(chunks) == "Recovered on flash-lite"
    assert not any("gemini-3.8-flash:generateContent" in u for u in hits)
    assert sum("gemini-3.5-flash-lite:generateContent" in u for u in hits) == 1
