"""Unified AI provider abstraction supporting local Ollama and Google Gemini REST API."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
import json
import logging
import os
import random
import time
from typing import Any, Protocol

import httpx

from app.core.config import Settings
from app.services.ollama import OllamaProvider, OllamaResult, is_model_installed

logger = logging.getLogger(__name__)

DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
_RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}
_MAX_GEMINI_RETRIES = 2
_MAX_BACKOFF_SECONDS = 4.0

_JSON_TYPE_MAP = {
    "object": "OBJECT",
    "string": "STRING",
    "number": "NUMBER",
    "integer": "INTEGER",
    "boolean": "BOOLEAN",
    "array": "ARRAY",
}

_GEMINI_ALLOWED_SCHEMA_KEYS = {
    "type",
    "format",
    "description",
    "nullable",
    "enum",
    "properties",
    "required",
    "items",
    "minItems",
    "maxItems",
}

_BLOCK_FINISH_REASONS = {"SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"}


class AIProvider(Protocol):
    """Common interface implemented by both OllamaProvider and GeminiProvider."""

    provider_name: str
    model: str
    http_client: httpx.AsyncClient | None

    async def check_health(self) -> tuple[bool, list[str], str | None]:
        ...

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
        ...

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
        ...


def _convert_schema_node(
    node: Any,
    defs: dict[str, Any],
    *,
    seen_refs: frozenset[str] = frozenset(),
) -> dict[str, Any] | None:
    """Convert a JSON Schema (e.g. Pydantic v2) node into Gemini OpenAPI 3.0 schema subset."""
    if not isinstance(node, dict):
        return None

    ref = node.get("$ref")
    if isinstance(ref, str) and ref.startswith("#/$defs/"):
        def_name = ref.split("#/$defs/", 1)[1]
        if def_name in seen_refs or def_name not in defs:
            return None
        resolved = _convert_schema_node(defs[def_name], defs, seen_refs=seen_refs | {def_name})
        if resolved is None:
            return None
        if node.get("description") and "description" not in resolved:
            resolved["description"] = str(node["description"])
        return resolved

    any_of = node.get("anyOf")
    if isinstance(any_of, list) and any_of:
        nullable = False
        non_null_nodes: list[dict[str, Any]] = []
        for variant in any_of:
            if isinstance(variant, dict) and variant.get("type") == "null":
                nullable = True
            elif isinstance(variant, dict):
                converted = _convert_schema_node(variant, defs, seen_refs=seen_refs)
                if converted is not None:
                    non_null_nodes.append(converted)
        if non_null_nodes:
            primary = dict(non_null_nodes[0])
            if nullable:
                primary["nullable"] = True
            if node.get("description") and "description" not in primary:
                primary["description"] = str(node["description"])
            return primary
        return None

    out: dict[str, Any] = {}
    raw_type = node.get("type")
    if isinstance(raw_type, list):
        non_null_types = [t for t in raw_type if isinstance(t, str) and t != "null"]
        if "null" in raw_type:
            out["nullable"] = True
        if non_null_types:
            raw_type = non_null_types[0]
        else:
            raw_type = None

    if isinstance(raw_type, str):
        mapped = _JSON_TYPE_MAP.get(raw_type.lower())
        if mapped:
            out["type"] = mapped

    if "description" in node and isinstance(node["description"], str):
        out["description"] = node["description"]

    if "nullable" in node and isinstance(node["nullable"], bool):
        out["nullable"] = node["nullable"]

    if "enum" in node and isinstance(node["enum"], list):
        enum_vals = [str(v) for v in node["enum"] if v is not None]
        if enum_vals:
            out["enum"] = enum_vals
            out.setdefault("type", "STRING")

    if "properties" in node and isinstance(node["properties"], dict):
        props: dict[str, Any] = {}
        for key, val in node["properties"].items():
            converted_prop = _convert_schema_node(val, defs, seen_refs=seen_refs)
            if converted_prop is not None:
                props[str(key)] = converted_prop
        if props:
            out["properties"] = props
            out.setdefault("type", "OBJECT")

    if "required" in node and isinstance(node["required"], list):
        if "properties" in out:
            req = [str(r) for r in node["required"] if str(r) in out["properties"]]
            if req:
                out["required"] = req

    if "items" in node:
        converted_items = _convert_schema_node(node["items"], defs, seen_refs=seen_refs)
        if converted_items is not None:
            out["items"] = converted_items
            out.setdefault("type", "ARRAY")

    if "minItems" in node and isinstance(node["minItems"], int):
        out["minItems"] = node["minItems"]
    if "maxItems" in node and isinstance(node["maxItems"], int):
        out["maxItems"] = node["maxItems"]

    filtered = {k: v for k, v in out.items() if k in _GEMINI_ALLOWED_SCHEMA_KEYS}
    return filtered or None


def convert_json_schema_to_gemini(schema: dict[str, Any]) -> dict[str, Any] | None:
    """Convert a JSON Schema dict into a Gemini-compatible responseSchema dict."""
    if not isinstance(schema, dict) or not schema:
        return None
    defs = schema.get("$defs") if isinstance(schema.get("$defs"), dict) else {}
    return _convert_schema_node(schema, defs)


def _build_gemini_contents(messages: list[dict[str, str]]) -> list[dict[str, Any]]:
    """Map OpenAI/Ollama-style chat messages to Gemini contents array."""
    contents: list[dict[str, Any]] = []
    for msg in messages[-12:]:
        if not isinstance(msg, dict):
            continue
        raw_role = str(msg.get("role") or "user").strip().lower()
        text = str(msg.get("content") or "").strip()
        if not text:
            continue
        if raw_role == "system":
            # Inline stray mid-conversation system note as user context
            role = "user"
        elif raw_role in ("assistant", "model"):
            role = "model"
        else:
            role = "user"

        if contents and contents[-1]["role"] == role:
            contents[-1]["parts"].append({"text": text})
        else:
            contents.append({"role": role, "parts": [{"text": text}]})

    if not contents:
        contents.append({"role": "user", "parts": [{"text": "Hello"}]})
    return contents


def _extract_gemini_text_and_block(data: dict[str, Any]) -> tuple[str, str | None]:
    """Extract non-thought generated text and detect safety/prompt blocks."""
    prompt_feedback = data.get("promptFeedback")
    if isinstance(prompt_feedback, dict):
        block_reason = prompt_feedback.get("blockReason")
        if block_reason:
            return "", f"Gemini blocked the prompt ({block_reason})."

    candidates = data.get("candidates")
    if not isinstance(candidates, list) or not candidates:
        return "", None

    first = candidates[0] if isinstance(candidates[0], dict) else {}
    finish_reason = str(first.get("finishReason") or "").upper()
    content_obj = first.get("content") if isinstance(first.get("content"), dict) else {}
    parts = content_obj.get("parts") if isinstance(content_obj.get("parts"), list) else []

    text_chunks: list[str] = []
    for part in parts:
        if not isinstance(part, dict):
            continue
        if part.get("thought") is True:
            continue
        part_text = part.get("text")
        if isinstance(part_text, str) and part_text:
            text_chunks.append(part_text)

    combined = "".join(text_chunks)
    if not combined.strip() and finish_reason in _BLOCK_FINISH_REASONS:
        return "", f"Gemini blocked the response ({finish_reason})."
    return combined, None


def _parse_retry_after(header_value: str | None) -> float | None:
    """Parse numeric Retry-After seconds header, clamped safely for interactive requests."""
    if not header_value:
        return None
    raw = header_value.strip()
    if not raw:
        return None
    try:
        seconds = float(raw)
    except ValueError:
        return None
    if seconds <= 0:
        return None
    return min(seconds, _MAX_BACKOFF_SECONDS)


def _compute_backoff_delay(attempt: int, retry_after: float | None = None) -> float:
    """Compute bounded exponential backoff with jitter (or clamped Retry-After)."""
    if retry_after is not None:
        return min(max(0.1, retry_after), _MAX_BACKOFF_SECONDS)
    base = 0.5 * (2 ** max(0, attempt))
    jitter = random.uniform(0.0, 0.25)
    return min(base + jitter, _MAX_BACKOFF_SECONDS)


def _extract_safe_upstream_error_info(
    status_code: int,
    body_text: str = "",
    headers: Any | None = None,
) -> dict[str, str]:
    """Extract safe upstream Gemini error metadata without logging secrets or prompt text."""
    info: dict[str, str] = {"http_status": str(status_code)}
    if headers is not None:
        for hname in ("retry-after", "x-goog-request-id", "request-id", "x-request-id"):
            val = headers.get(hname)
            if val:
                info[hname] = str(val).strip()[:120]
    if body_text:
        try:
            parsed = json.loads(body_text)
            err = parsed.get("error") if isinstance(parsed, dict) else None
            if isinstance(err, dict):
                if err.get("status"):
                    info["error_status"] = str(err["status"]).strip()[:64]
                if err.get("code") is not None:
                    info["error_code"] = str(err["code"]).strip()[:32]
                if err.get("message"):
                    info["error_message"] = str(err["message"]).strip()[:220]
        except (ValueError, AttributeError):
            pass
    return info


def _timeout_phase_label(exc: httpx.TimeoutException) -> str:
    """Return the exact httpx timeout phase ('connect', 'read', 'write', 'pool', or 'timeout')."""
    if isinstance(exc, httpx.ConnectTimeout):
        return "connect"
    if isinstance(exc, httpx.ReadTimeout):
        return "read"
    if isinstance(exc, httpx.WriteTimeout):
        return "write"
    if isinstance(exc, httpx.PoolTimeout):
        return "pool"
    return "timeout"


def _make_httpx_timeout(total_seconds: float) -> httpx.Timeout:
    """Build explicit connect/read/write/pool timeouts so TCP stalls fail fast."""
    read_s = max(1.0, float(total_seconds))
    short_s = min(10.0, read_s)
    return httpx.Timeout(connect=short_s, read=read_s, write=short_s, pool=short_s)


def _sanitize_http_error(status_code: int, body_text: str = "") -> str:
    """Return a clear, secret-free error message for Gemini HTTP failures."""
    if status_code in (401, 403):
        return f"Gemini API authentication failed (HTTP {status_code}). Check GEMINI_API_KEY."
    meta = _extract_safe_upstream_error_info(status_code, body_text)
    upstream_detail = ""
    if meta.get("error_status") or meta.get("error_message"):
        parts = [p for p in (meta.get("error_status"), meta.get("error_message")) if p]
        upstream_detail = f" {' - '.join(parts)[:180]}"
    if status_code == 404:
        return (
            f"Configured Gemini model is unavailable or not found (HTTP 404).{upstream_detail} "
            f"Verify GEMINI_MODEL (recommended default: '{DEFAULT_GEMINI_MODEL}')."
        )
    if status_code == 429:
        return f"Gemini API rate limit or quota exceeded (HTTP 429).{upstream_detail or ' Please retry shortly.'}"
    if status_code == 400:
        return f"Gemini API rejected the request (HTTP 400).{upstream_detail}"
    if 500 <= status_code < 600:
        return f"Gemini API is temporarily unavailable (HTTP {status_code}).{upstream_detail}"
    return f"Gemini API returned HTTP {status_code}."


class GeminiProvider:
    """Async Google Gemini Developer API provider using httpx REST calls."""

    provider_name: str = "gemini"

    def __init__(self, settings: Settings, http_client: httpx.AsyncClient | None = None) -> None:
        self.api_key = settings.gemini_api_key.strip()
        raw_model = settings.gemini_model.strip() or DEFAULT_GEMINI_MODEL
        self.model = raw_model.split("models/", 1)[-1].strip() if raw_model.startswith("models/") else raw_model
        raw_fallback = str(getattr(settings, "gemini_fallback_model", "") or "").strip()
        if raw_fallback.startswith("models/"):
            raw_fallback = raw_fallback.split("models/", 1)[-1].strip()
        self._explicit_fallback = bool(raw_fallback and raw_fallback != self.model)
        if not raw_fallback and self.model.lower() != DEFAULT_GEMINI_MODEL.lower():
            raw_fallback = DEFAULT_GEMINI_MODEL
        self.fallback_model = raw_fallback if (raw_fallback and raw_fallback != self.model) else ""
        self.timeout_seconds = float(getattr(settings, "gemini_timeout", 90.0) or 90.0)
        self.temperature = float(getattr(settings, "ai_temperature", 0.4))
        self.base_url = GEMINI_API_BASE_URL
        self.http_client = http_client

    def _headers(self) -> dict[str, str]:
        return {
            "Content-Type": "application/json",
            "x-goog-api-key": self.api_key,
        }

    def _build_payload(
        self,
        *,
        system_prompt: str,
        messages: list[dict[str, str]],
        temperature: float,
        num_predict: int | None,
        response_format: str | dict[str, Any] | None,
        think: bool,
    ) -> dict[str, Any]:
        generation_config: dict[str, Any] = {"temperature": temperature}
        if num_predict is not None and num_predict > 0:
            generation_config["maxOutputTokens"] = int(num_predict)

        if response_format == "json":
            generation_config["responseMimeType"] = "application/json"
        elif isinstance(response_format, dict):
            generation_config["responseMimeType"] = "application/json"
            gemini_schema = convert_json_schema_to_gemini(response_format)
            if gemini_schema:
                generation_config["responseSchema"] = gemini_schema

        # On Gemini 2.5 models, disable hidden thinking budget when think=False
        # for faster, cleaner structured JSON output and lower latency.
        if not think and "gemini-2.5" in self.model.lower():
            generation_config["thinkingConfig"] = {"thinkingBudget": 0}

        payload: dict[str, Any] = {
            "contents": _build_gemini_contents(messages),
            "generationConfig": generation_config,
        }
        if system_prompt and system_prompt.strip():
            payload["systemInstruction"] = {"parts": [{"text": system_prompt.strip()}]}
        return payload

    async def check_health(self) -> tuple[bool, list[str], str | None]:
        """Verify Gemini API key and exact configured model availability without consuming tokens."""
        if not self.api_key:
            return False, [], "GEMINI_API_KEY is not configured."
        if not self.model:
            return False, [], "GEMINI_MODEL is not configured."

        url = f"{self.base_url}/models/{self.model}"
        try:
            if self.http_client is not None:
                resp = await self.http_client.get(url, headers=self._headers(), timeout=5.0)
            else:
                async with httpx.AsyncClient(timeout=5.0) as client:
                    resp = await client.get(url, headers=self._headers())

            if resp.status_code != 200:
                return False, [], _sanitize_http_error(resp.status_code, resp.text)

            data = resp.json() if resp.content else {}
            raw_name = str(data.get("name") or f"models/{self.model}")
            short_name = raw_name.split("models/", 1)[-1].strip() or self.model
            return True, [short_name], None
        except httpx.TimeoutException:
            return False, [], "Gemini health check timed out."
        except (httpx.HTTPError, ValueError):
            return False, [], "Gemini API is currently unreachable."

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
        _skip_primary: bool = False,
    ) -> OllamaResult:
        """Send a non-streaming generateContent request to Gemini and return a normalized OllamaResult."""
        if not self.api_key:
            return OllamaResult(
                available=False,
                model=self.model,
                content="",
                error="GEMINI_API_KEY is not configured.",
            )

        effective_timeout = float(timeout_seconds if timeout_seconds is not None else self.timeout_seconds)
        if timeout_seconds is None and (os.getenv("VERCEL") or os.getenv("VERCEL_ENV")):
            effective_timeout = min(effective_timeout, 45.0)
        effective_temp = float(temperature if temperature is not None else self.temperature)
        started = time.monotonic()
        total_budget = max(effective_timeout, 1.0)
        if _skip_primary and self.fallback_model:
            candidate_models = [self.fallback_model]
        elif self._explicit_fallback and self.fallback_model:
            candidate_models = [self.model, self.fallback_model]
        else:
            candidate_models = [self.model]
        last_err: str | None = None
        timed_out = False

        async def _run_model(client: httpx.AsyncClient, target_model: str) -> tuple[OllamaResult, int | None]:
            nonlocal last_err, timed_out
            payload = self._build_payload(
                system_prompt=system_prompt,
                messages=messages,
                temperature=effective_temp,
                num_predict=num_predict,
                response_format=response_format,
                think=think,
            )
            url = f"{self.base_url}/models/{target_model}:generateContent"
            last_status: int | None = None
            for attempt in range(_MAX_GEMINI_RETRIES + 1):
                elapsed = time.monotonic() - started
                remaining = total_budget - elapsed
                if remaining <= 1.0:
                    timed_out = True
                    last_err = f"AI model request timed out after {int(effective_timeout)}s."
                    logger.warning(
                        "Gemini generateContent deadline exhausted (model=%s, elapsed_ms=%d, attempt=%d).",
                        target_model,
                        int(elapsed * 1000),
                        attempt + 1,
                    )
                    break
                attempt_timeout = _make_httpx_timeout(min(effective_timeout, remaining))
                try:
                    resp = await client.post(
                        url,
                        headers=self._headers(),
                        json=payload,
                        timeout=attempt_timeout,
                    )
                    last_status = resp.status_code

                    if resp.status_code != 200:
                        last_err = _sanitize_http_error(resp.status_code, resp.text)
                        timed_out = False
                        meta = _extract_safe_upstream_error_info(resp.status_code, resp.text, resp.headers)
                        if resp.status_code in _RETRYABLE_STATUS_CODES and attempt < _MAX_GEMINI_RETRIES:
                            retry_after = _parse_retry_after(resp.headers.get("retry-after"))
                            delay = _compute_backoff_delay(attempt, retry_after)
                            if (time.monotonic() - started) + delay >= total_budget - 1.0:
                                break
                            logger.warning(
                                "Gemini generateContent transient error (model=%s, attempt=%d/%d, elapsed_ms=%d, meta=%s); retrying in %.2fs.",
                                target_model,
                                attempt + 1,
                                _MAX_GEMINI_RETRIES + 1,
                                int((time.monotonic() - started) * 1000),
                                meta,
                                delay,
                            )
                            await asyncio.sleep(delay)
                            continue
                        logger.warning(
                            "Gemini generateContent failed (model=%s, attempt=%d/%d, elapsed_ms=%d, meta=%s).",
                            target_model,
                            attempt + 1,
                            _MAX_GEMINI_RETRIES + 1,
                            int((time.monotonic() - started) * 1000),
                            meta,
                        )
                        break

                    data = resp.json() if resp.content else {}
                    content, block_err = _extract_gemini_text_and_block(data)
                    if block_err:
                        return OllamaResult(available=False, model=target_model, content="", error=block_err), last_status
                    content = content.strip()
                    if not content:
                        last_err = "Gemini returned an empty response."
                        timed_out = False
                        if attempt < _MAX_GEMINI_RETRIES:
                            delay = _compute_backoff_delay(attempt)
                            if (time.monotonic() - started) + delay < total_budget - 1.0:
                                await asyncio.sleep(delay)
                                continue
                        break
                    logger.info(
                        "Gemini generateContent ok (model=%s, attempt=%d, duration_ms=%d, prompt_chars=%d).",
                        target_model,
                        attempt + 1,
                        int((time.monotonic() - started) * 1000),
                        len(system_prompt or "") + sum(len(str(m.get("content") or "")) for m in messages),
                    )
                    return OllamaResult(available=True, model=target_model, content=content), 200
                except httpx.TimeoutException:
                    timed_out = True
                    last_err = f"AI model request timed out after {int(effective_timeout)}s."
                    logger.warning(
                        "Gemini generateContent timed out (model=%s, attempt=%d, elapsed_ms=%d).",
                        target_model,
                        attempt + 1,
                        int((time.monotonic() - started) * 1000),
                    )
                    break
                except (httpx.HTTPError, ValueError) as exc:
                    timed_out = False
                    last_err = "Gemini API service is currently unavailable."
                    if attempt < _MAX_GEMINI_RETRIES:
                        delay = _compute_backoff_delay(attempt)
                        if (time.monotonic() - started) + delay >= total_budget - 1.0:
                            break
                        logger.warning(
                            "Gemini generateContent %s (model=%s, attempt=%d/%d, elapsed_ms=%d); retrying in %.2fs.",
                            type(exc).__name__,
                            target_model,
                            attempt + 1,
                            _MAX_GEMINI_RETRIES + 1,
                            int((time.monotonic() - started) * 1000),
                            delay,
                        )
                        await asyncio.sleep(delay)
                        continue
                    break

            return (
                OllamaResult(
                    available=False,
                    model=target_model,
                    content="",
                    error=last_err or "Gemini API service is currently unavailable.",
                    timed_out=timed_out,
                ),
                last_status,
            )

        async def _run_all(client: httpx.AsyncClient) -> OllamaResult:
            last_res = OllamaResult(available=False, model=self.model, content="", error="Gemini API unavailable.")
            for idx, target_model in enumerate(candidate_models):
                res, status_code = await _run_model(client, target_model)
                last_res = res
                if res.available:
                    return res
                # Only fall back on explicit unavailable/retryable errors (never 400/401/403).
                # Auto-populated default fallback only triggers on transient overload/timeouts (not permanent 404).
                fallback_statuses = (_RETRYABLE_STATUS_CODES | {404}) if self._explicit_fallback else _RETRYABLE_STATUS_CODES
                if idx == 0 and len(candidate_models) > 1 and (
                    status_code in fallback_statuses or status_code is None
                ):
                    logger.warning(
                        "Gemini primary model '%s' unavailable (status=%s); trying configured fallback '%s'.",
                        self.model,
                        status_code,
                        candidate_models[1],
                    )
                    continue
                break
            return last_res

        if self.http_client is not None:
            return await _run_all(self.http_client)
        async with httpx.AsyncClient(timeout=effective_timeout) as client:
            return await _run_all(client)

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
        """Stream incremental text chunks from Gemini's streamGenerateContent SSE endpoint."""
        if not self.api_key:
            raise RuntimeError("GEMINI_API_KEY is not configured.")

        effective_timeout = float(timeout_seconds if timeout_seconds is not None else self.timeout_seconds)
        if timeout_seconds is None and (os.getenv("VERCEL") or os.getenv("VERCEL_ENV")):
            effective_timeout = min(effective_timeout, 45.0)
        effective_temp = float(temperature if temperature is not None else self.temperature)
        payload = self._build_payload(
            system_prompt=system_prompt,
            messages=messages,
            temperature=effective_temp,
            num_predict=num_predict,
            response_format=response_format,
            think=think,
        )
        url = f"{self.base_url}/models/{self.model}:streamGenerateContent?alt=sse"

        async def _iter_sse(resp: httpx.Response) -> AsyncIterator[str]:
            data_buffer: list[str] = []
            async for line in resp.aiter_lines():
                raw = line.rstrip("\r")
                if not raw:
                    if not data_buffer:
                        continue
                    event_data = "\n".join(data_buffer).strip()
                    data_buffer.clear()
                    if not event_data or event_data == "[DONE]":
                        continue
                    try:
                        chunk = json.loads(event_data)
                    except ValueError:
                        continue
                    if isinstance(chunk, dict) and chunk.get("error"):
                        err_msg = str((chunk["error"] or {}).get("message") or "Gemini streaming error.")
                        raise RuntimeError(err_msg[:200])
                    text_piece, block_err = _extract_gemini_text_and_block(chunk)
                    if block_err:
                        raise RuntimeError(block_err)
                    if text_piece:
                        yield text_piece
                    continue

                if raw.startswith("data:"):
                    data_buffer.append(raw[5:].lstrip())

            if data_buffer:
                event_data = "\n".join(data_buffer).strip()
                if event_data and event_data != "[DONE]":
                    try:
                        chunk = json.loads(event_data)
                    except ValueError:
                        chunk = None
                    if isinstance(chunk, dict):
                        if chunk.get("error"):
                            err_msg = str((chunk["error"] or {}).get("message") or "Gemini streaming error.")
                            raise RuntimeError(err_msg[:200])
                        text_piece, block_err = _extract_gemini_text_and_block(chunk)
                        if block_err:
                            raise RuntimeError(block_err)
                        if text_piece:
                            yield text_piece

        started = time.monotonic()
        total_budget = max(effective_timeout, 1.0)
        prompt_chars = len(system_prompt or "") + sum(len(str(m.get("content") or "")) for m in messages)
        last_stream_err: str | None = None

        async def _stream_with_client(client: httpx.AsyncClient) -> AsyncIterator[str]:
            nonlocal last_stream_err
            last_status: int | None = None
            timed_out_before_chunk = False
            # Reserve budget so a single slow primary stream attempt cannot consume the entire 45s deadline
            # and starve non-streaming generateContent / GEMINI_FALLBACK_MODEL recovery.
            primary_stream_cap = min(total_budget, 20.0) if total_budget >= 25.0 else total_budget

            for attempt in range(_MAX_GEMINI_RETRIES + 1):
                elapsed = time.monotonic() - started
                remaining = total_budget - elapsed
                if remaining <= 1.0:
                    raise RuntimeError(f"AI model streaming request timed out after {int(effective_timeout)}s.")
                attempt_timeout = _make_httpx_timeout(min(remaining, primary_stream_cap))
                yielded_any = False
                retry_delay: float | None = None
                attempt_started = time.monotonic()
                connect_ms: int | None = None
                ttft_ms: int | None = None
                req_id = ""
                try:
                    async with client.stream(
                        "POST",
                        url,
                        headers=self._headers(),
                        json=payload,
                        timeout=attempt_timeout,
                    ) as resp:
                        connect_ms = int((time.monotonic() - attempt_started) * 1000)
                        req_id = str(
                            resp.headers.get("x-goog-request-id")
                            or resp.headers.get("request-id")
                            or ""
                        )[:80]
                        last_status = resp.status_code
                        if resp.status_code != 200:
                            raw_bytes = await resp.aread()
                            body = raw_bytes.decode("utf-8", errors="ignore")
                            meta = _extract_safe_upstream_error_info(resp.status_code, body, resp.headers)
                            last_stream_err = _sanitize_http_error(resp.status_code, body)
                            if resp.status_code in _RETRYABLE_STATUS_CODES and attempt < _MAX_GEMINI_RETRIES:
                                retry_after = _parse_retry_after(resp.headers.get("retry-after"))
                                retry_delay = _compute_backoff_delay(attempt, retry_after)
                                logger.warning(
                                    "Gemini stream transient error (model=%s, attempt=%d/%d, connect_ms=%d, elapsed_ms=%d, req_id=%s, meta=%s); retrying in %.2fs.",
                                    self.model,
                                    attempt + 1,
                                    _MAX_GEMINI_RETRIES + 1,
                                    connect_ms,
                                    int((time.monotonic() - started) * 1000),
                                    req_id,
                                    meta,
                                    retry_delay,
                                )
                            else:
                                logger.warning(
                                    "Gemini stream failed (model=%s, attempt=%d/%d, connect_ms=%d, elapsed_ms=%d, prompt_chars=%d, req_id=%s, meta=%s).",
                                    self.model,
                                    attempt + 1,
                                    _MAX_GEMINI_RETRIES + 1,
                                    connect_ms,
                                    int((time.monotonic() - started) * 1000),
                                    prompt_chars,
                                    req_id,
                                    meta,
                                )
                                break
                        else:
                            async for piece in _iter_sse(resp):
                                if ttft_ms is None:
                                    ttft_ms = int((time.monotonic() - attempt_started) * 1000)
                                yielded_any = True
                                yield piece
                            logger.info(
                                "Gemini stream ok (model=%s, attempt=%d, connect_ms=%d, ttft_ms=%s, total_ms=%d, prompt_chars=%d, req_id=%s).",
                                self.model,
                                attempt + 1,
                                connect_ms,
                                ttft_ms,
                                int((time.monotonic() - started) * 1000),
                                prompt_chars,
                                req_id,
                            )
                            return
                except httpx.TimeoutException as exc:
                    phase = _timeout_phase_label(exc)
                    elapsed_ms = int((time.monotonic() - started) * 1000)
                    logger.warning(
                        "Gemini stream timeout (model=%s, attempt=%d, phase=%s, yielded=%s, connect_ms=%s, ttft_ms=%s, elapsed_ms=%d, prompt_chars=%d, req_id=%s).",
                        self.model,
                        attempt + 1,
                        phase,
                        yielded_any,
                        connect_ms,
                        ttft_ms,
                        elapsed_ms,
                        prompt_chars,
                        req_id,
                    )
                    if yielded_any:
                        # Never retry or fall back once partial chunks have already been delivered.
                        raise RuntimeError(
                            f"AI model streaming timed out during {phase} after {elapsed_ms // 1000}s."
                        ) from exc
                    timed_out_before_chunk = True
                    last_stream_err = f"AI model streaming request timed out during {phase} ({elapsed_ms // 1000}s)."
                    break
                except httpx.HTTPError as exc:
                    last_stream_err = "Gemini API streaming connection failed."
                    if yielded_any or attempt >= _MAX_GEMINI_RETRIES:
                        logger.warning(
                            "Gemini stream %s (model=%s, attempt=%d/%d, yielded=%s, elapsed_ms=%d).",
                            type(exc).__name__,
                            self.model,
                            attempt + 1,
                            _MAX_GEMINI_RETRIES + 1,
                            yielded_any,
                            int((time.monotonic() - started) * 1000),
                        )
                        raise RuntimeError(last_stream_err) from exc
                    retry_delay = _compute_backoff_delay(attempt)

                if retry_delay is not None:
                    if (time.monotonic() - started) + retry_delay >= total_budget - 1.0:
                        break
                    await asyncio.sleep(retry_delay)
                    continue

            # If streaming failed BEFORE any chunk was yielded due to transient/unavailable error OR timeout,
            # attempt a non-streaming generateContent call (and configured fallback_model if set) with remaining budget.
            remaining_after_stream = total_budget - (time.monotonic() - started)
            can_fallback = timed_out_before_chunk or last_status in (_RETRYABLE_STATUS_CODES | {404})
            if can_fallback and remaining_after_stream > 2.0:
                skip_primary = bool(self.fallback_model and can_fallback)
                logger.warning(
                    "Gemini streamGenerateContent unavailable (model=%s, status=%s, timed_out_before_chunk=%s, skip_primary=%s); attempting non-streaming generateContent fallback (remaining=%.1fs).",
                    self.model,
                    last_status,
                    timed_out_before_chunk,
                    skip_primary,
                    remaining_after_stream,
                )
                fallback_res = await self.chat(
                    system_prompt=system_prompt,
                    messages=messages,
                    timeout_seconds=remaining_after_stream,
                    temperature=effective_temp,
                    num_predict=num_predict,
                    response_format=response_format,
                    think=think,
                    _skip_primary=skip_primary,
                )
                if fallback_res.available and fallback_res.content:
                    yield fallback_res.content
                    return
                if fallback_res.error:
                    last_stream_err = fallback_res.error

            raise RuntimeError(last_stream_err or "Gemini API streaming failed.")

        if self.http_client is not None:
            async for piece in _stream_with_client(self.http_client):
                yield piece
        else:
            async with httpx.AsyncClient(timeout=effective_timeout) as client:
                async for piece in _stream_with_client(client):
                    yield piece


