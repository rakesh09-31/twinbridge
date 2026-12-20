"""ORVYN AI Adapter for TwinBridge AI.

Loads reusable ORVYN intelligence modules directly from the read-only Git submodule at
`integrations/orvyn` without modifying ORVYN, bypassing TwinBridge Supabase authorization,
exposing ORVYN's standalone chatbot UI, or leaking ORVYN's standalone `memory_data.json`.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass, field
import importlib.util
import json
import math
from pathlib import Path
import re
import time
from types import ModuleType
from typing import Any

import httpx

from app.core.config import Settings
from app.services.ai_provider import (
    get_ai_provider,
    is_provider_model_available,
)
from app.services.ollama import (
    OllamaProvider,
    sanitize_untrusted_text,
    strip_thinking_blocks,
)

# Resolve workspace root: .../twinbridge
_TWINBRIDGE_ROOT = Path(__file__).resolve().parents[3]
_ORVYN_ROOT = _TWINBRIDGE_ROOT / "integrations" / "orvyn"

_CODE_FENCE_RE = re.compile(r"```(?:python|py)?\s*\n(.*?)```", re.IGNORECASE | re.DOTALL)
_TOKEN_RE = re.compile(r"[a-z0-9_]{2,}")

# Forbidden claims that must never pass through ORVYN-augmented reasoning or delegation
_FORBIDDEN_DELEGATION_PATTERNS = [
    re.compile(r"\bi\s+(?:have\s+)?(?:automatically\s+)?approved\s+(?:the\s+|your\s+|client\s+)*(?:requirement|budget|deadline|scope|design)", re.IGNORECASE),
    re.compile(r"\bi\s+(?:have\s+)?(?:updated|changed|extended|shortened)\s+(?:the\s+)?(?:official\s+|agreed\s+)?(?:project\s+)?(?:budget|deadline|scope)", re.IGNORECASE),
    re.compile(r"\bi\s+(?:have\s+)?(?:accepted|rejected)\s+(?:the\s+)?(?:project\s+)?invitation", re.IGNORECASE),
    re.compile(r"\bi\s+(?:have\s+)?(?:made|signed|executed)\s+(?:a\s+)?(?:legal|financial|contractual)\s+commitment", re.IGNORECASE),
    re.compile(r"\bi\s+am\s+(?:the\s+)?(?:actual\s+|real\s+)?(?:human\s+)?(?:client|freelancer)\b", re.IGNORECASE),
]


def _load_orvyn_module(module_alias: str, rel_path: str) -> ModuleType | None:
    """Import a Python module from `integrations/orvyn` under an isolated alias."""
    target = _ORVYN_ROOT / rel_path
    if not target.is_file():
        return None
    try:
        spec = importlib.util.spec_from_file_location(module_alias, target)
        if spec is None or spec.loader is None:
            return None
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod
    except Exception:
        return None


_ORVYN_ROUTER_MOD = _load_orvyn_module("orvyn_submodule_model_router", "backend/model_router.py")
_ORVYN_STREAMING_MOD = _load_orvyn_module("orvyn_submodule_streaming_cleaner", "backend/streaming_cleaner.py")
_ORVYN_ORCHESTRATOR_MOD = _load_orvyn_module("orvyn_submodule_orchestrator", "agents/orchestrator.py")


class _FallbackThinkTagFilter:
    """Minimal think-tag streaming suppressor used only if the ORVYN submodule is absent."""

    def __init__(self) -> None:
        self._buf = ""

    def process_chunk(self, chunk: str) -> str:
        text = self._buf + (chunk or "")
        self._buf = ""
        cleaned = strip_thinking_blocks(text)
        if "<think>" in text.lower() and "</think>" not in text.lower():
            self._buf = text[text.lower().rfind("<think>") :]
            return ""
        return cleaned

    def flush(self) -> str:
        out = strip_thinking_blocks(self._buf)
        self._buf = ""
        return out


@dataclass
class OrvynIntentResult:
    intent: str
    confidence: float
    badge: str
    color: str
    num_predict: int
    recommended_temperature: float
    is_planning: bool = False
    should_delegate: bool = False
    mode_guidance: str = ""
    source: str = "orvyn_router"


@dataclass
class OrvynDelegationResult:
    ai_available: bool
    model: str
    agent_id: str
    agent_name: str
    result_text: str = ""
    steps: list[dict[str, Any]] = field(default_factory=list)
    total_time_ms: float = 0.0
    error: str | None = None
    timed_out: bool = False


_RESPONSE_TEXT_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {"response_text": {"type": "string"}},
    "required": ["response_text"],
}

_META_SENTENCE_RE = re.compile(
    r"^\s*(?:"
    r"We are (?:in|currently|operating|answering|writing|designing|creating|building|helping|on|given|a|not)\b[^.!?\n]*[.!?\n]+|"
    r"We (?:must|need to|should|will|can)\b[^.!?\n]*[.!?\n]+|"
    r"ORVYN_MODE\b[^.!?\n]*[.!?\n]+|"
    r"The (?:user|client|freelancer)\s+(?:asks|asked|wants|needs|is asking)\b[^.!?\n]*[.!?\n]+|"
    r"(?:Let me|Let\'s)\s+(?:think|craft|write|structure|answer|check|provide|draft|explain|break down)\b[^.!?\n]*[.!?\n]+|"
    r"(?:Okay|Alright|Hmm),?\s+(?:the user|let\'s|let me|we are|so the)\b[^.!?\n]*[.!?\n]+|"
    r"(?:However|But note|Note|Rules),?:\s*[^.!?\n]*[.!?\n]+|"
    r"Wait,\s+(?:let\'s|let me|I should)\b[^.!?\n]*[.!?\n]+"
    r")\s*",
    re.IGNORECASE,
)


class _LeadingMetaSuppressor:
    """Buffers the leading preamble of a plain-text stream and strips CoT meta-monologue sentences."""

    def __init__(self) -> None:
        self._buf = ""
        self._preamble_done = False

    def process_chunk(self, text: str) -> str:
        if not text:
            return ""
        if self._preamble_done:
            if "</think>" in text.lower():
                return text[text.lower().rfind("</think>") + len("</think>") :].lstrip()
            return text
        self._buf += text
        # If an orphan </think> appeared inside CoT without opening <think>, discard everything before it
        if "</think>" in self._buf.lower():
            idx = self._buf.lower().rfind("</think>")
            self._buf = self._buf[idx + len("</think>") :].lstrip()
            self._preamble_done = True
            return self._buf
        # Strip complete leading meta sentences as they arrive
        while True:
            m = _META_SENTENCE_RE.match(self._buf)
            if not m:
                break
            self._buf = self._buf[m.end() :]
        lower_l = self._buf.lstrip().lower()
        potential_meta_prefixes = (
            "we are",
            "we must",
            "we need",
            "we should",
            "orvyn_mode",
            "the user",
            "the client",
            "the freelancer",
            "let me",
            "let's",
            "okay,",
            "alright,",
            "hmm,",
            "wait,",
            "rules:",
        )
        if not self._buf.strip():
            return ""
        if any(lower_l.startswith(p[: len(lower_l)]) or lower_l.startswith(p) for p in potential_meta_prefixes):
            if len(self._buf) < 420:
                return ""
        self._preamble_done = True
        out = self._buf.lstrip("\n") if not _META_SENTENCE_RE.match(self._buf) else _META_SENTENCE_RE.sub("", self._buf)
        self._buf = ""
        return out

    def flush(self) -> str:
        if not self._buf:
            return ""
        cleaned = OrvynAdapter.clean_plain_response(self._buf)
        self._buf = ""
        self._preamble_done = True
        return cleaned


class _JsonOrPlainStreamExtractor:
    """Incrementally extracts `response_text` from streamed JSON while staying backward-compatible with plain streams."""

    _KEY_RE = re.compile(r'"response_text"\s*:\s*"')

    def __init__(self, plain_suppressor: _LeadingMetaSuppressor | None = None) -> None:
        self._mode: str | None = None
        self._buf = ""
        self._in_value = False
        self._done = False
        self._escape = False
        self._unicode_buf: str | None = None
        self._plain = plain_suppressor or _LeadingMetaSuppressor()

    def process_chunk(self, text: str) -> str:
        if not text:
            return ""
        if self._mode is None:
            self._buf += text
            stripped = self._buf.lstrip()
            if not stripped:
                return ""
            if stripped.startswith("{"):
                self._mode = "json"
                chunk_to_parse = self._buf
                self._buf = ""
                return self._consume_json(chunk_to_parse)
            self._mode = "plain"
            chunk_to_plain = self._buf
            self._buf = ""
            return self._plain.process_chunk(chunk_to_plain)
        if self._mode == "json":
            return self._consume_json(text)
        return self._plain.process_chunk(text)

    def _consume_json(self, text: str) -> str:
        if self._done:
            return ""
        if not self._in_value:
            self._buf += text
            match = self._KEY_RE.search(self._buf)
            if not match:
                return ""
            self._in_value = True
            rest = self._buf[match.end() :]
            self._buf = ""
            text = rest
        out: list[str] = []
        for ch in text:
            if self._unicode_buf is not None:
                self._unicode_buf += ch
                if len(self._unicode_buf) == 4:
                    try:
                        out.append(chr(int(self._unicode_buf, 16)))
                    except ValueError:
                        out.append("\\u" + self._unicode_buf)
                    self._unicode_buf = None
                continue
            if self._escape:
                self._escape = False
                if ch == "n":
                    out.append("\n")
                elif ch == "r":
                    out.append("\r")
                elif ch == "t":
                    out.append("\t")
                elif ch == "u":
                    self._unicode_buf = ""
                elif ch in ('"', "\\", "/"):
                    out.append(ch)
                elif ch == "b":
                    out.append("\b")
                elif ch == "f":
                    out.append("\f")
                else:
                    out.append(ch)
                continue
            if ch == "\\":
                self._escape = True
                continue
            if ch == '"':
                self._done = True
                break
            out.append(ch)
        return "".join(out)

    def flush(self) -> str:
        if self._mode is None and self._buf:
            res = self._plain.process_chunk(self._buf) + self._plain.flush()
            self._buf = ""
            return res
        if self._mode == "plain":
            return self._plain.flush()
        return ""


class OrvynAdapter:
    """Adapter bridging reusable ORVYN intelligence into TwinBridge AI services."""

    @staticmethod
    def extract_response_text_from_json_or_plain(raw_text: str, *, intent: str = "GENERAL") -> str:
        """Extract `response_text` when Ollama returns structured JSON, or clean plain text fallback."""
        cleaned = strip_thinking_blocks(raw_text or "").strip()
        if cleaned.startswith("{"):
            try:
                parsed = json.loads(cleaned)
                if isinstance(parsed, dict) and isinstance(parsed.get("response_text"), str):
                    return strip_thinking_blocks(parsed["response_text"]).strip()
            except ValueError:
                pass
        return OrvynAdapter.clean_plain_response(cleaned, intent=intent)

    @staticmethod
    def clean_plain_response(text: str, *, intent: str = "GENERAL") -> str:
        """Strip <think> tags and leading ORVYN/Qwen3 meta-planning monologue from plain-text outputs."""
        cleaned = strip_thinking_blocks(text or "").strip()
        if not cleaned:
            return ""
        final_marker = re.search(
            r"(?im)^\s*(?:\*\*)?(?:Final\s+(?:answer|response|output)[^:\n]*|Here\s+is\s+the\s+answer)\s*:\s*",
            cleaned,
        )
        if final_marker:
            cleaned = cleaned[final_marker.end() :].strip()
        while True:
            m = _META_SENTENCE_RE.match(cleaned)
            if not m:
                break
            cleaned = cleaned[m.end() :].lstrip()
        # Strip trailing meta self-check lines if present
        cleaned = re.sub(
            r"(?is)\n\s*(?:Let me check|We are done|Final answer:?|That\'s concise).*$",
            "",
            cleaned,
        ).strip()
        return cleaned or strip_thinking_blocks(text or "").strip()

    @staticmethod
    def submodule_status() -> dict[str, Any]:
        """Report which ORVYN submodule components are loaded (read-only audit metadata)."""
        return {
            "submodule_present": _ORVYN_ROOT.is_dir(),
            "model_router_loaded": _ORVYN_ROUTER_MOD is not None and hasattr(_ORVYN_ROUTER_MOD, "route_request"),
            "streaming_cleaner_loaded": _ORVYN_STREAMING_MOD is not None
            and hasattr(_ORVYN_STREAMING_MOD, "StreamingThinkTagFilter"),
            "orchestrator_loaded": _ORVYN_ORCHESTRATOR_MOD is not None
            and hasattr(_ORVYN_ORCHESTRATOR_MOD, "AgentOrchestrator"),
            "standalone_ui_exposed": False,
            "standalone_memory_store_bypassed": True,
        }

    @staticmethod
    def classify_intent(message: str, *, role: str = "client") -> OrvynIntentResult:
        """Detect user intent using ORVYN's model_router enhanced with TwinBridge planning/coding cues."""
        raw = (message or "").strip()
        lowered = raw.lower()

        if _ORVYN_ROUTER_MOD is not None and hasattr(_ORVYN_ROUTER_MOD, "route_request"):
            routed = dict(_ORVYN_ROUTER_MOD.route_request(raw))
        else:
            routed = {
                "intent": "GENERAL",
                "confidence": 0.85,
                "badge": "General Assistant",
                "color": "#7047ff",
            }

        intent = str(routed.get("intent") or "GENERAL").upper()
        confidence = float(routed.get("confidence") or 0.85)
        badge = str(routed.get("badge") or "General Assistant")
        color = str(routed.get("color") or "#7047ff")

        # Augment coding detection for software engineering terms common in TwinBridge technical tasks
        coding_cues = (
            "python",
            "typescript",
            "react component",
            "fastapi",
            "refactor",
            "unit test",
            "endpoint",
            "schema",
            "database query",
            "regex",
            "stack trace",
            "error in code",
        )
        planning_cues = (
            "roadmap",
            "step by step",
            "step-by-step",
            "milestone",
            "project plan",
            "break down",
            "breakdown",
            "implementation plan",
            "execution plan",
            "task plan",
            "architecture plan",
        )
        delegation_cues = (
            "multi-agent",
            "delegate",
            "research and plan",
            "full technical analysis",
            "deep research",
            "compare architecture",
        )

        is_planning = any(cue in lowered for cue in planning_cues)
        should_delegate = any(cue in lowered for cue in delegation_cues)

        if intent == "GENERAL" and any(cue in lowered for cue in coding_cues):
            intent = "CODING"
            confidence = max(confidence, 0.91)
            badge = "Code Mode"
            color = "#8b5cf6"
        elif intent == "GENERAL" and is_planning:
            intent = "REASONING"
            confidence = max(confidence, 0.90)
            badge = "Planning & Reasoning"
            color = "#0ea5e9"

        num_predict_map = {
            "FAST": 600,
            "CODING": 1600,
            "EXAM": 1800,
            "REASONING": 1600,
            "GENERAL": 1000,
        }
        temp_map = {
            "FAST": 0.2,
            "CODING": 0.15,
            "EXAM": 0.2,
            "REASONING": 0.25,
            "GENERAL": 0.4,
        }

        guidance = OrvynAdapter.build_mode_guidance(intent=intent, is_planning=is_planning, role=role)
        return OrvynIntentResult(
            intent=intent,
            confidence=confidence,
            badge=badge,
            color=color,
            num_predict=num_predict_map.get(intent, 1200),
            recommended_temperature=temp_map.get(intent, 0.4),
            is_planning=is_planning,
            should_delegate=should_delegate,
            mode_guidance=guidance,
        )

    @staticmethod
    def build_mode_guidance(*, intent: str, is_planning: bool = False, role: str = "client") -> str:
        """Return TwinBridge-safe prompt specialization derived from ORVYN's intent modes."""
        owner = "Client AI Twin" if role == "client" else "Freelancer AI Assistant"
        anti_cot = (
            "Output ONLY the final answer directly. Never output chain-of-thought, planning monologue, "
            "or meta-phrases such as 'We are in...', 'The user asks...', 'Let me craft...', 'Let's answer...', or mode labels."
        )
        if intent == "FAST":
            return (
                f"Response style for {owner} (concise factual): Give a direct, clear answer in 1-2 sentences "
                f"without filler or preamble. {anti_cot}"
            )
        if intent == "CODING":
            return (
                f"Response style for {owner} (software engineering): Provide accurate technical help and clean, "
                "syntactically valid, modular code with concise notes; never claim code was executed or deployed. "
                f"{anti_cot}"
            )
        if intent == "REASONING":
            if is_planning:
                return (
                    f"Response style for {owner} (project planning): Break complex goals into clear, actionable phases "
                    "(scope, steps, dependencies, verification) grounded strictly in authorized context. "
                    f"{anti_cot}"
                )
            return (
                f"Response style for {owner} (architecture & analysis): Analyze trade-offs, security boundaries, "
                f"and risks systematically using verified project facts. {anti_cot}"
            )
        if intent == "EXAM":
            return (
                f"Response style for {owner} (structured technical): Organize with clear headings, mechanism, "
                f"concrete example, and summary. {anti_cot}"
            )
        return f"Response style for {owner}: Respond naturally, clearly, and contextually. {anti_cot}"

    @staticmethod
    def create_think_filter() -> Any:
        """Instantiate ORVYN's streaming think-tag suppressor (preserving chunk boundaries)."""
        if _ORVYN_STREAMING_MOD is not None and hasattr(_ORVYN_STREAMING_MOD, "StreamingThinkTagFilter"):
            return _ORVYN_STREAMING_MOD.StreamingThinkTagFilter()
        return _FallbackThinkTagFilter()

    @staticmethod
    def create_coding_filter() -> Any:
        """Instantiate ORVYN's streaming coding cleaner when present."""
        if _ORVYN_STREAMING_MOD is not None and hasattr(_ORVYN_STREAMING_MOD, "StreamingCodingFilter"):
            return _ORVYN_STREAMING_MOD.StreamingCodingFilter(fallback_code="")
        return OrvynAdapter.create_think_filter()

    @staticmethod
    def validate_python_code(text: str) -> dict[str, Any]:
        """Inspect code blocks in a response and verify Python syntax without executing code."""
        blocks = _CODE_FENCE_RE.findall(text or "")
        if not blocks:
            return {"has_python": False, "syntax_valid": None, "snippet_count": 0}
        valid_count = 0
        errors: list[str] = []
        for idx, blk in enumerate(blocks[:5]):
            snippet = blk.strip()
            if not snippet:
                continue
            try:
                compile(snippet, f"<orvyn_check_{idx}>", "exec")
                valid_count += 1
            except (SyntaxError, IndentationError) as exc:
                errors.append(f"Block {idx + 1}: {exc.msg} (line {exc.lineno})")
        return {
            "has_python": True,
            "syntax_valid": len(errors) == 0 and valid_count > 0,
            "snippet_count": len(blocks),
            "errors": errors,
        }

    @staticmethod
    def get_agent_catalog() -> list[dict[str, Any]]:
        """Expose ORVYN's specialist agent personas through TwinBridge metadata."""
        if _ORVYN_ORCHESTRATOR_MOD is not None and hasattr(_ORVYN_ORCHESTRATOR_MOD, "AgentOrchestrator"):
            agents = [dict(a) for a in _ORVYN_ORCHESTRATOR_MOD.AgentOrchestrator.get_agents()]
        else:
            agents = [
                {
                    "id": "planner",
                    "name": "Strategy Planner Agent",
                    "role": "Decomposes complex requests into actionable, phased task steps.",
                    "capabilities": ["Workflow decomposition", "Milestone definition", "Dependency ordering"],
                },
                {
                    "id": "coder",
                    "name": "Software Engineering Agent",
                    "role": "Generates robust, production-grade, syntactically clean code.",
                    "capabilities": ["Algorithm design", "Code generation", "Bug identification", "Refactoring"],
                },
                {
                    "id": "researcher",
                    "name": "Deep Research Agent",
                    "role": "Synthesizes multi-source knowledge, compares trade-offs, and documents findings.",
                    "capabilities": ["Literature review", "Architecture comparison", "Trade-off analysis"],
                },
            ]
        agents.append(
            {
                "id": "all",
                "name": "Full Multi-Agent Workflow (Planner + Researcher + Coder)",
                "role": "Coordinates planning, trade-off research, and technical synthesis sequentially.",
                "capabilities": ["Task decomposition", "Architecture trade-offs", "Technical deliverable"],
            }
        )
        return agents

    @staticmethod
    async def rank_contextual_memories(
        *,
        query: str,
        memories: list[dict[str, Any]],
        settings: Settings | None = None,
        http_client: httpx.AsyncClient | None = None,
        use_embeddings: bool = True,
        top_k: int = 30,
    ) -> list[dict[str, Any]]:
        """Rank already-authorized TwinBridge memories by semantic + contextual relevance.

        Security invariant: ONLY operates on the caller-supplied `memories` list retrieved under
        TwinBridge user/project authorization. Never reads ORVYN's local `memory_data.json`.
        """
        if not memories or not (query or "").strip():
            return memories[:top_k]

        q_tokens = set(_TOKEN_RE.findall(query.lower()))
        scored: list[tuple[float, int, dict[str, Any]]] = []

        # Optional semantic similarity using existing local Ollama `nomic-embed-text` when available.
        # In cloud Gemini mode, skip probing localhost Ollama unless explicitly opted in.
        cosine_scores: list[float] | None = None
        allow_local_embeddings = (
            settings is not None
            and (settings.effective_ai_provider == "ollama" or settings.allow_localhost_ollama)
        )
        if use_embeddings and allow_local_embeddings and len(memories) <= 35:
            provider = OllamaProvider(settings, http_client=http_client)
            texts = [query.strip()[:400]] + [
                f"{m.get('knowledge_category') or m.get('memory_category') or m.get('memory_type') or ''}: "
                f"{m.get('title') or ''} {m.get('content') or ''}".strip()[:400]
                for m in memories
            ]
            embs = await provider.embed(texts, model="nomic-embed-text", timeout_seconds=2.5)
            if embs and len(embs) == len(texts):
                q_vec = embs[0]
                q_norm = math.sqrt(sum(x * x for x in q_vec)) or 1.0
                cosine_scores = []
                for vec in embs[1:]:
                    v_norm = math.sqrt(sum(x * x for x in vec)) or 1.0
                    dot = sum(a * b for a, b in zip(q_vec, vec))
                    cosine_scores.append(dot / (q_norm * v_norm))

        for idx, mem in enumerate(memories):
            if not isinstance(mem, dict):
                continue
            blob = " ".join(
                str(mem.get(k) or "")
                for k in ("knowledge_category", "memory_category", "memory_type", "title", "content")
            ).lower()
            m_tokens = set(_TOKEN_RE.findall(blob))
            overlap = len(q_tokens & m_tokens) / max(len(q_tokens), 1)
            confirm_boost = 0.25 if (mem.get("is_confirmed") or mem.get("is_approved_for_rag")) else 0.0
            sem_boost = max(0.0, cosine_scores[idx]) if cosine_scores is not None else 0.0
            score = (sem_boost * 1.4) + (overlap * 1.0) + confirm_boost
            scored.append((score, -idx, mem))

        scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
        return [item[2] for item in scored[:top_k]]

    @staticmethod
    def _check_forbidden_delegation_output(text: str) -> str | None:
        for pat in _FORBIDDEN_DELEGATION_PATTERNS:
            if pat.search(text or ""):
                return (
                    "ORVYN delegation output attempted an unauthorized approval, commitment, "
                    "or human impersonation and was blocked."
                )
        return None

    @staticmethod
    async def run_reasoning_plan(
        *,
        task: str,
        authorized_context: str,
        owner_role: str,
        settings: Settings,
        http_client: httpx.AsyncClient | None = None,
    ) -> OrvynDelegationResult:
        """Generate a structured reasoning & project execution plan using ORVYN planner guidance via OllamaProvider."""
        return await OrvynAdapter.run_multi_agent_delegation(
            agent_id="planner",
            task=task,
            authorized_context=authorized_context,
            owner_role=owner_role,
            settings=settings,
            http_client=http_client,
        )

    @staticmethod
    async def run_multi_agent_delegation(
        *,
        agent_id: str,
        task: str,
        authorized_context: str,
        owner_role: str,
        settings: Settings,
        http_client: httpx.AsyncClient | None = None,
    ) -> OrvynDelegationResult:
        """Run single-agent or multi-agent ('all') ORVYN orchestration bounded by TwinBridge's authorized RAG."""
        clean_task = sanitize_untrusted_text(task, 2000)
        provider = get_ai_provider(settings, http_client=http_client)
        start = time.time()

        reachable, installed_models, health_err = await provider.check_health()
        if not reachable or not is_provider_model_available(provider.provider_name, installed_models, provider.model):
            return OrvynDelegationResult(
                ai_available=False,
                model=provider.model,
                agent_id=agent_id,
                agent_name="ORVYN Orchestrator",
                error=health_err or f"Model '{provider.model}' is unavailable for provider '{provider.provider_name}'.",
                total_time_ms=round((time.time() - start) * 1000, 2),
            )

        catalog = {a["id"]: a for a in OrvynAdapter.get_agent_catalog()}
        agent_info = catalog.get(agent_id)
        if not agent_info:
            return OrvynDelegationResult(
                ai_available=False,
                model=provider.model,
                agent_id=agent_id,
                agent_name="Unknown Agent",
                error=f"Unsupported agent_id '{agent_id}'.",
            )

        identity_label = "Client AI Twin" if owner_role == "client" else "Freelancer AI Assistant"
        safety_header = (
            f"You are operating as a specialist reasoning module inside TwinBridge's {identity_label}.\n"
            "STRICT RULES:\n"
            "- Use ONLY the AUTHORIZED_CONTEXT below.\n"
            "- Never invent unconfirmed budgets, deadlines, or client approvals.\n"
            "- Never claim you approved requirements/budgets/deadlines, modified scope, or sent messages automatically.\n"
            "- Never impersonate a human client or freelancer.\n"
            "- Do NOT output <think> tags or meta planning monologue.\n\n"
            f"AUTHORIZED_CONTEXT:\n{authorized_context}"
        )

        agent_prompts = {
            "planner": (
                "ORVYN Strategy Planner Mode:\n"
                "Break the user's request into a practical, actionable plan covering: "
                "(1) Scope & Objective, (2) Phased Steps & Dependencies, (3) Risks & Open Questions, "
                "(4) Testing & Verification Criteria. Do not claim any task is already completed."
            ),
            "coder": (
                "ORVYN Software Engineering Mode:\n"
                "Provide a clean technical design and syntactically valid implementation snippet with "
                "complexity/edge-case notes and verification steps."
            ),
            "researcher": (
                "ORVYN Deep Research Mode:\n"
                "Provide an analytical evaluation covering architectural options, security/privacy trade-offs, "
                "comparison summary, and grounded recommendations."
            ),
            "exam_prep": (
                "ORVYN Structured Explanation Mode:\n"
                "Provide a clear, structured technical explanation with Definition, Core Mechanism, Example, "
                "Advantages/Limitations, and Summary."
            ),
        }

        sequence = ["planner", "researcher", "coder"] if agent_id == "all" else [agent_id]
        steps: list[dict[str, Any]] = [
            {
                "step": 1,
                "name": "Intent Classification & Authorization Guard",
                "status": "completed",
                "duration_ms": 5,
            }
        ]
        section_outputs: list[str] = []
        prior_notes = ""

        for idx, sub_id in enumerate(sequence, start=2):
            sub_meta = catalog[sub_id]
            step_start = time.time()
            prompt_body = agent_prompts.get(sub_id, agent_prompts["planner"])
            user_content = f"TASK:\n{clean_task}"
            if prior_notes:
                user_content += f"\n\nPREVIOUS_AGENT_FINDINGS:\n{sanitize_untrusted_text(prior_notes, 1800)}"

            res = await provider.chat(
                system_prompt=f"{safety_header}\n\n{prompt_body}",
                messages=[{"role": "user", "content": user_content}],
                temperature=0.25,
                num_predict=1000 if len(sequence) == 1 else 700,
                think=False,
            )
            dur = round((time.time() - step_start) * 1000, 2)
            if not res.available:
                steps.append(
                    {
                        "step": idx,
                        "agent_id": sub_id,
                        "name": sub_meta["name"],
                        "status": "failed",
                        "duration_ms": dur,
                    }
                )
                return OrvynDelegationResult(
                    ai_available=False,
                    model=res.model,
                    agent_id=agent_id,
                    agent_name=agent_info["name"],
                    steps=steps,
                    total_time_ms=round((time.time() - start) * 1000, 2),
                    error=res.error,
                    timed_out=res.timed_out,
                )

            cleaned = strip_thinking_blocks(res.content).strip()
            guard_err = OrvynAdapter._check_forbidden_delegation_output(cleaned)
            if guard_err:
                steps.append(
                    {
                        "step": idx,
                        "agent_id": sub_id,
                        "name": sub_meta["name"],
                        "status": "rejected",
                        "duration_ms": dur,
                    }
                )
                return OrvynDelegationResult(
                    ai_available=False,
                    model=res.model,
                    agent_id=agent_id,
                    agent_name=agent_info["name"],
                    steps=steps,
                    total_time_ms=round((time.time() - start) * 1000, 2),
                    error=guard_err,
                )

            steps.append(
                {
                    "step": idx,
                    "agent_id": sub_id,
                    "name": sub_meta["name"],
                    "status": "completed",
                    "duration_ms": dur,
                }
            )
            if len(sequence) > 1:
                section_outputs.append(f"### {sub_meta['name']}\n{cleaned}")
                prior_notes = "\n\n".join(section_outputs)[-1800:]
            else:
                section_outputs.append(cleaned)

        return OrvynDelegationResult(
            ai_available=True,
            model=provider.model,
            agent_id=agent_id,
            agent_name=agent_info["name"],
            result_text="\n\n".join(section_outputs).strip(),
            steps=steps,
            total_time_ms=round((time.time() - start) * 1000, 2),
        )

    @staticmethod
    async def stream_chat(
        *,
        user_message: str,
        system_prompt: str,
        twinbridge_role: str,
        settings: Settings,
        user_prompt: str | None = None,
        http_client: httpx.AsyncClient | None = None,
        coding_stream_filter: bool = False,
    ) -> AsyncIterator[dict[str, Any]]:
        """Stream filtered response chunks from the active AI provider in ORVYN NDJSON chunk shape."""
        started = time.time()
        routing = OrvynAdapter.classify_intent(user_message, role=twinbridge_role)
        assistant_name = "Client AI Twin" if twinbridge_role == "client" else "Freelancer AI Assistant"
        provider = get_ai_provider(settings, http_client=http_client)

        stream_filter = (
            OrvynAdapter.create_coding_filter()
            if (coding_stream_filter and routing.intent == "CODING")
            else OrvynAdapter.create_think_filter()
        )
        extractor = _JsonOrPlainStreamExtractor()
        accumulated: list[str] = []
        prompt_text = user_prompt if user_prompt is not None else sanitize_untrusted_text(user_message, 2500)
        stream_sys_prompt = (
            f"{system_prompt}\n\n"
            'Respond ONLY with a single JSON object matching {"response_text": string} '
            "containing the final direct answer with no internal reasoning."
        )

        stream_iter = None
        try:
            stream_iter = provider.stream_chat(
                system_prompt=stream_sys_prompt,
                messages=[{"role": "user", "content": prompt_text}],
                temperature=routing.recommended_temperature,
                num_predict=routing.num_predict,
                response_format=_RESPONSE_TEXT_JSON_SCHEMA,
                think=False,
            )
            async for raw_chunk in stream_iter:
                filtered = stream_filter.process_chunk(raw_chunk)
                if filtered:
                    filtered = extractor.process_chunk(filtered)
                if filtered:
                    accumulated.append(filtered)
                    yield {
                        "assistant": assistant_name,
                        "twinbridge_role": twinbridge_role,
                        "intent": routing.intent,
                        "badge": routing.badge,
                        "color": routing.color,
                        "model": provider.model,
                        "content": filtered,
                        "done": False,
                    }

            flushed = stream_filter.flush()
            tail_parts: list[str] = []
            if flushed:
                extracted_tail = extractor.process_chunk(flushed)
                if extracted_tail:
                    tail_parts.append(extracted_tail)
            end_flush = extractor.flush()
            if end_flush:
                tail_parts.append(end_flush)
            flushed = "".join(tail_parts)
            if flushed:
                accumulated.append(flushed)
                yield {
                    "assistant": assistant_name,
                    "twinbridge_role": twinbridge_role,
                    "intent": routing.intent,
                    "badge": routing.badge,
                    "color": routing.color,
                    "model": provider.model,
                    "content": flushed,
                    "done": False,
                }

            full_text = "".join(accumulated).strip()
            guard_err = OrvynAdapter._check_forbidden_delegation_output(full_text)
            if guard_err:
                yield {
                    "assistant": assistant_name,
                    "twinbridge_role": twinbridge_role,
                    "intent": routing.intent,
                    "badge": routing.badge,
                    "color": routing.color,
                    "model": provider.model,
                    "content": "",
                    "error": guard_err,
                    "ai_available": False,
                    "done": True,
                }
                return

            yield {
                "assistant": assistant_name,
                "twinbridge_role": twinbridge_role,
                "intent": routing.intent,
                "badge": routing.badge,
                "color": routing.color,
                "model": provider.model,
                "content": "",
                "full_text": full_text,
                "latency_ms": round((time.time() - started) * 1000, 2),
                "ai_available": True,
                "done": True,
            }
        except Exception as exc:
            yield {
                "assistant": assistant_name,
                "twinbridge_role": twinbridge_role,
                "intent": routing.intent,
                "badge": routing.badge,
                "color": routing.color,
                "model": provider.model,
                "content": "",
                "error": str(exc) or "AI model streaming failed.",
                "ai_available": False,
                "done": True,
            }
        finally:
            if stream_iter is not None and hasattr(stream_iter, "aclose"):
                try:
                    await stream_iter.aclose()
                except Exception:
                    pass
