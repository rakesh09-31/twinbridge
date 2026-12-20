from collections.abc import AsyncIterator
from dataclasses import dataclass
import json
import re
from typing import Any

import httpx

from app.core.config import Settings

DEFAULT_OLLAMA_MODEL = "qwen3:4b"
_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)


@dataclass
class OllamaResult:
    available: bool
    model: str
    content: str = ""
    error: str | None = None
    timed_out: bool = False


def sanitize_untrusted_text(text: str, max_len: int = 2000) -> str:
    """Escape delimiter-like tokens and bound length so untrusted messages stay data-only."""
    cleaned = (text or "").replace("```", "'''").strip()
    if len(cleaned) > max_len:
        cleaned = cleaned[:max_len] + "..."
    return cleaned


def strip_thinking_blocks(text: str) -> str:
    """Remove Qwen3 <think>...</think> reasoning blocks if present."""
    cleaned = _THINK_BLOCK_RE.sub("", text or "").strip()
    if "</think>" in cleaned.lower():
        idx = cleaned.lower().rfind("</think>")
        cleaned = cleaned[idx + len("</think>") :].strip()
    return cleaned


def is_model_installed(installed_models: list[str], target_model: str) -> bool:
    """Check whether the exact configured model is installed in Ollama (never substitute)."""
    normalized_target = target_model.strip().lower()
    if not normalized_target:
        return False
    for raw in installed_models:
        candidate = raw.strip().lower()
        if candidate == normalized_target:
            return True
        if ":" not in normalized_target and candidate == f"{normalized_target}:latest":
            return True
    return False