def get_ai_provider(
    settings: Settings,
    http_client: httpx.AsyncClient | None = None,
) -> OllamaProvider | GeminiProvider:
    """Return the configured AI inference provider ('gemini' or 'ollama')."""
    provider_name = settings.effective_ai_provider
    if provider_name == "gemini":
        return GeminiProvider(settings, http_client=http_client)
    if provider_name == "ollama":
        return OllamaProvider(settings, http_client=http_client)
    raise ValueError(
        f"Unsupported AI_PROVIDER '{settings.ai_provider}'. Expected 'ollama' or 'gemini'."
    )


def get_active_model_name(settings: Settings) -> str:
    """Return the configured model name for the active AI provider."""
    if settings.effective_ai_provider == "gemini":
        raw_model = settings.gemini_model.strip() or DEFAULT_GEMINI_MODEL
        return raw_model.split("models/", 1)[-1].strip() if raw_model.startswith("models/") else raw_model
    return settings.ollama_model.strip() or "qwen3:4b"


def is_provider_model_available(
    provider_name: str,
    available_models: list[str],
    target_model: str,
) -> bool:
    """Check model availability for the active provider."""
    if provider_name == "gemini":
        target = target_model.strip().lower()
        return any(m.strip().lower() == target for m in available_models)
    return is_model_installed(available_models, target_model)
