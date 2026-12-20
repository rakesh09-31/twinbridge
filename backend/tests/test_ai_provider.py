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
        provider = GeminiProvider(_make_gemini_settings(), http_client=client)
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
    assert res.model == DEFAULT_GEMINI_MODEL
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