class OllamaProvider:
    """Async Ollama chat provider with timeouts, safe retry, and honest unavailable handling."""

    provider_name: str = "ollama"

    def __init__(self, settings: Settings, http_client: httpx.AsyncClient | None = None) -> None:
        self.base_url = settings.ollama_base_url.rstrip("/")
        self.model = settings.ollama_model.strip() or DEFAULT_OLLAMA_MODEL
        self.timeout_seconds = float(getattr(settings, "ollama_timeout", 60.0) or 60.0)
        self.temperature = float(getattr(settings, "ai_temperature", 0.3))
        self.http_client = http_client

    async def check_health(self) -> tuple[bool, list[str], str | None]:
        """Check whether Ollama is reachable and return installed model names."""
        try:
            if self.http_client is not None:
                resp = await self.http_client.get(f"{self.base_url}/api/tags", timeout=3.0)
            else:
                async with httpx.AsyncClient(timeout=3.0) as client:
                    resp = await client.get(f"{self.base_url}/api/tags")
            if resp.status_code != 200:
                return False, [], f"Ollama returned HTTP {resp.status_code}."
            data = resp.json() if resp.content else {}
            models = [
                str(m.get("name"))
                for m in (data.get("models") or [])
                if isinstance(m, dict) and m.get("name")
            ]
            return True, models, None
        except httpx.TimeoutException:
            return False, [], "Ollama health check timed out."
        except (httpx.HTTPError, ValueError):
            return False, [], "Ollama service is unreachable."

    async def chat(
        self,
        *,
        system_prompt: str,
        messages: list[dict[str, str]],
        timeout_seconds: float | None = None,
        temperature: float | None = None,
        num_predict: int | None = None,
        response_format: str | dict[str, Any] | None = None,
        think: bool = False,
    ) -> OllamaResult:
        """Send a chat completion request to Ollama using the configured model only."""
        effective_timeout = float(timeout_seconds if timeout_seconds is not None else self.timeout_seconds)
        effective_temp = float(temperature if temperature is not None else self.temperature)

        options: dict[str, Any] = {"temperature": effective_temp}
        if num_predict is not None and num_predict > 0:
            options["num_predict"] = int(num_predict)

        payload: dict[str, Any] = {
            "model": self.model,
            "stream": False,
            "think": think,
            "keep_alive": "10m",
            "options": options,
            "messages": [{"role": "system", "content": system_prompt}, *messages[-12:]],
        }
        if response_format is not None:
            payload["format"] = response_format

        last_err: str | None = None
        timed_out = False
        for _attempt in range(2):
            try:
                if self.http_client is not None:
                    resp = await self.http_client.post(
                        f"{self.base_url}/api/chat",
                        json=payload,
                        timeout=effective_timeout,
                    )
                else:
                    async with httpx.AsyncClient(timeout=effective_timeout) as client:
                        resp = await client.post(f"{self.base_url}/api/chat", json=payload)

                if resp.status_code != 200:
                    last_err = f"Ollama returned HTTP {resp.status_code}."
                    timed_out = False
                    continue

                data = resp.json() if resp.content else {}
                msg = data.get("message") or {}
                raw_content = str(msg.get("content") or "").strip()
                content = strip_thinking_blocks(raw_content)
                if not content:
                    last_err = "Ollama returned an empty response."
                    timed_out = False
                    continue
                return OllamaResult(available=True, model=self.model, content=content)
            except httpx.TimeoutException:
                timed_out = True
                last_err = f"AI model request timed out after {int(effective_timeout)}s."
                break
            except (httpx.HTTPError, ValueError):
                timed_out = False
                last_err = "Ollama service is currently unavailable."

        return OllamaResult(
            available=False,
            model=self.model,
            content="",
            error=last_err or "Ollama service is currently unavailable.",
            timed_out=timed_out,
        )

    async def stream_chat(
        self,
        *,
        system_prompt: str,
        messages: list[dict[str, str]],
        timeout_seconds: float | None = None,
        temperature: float | None = None,
        num_predict: int | None = None,
        response_format: str | dict[str, Any] | None = None,
        think: bool = False,
    ) -> AsyncIterator[str]:
        """Stream token chunks from Ollama's /api/chat endpoint using the configured model only."""
        effective_timeout = float(timeout_seconds if timeout_seconds is not None else self.timeout_seconds)
        effective_temp = float(temperature if temperature is not None else self.temperature)

        options: dict[str, Any] = {"temperature": effective_temp}
        if num_predict is not None and num_predict > 0:
            options["num_predict"] = int(num_predict)

        payload: dict[str, Any] = {
            "model": self.model,
            "stream": True,
            "think": think,
            "keep_alive": "10m",
            "options": options,
            "messages": [{"role": "system", "content": system_prompt}, *messages[-12:]],
        }
        if response_format is not None:
            payload["format"] = response_format

        async def _iter_response(resp: httpx.Response) -> AsyncIterator[str]:
            if resp.status_code != 200:
                raise RuntimeError(f"Ollama returned HTTP {resp.status_code}.")
            async for line in resp.aiter_lines():
                raw = (line or "").strip()
                if not raw:
                    continue
                try:
                    chunk = json.loads(raw)
                except ValueError:
                    continue
                msg = chunk.get("message") or {}
                content = str(msg.get("content") or "")
                if content:
                    yield content
                if chunk.get("done"):
                    break

        if self.http_client is not None:
            async with self.http_client.stream(
                "POST",
                f"{self.base_url}/api/chat",
                json=payload,
                timeout=effective_timeout,
            ) as resp:
                async for piece in _iter_response(resp):
                    yield piece
        else:
            async with httpx.AsyncClient(timeout=effective_timeout) as client:
                async with client.stream(
                    "POST",
                    f"{self.base_url}/api/chat",
                    json=payload,
                ) as resp:
                    async for piece in _iter_response(resp):
                        yield piece

    async def embed(
        self,
        texts: list[str],
        *,
        model: str = "nomic-embed-text",
        timeout_seconds: float = 4.0,
    ) -> list[list[float]] | None:
        """Compute optional local embeddings via Ollama without downloading or substituting models."""
        cleaned = [t.strip() for t in texts if isinstance(t, str) and t.strip()]
        if not cleaned:
            return None
        try:
            async def _post(client: httpx.AsyncClient) -> list[list[float]] | None:
                resp = await client.post(
                    f"{self.base_url}/api/embed",
                    json={"model": model, "input": cleaned},
                    timeout=timeout_seconds,
                )
                if resp.status_code == 200:
                    data = resp.json() if resp.content else {}
                    embs = data.get("embeddings")
                    if isinstance(embs, list) and len(embs) == len(cleaned):
                        return embs
                return None

            if self.http_client is not None:
                return await _post(self.http_client)
            async with httpx.AsyncClient(timeout=timeout_seconds) as client:
                return await _post(client)
        except (httpx.HTTPError, ValueError, RuntimeError):
            return None
