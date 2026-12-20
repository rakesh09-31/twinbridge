"""Autonomous Personal Learning, Behavioral Pattern Detection & Continuous Discovery helpers.

Extends TwinBridge's existing Client AI Twin and Freelancer AI Assistant memory tables
without creating duplicate AI services or breaking existing RLS boundaries.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import re
from typing import Any

from fastapi import HTTPException
import httpx

from app.api.routes.domain import supabase_user_request
from app.core.auth import get_supabase_service_headers
from app.core.config import Settings
from app.schemas.ai_twin import KNOWLEDGE_CATEGORIES
from app.services.ai_provider import get_ai_provider
from app.services.ollama import sanitize_untrusted_text, strip_thinking_blocks

CLIENT_DISCOVERY_CATEGORIES: list[str] = [
    "favourite_colours_and_styles",
    "design_preferences",
    "preferred_websites_and_apps",
    "likes_and_dislikes",
    "project_priorities",
    "technical_preferences",
    "communication_preferences",
    "business_goals",
    "creative_preferences",
    "evaluation_and_feedback_style",
    "working_habits",
    "budget_preferences",
    "long_term_ambitions",
    "professional_interests",
    "personal_interests",
    "hobbies",
]

FREELANCER_DISCOVERY_CATEGORIES: list[str] = [
    "skills_and_technologies",
    "portfolio_and_completed_work",
    "design_and_dev_choices",
    "working_habits",
    "communication_preferences",
    "project_estimates",
    "availability_and_schedule",
    "strengths_and_interests",
    "feedback_and_decisions",
    "preferred_project_categories",
]

# Phase 16: Unified 10-category personal AI memory taxonomy
PERSONAL_MEMORY_CATEGORIES: dict[str, str] = {
    "personal_preferences": "Personal Preferences",
    "professional_skills": "Professional Skills",
    "interests": "Interests",
    "communication_style": "Communication Style",
    "working_style": "Working Style",
    "technical_preferences": "Technical Preferences",
    "project_preferences": "Project Preferences",
    "decision_history": "Decision History",
    "likes_and_dislikes": "Likes and Dislikes",
    "feedback_and_corrections": "Feedback and Corrections",
}

_CONFLICT_PAIRS: list[tuple[tuple[str, ...], tuple[str, ...], str]] = [
    (("dark theme", "dark mode", "dark ui", "dark interface", "dark design", "obsidian"), ("light theme", "light mode", "light ui", "light interface", "light design", "white background"), "theme"),
    (("concise", "short response", "short responses", "brief", "short professional", "minimal text"), ("detailed", "in-depth", "comprehensive", "lengthy", "thorough explanation"), "response_length"),
    (("formal", "executive tone", "strictly formal"), ("casual", "informal", "friendly conversational"), "tone"),
    (("minimal", "minimalist", "clean simple", "uncluttered"), ("vibrant", "bright", "flashy", "dense", "complicated"), "visual_style"),
]

_PREFIX_TAG_RE = re.compile(r"^\[[^\]]+\]\s*")
_SECRET_OR_SENSITIVE_RE = re.compile(
    r"\b(?:password|passcode|api[_ ]?key|secret[_ ]?key|access[_ ]?token|bearer\s+[a-z0-9._-]+|"
    r"ssn|social\s+security|credit\s+card|cvv|pin\s+code|"
    r"religion|political\s+party|caste|ethnicity|sexual\s+orientation|medical\s+diagnosis)\b",
    re.IGNORECASE,
)

_STYLE_TRAIT_KEYWORDS: dict[str, tuple[str, ...]] = {
    "dark theme": ("dark", "dark mode", "dark theme", "charcoal", "obsidian", "black"),
    "light theme": ("light", "light theme", "light mode", "white background"),
    "minimal": ("minimal", "minimalist", "clean", "simple", "uncluttered", "whitespace"),
    "professional": ("professional", "corporate", "executive", "sleek", "polished", "modern"),
    "colourful": ("bright", "colorful", "colourful", "vibrant", "neon", "flashy"),
    "complicated": ("complicated", "complex", "cluttered", "crowded", "heavy", "dense", "busy"),
}

_STOP_COMMAND_RE = re.compile(
    r"^(?:please\s+)?(?:stop|quit|end|cancel|disable)\s*"
    r"(?:asking(?:\s+me)?(?:\s+questions)?|questions|discovery(?:\s+mode)?|learning|the\s+interview)?[.!?\s]*$"
    r"|\b(?:stop\s+asking\s+(?:me\s+)?questions|no\s+more\s+(?:discovery\s+)?questions|turn\s+off\s+discovery)\b",
    re.IGNORECASE,
)
_PAUSE_COMMAND_RE = re.compile(
    r"\b(?:pause\s+(?:learning|discovery|questions)|take\s+a\s+break\s+from\s+questions|"
    r"i\s*(?:am|'m)\s+busy(?:\s+right\s+now)?|too\s+busy(?:\s+right\s+now)?|"
    r"not\s+(?:right\s+)?now|skip\s+questions(?:\s+for\s+now)?)\b",
    re.IGNORECASE,
)
_START_COMMAND_RE = re.compile(
    r"\b(?:start\s+learning(?:\s+about\s+me)?|resume\s+(?:learning|discovery)|restart\s+(?:learning|discovery)|"
    r"enable\s+discovery(?:\s+mode)?|ask\s+me\s+(?:personal\s+|discovery\s+)?questions(?:\s+again)?)\b",
    re.IGNORECASE,
)


def detect_discovery_command(message: str) -> str | None:
    """Detect explicit client/freelancer commands to start, pause, or stop discovery questioning."""
    text = (message or "").strip()
    if not text:
        return None
    if _STOP_COMMAND_RE.search(text):
        return "stop"
    if _PAUSE_COMMAND_RE.search(text):
        return "pause"
    if _START_COMMAND_RE.search(text):
        return "start"
    return None


def is_sensitive_or_secret(text: str) -> bool:
    """Block storing passwords, tokens, financial secrets, or sensitive personal attributes."""
    return bool(_SECRET_OR_SENSITIVE_RE.search(text or ""))


def normalize_memory_text(text: str) -> str:
    stripped = _PREFIX_TAG_RE.sub("", (text or "").strip())
    return " ".join(stripped.lower().split())


def map_client_category(category: str) -> tuple[str, str, str]:
    """Return (canonical_knowledge_category, db_memory_type, display_label)."""
    key = re.sub(r"[^a-z0-9]+", "_", (category or "").strip().lower()).strip("_")
    aliases = {
        "design": "design_preferences",
        "design_preference": "design_preferences",
        "layouts": "design_preferences",
        "interfaces": "design_preferences",
        "colour": "favourite_colours_and_styles",
        "color": "favourite_colours_and_styles",
        "colors": "favourite_colours_and_styles",
        "colours": "favourite_colours_and_styles",
        "favourite_colours": "favourite_colours_and_styles",
        "favorite_colors": "favourite_colours_and_styles",
        "likes": "likes_and_dislikes",
        "dislikes": "likes_and_dislikes",
        "hobby": "hobbies",
        "interest": "personal_interests",
        "interests": "personal_interests",
        "websites": "preferred_websites_and_apps",
        "apps": "preferred_websites_and_apps",
        "communication": "communication_preferences",
        "working_habit": "working_habits",
        "technical": "technical_preferences",
        "technologies": "technical_preferences",
        "business_goal": "business_goals",
        "ambitions": "long_term_ambitions",
        "requirement": "project_requirements",
        "priorities": "project_priorities",
        "budget": "budget_preferences",
        "working_method": "preferred_working_methods",
        "evaluation": "evaluation_and_feedback_style",
        "feedback": "evaluation_and_feedback_style",
        "creative": "creative_preferences",
    }
    canonical = aliases.get(key, key)
    all_labels = {
        **KNOWLEDGE_CATEGORIES,
        "preferred_websites_and_apps": "Preferred Websites & Apps",
        "creative_preferences": "Creative Preferences",
        "project_priorities": "Project Priorities",
        "long_term_ambitions": "Long-Term Ambitions",
        "evaluation_and_feedback_style": "Evaluation & Feedback Style",
    }
    if canonical not in all_labels:
        canonical = "general"
    label = all_labels[canonical]
    if canonical in ("design_preferences", "favourite_colours_and_styles", "creative_preferences", "preferred_websites_and_apps"):
        return canonical, "design_preference", label
    if canonical == "project_requirements":
        return canonical, "original_statement", label
    return canonical, "inferred_information", label


def map_freelancer_category(category: str) -> tuple[str, str]:
    """Return (canonical_knowledge_category, db_memory_category) for freelancer_ai_memory."""
    key = re.sub(r"[^a-z0-9]+", "_", (category or "").strip().lower()).strip("_")
    aliases = {
        "skills": "skills_and_technologies",
        "technologies": "skills_and_technologies",
        "portfolio": "portfolio_and_completed_work",
        "design": "design_and_dev_choices",
        "development": "design_and_dev_choices",
        "habits": "working_habits",
        "communication": "communication_preferences",
        "estimates": "project_estimates",
        "availability": "availability_and_schedule",
        "schedule": "availability_and_schedule",
        "strengths": "strengths_and_interests",
        "feedback": "feedback_and_decisions",
        "categories": "preferred_project_categories",
    }
    canonical = aliases.get(key, key)
    if canonical in ("project_estimates", "design_and_dev_choices", "portfolio_and_completed_work"):
        return canonical, "project_context"
    if canonical == "feedback_and_decisions":
        return canonical, "approved_plan"
    return canonical if canonical in FREELANCER_DISCOVERY_CATEGORIES else "personal_preference", "personal_preference"


def to_phase16_category(raw_category: str | None, content: str = "", owner_role: str = "client") -> tuple[str, str]:
    """Map legacy or freeform memory categories into the 10 canonical Phase 16 categories."""
    key = re.sub(r"[^a-z0-9]+", "_", (raw_category or "").strip().lower()).strip("_")
    direct_map = {
        "personal_preferences": "personal_preferences",
        "personal_preference": "personal_preferences",
        "favourite_colours_and_styles": "personal_preferences",
        "creative_preferences": "personal_preferences",
        "preferred_websites_and_apps": "personal_preferences",
        "professional_skills": "professional_skills",
        "skills_and_technologies": "professional_skills",
        "portfolio_and_completed_work": "professional_skills",
        "strengths_and_interests": "professional_skills",
        "interests": "interests",
        "personal_interests": "interests",
        "hobbies": "interests",
        "professional_interests": "interests",
        "communication_style": "communication_style",
        "communication_preferences": "communication_style",
        "working_style": "working_style",
        "working_habits": "working_style",
        "preferred_working_methods": "working_style",
        "availability_and_schedule": "working_style",
        "technical_preferences": "technical_preferences",
        "design_and_dev_choices": "technical_preferences",
        "project_preferences": "project_preferences",
        "design_preferences": "project_preferences",
        "business_goals": "project_preferences",
        "budget_preferences": "project_preferences",
        "project_priorities": "project_preferences",
        "project_requirements": "project_preferences",
        "project_estimates": "project_preferences",
        "preferred_project_categories": "project_preferences",
        "long_term_ambitions": "project_preferences",
        "project_context": "project_preferences",
        "original_statement": "project_preferences",
        "decision_history": "decision_history",
        "approved_plan": "decision_history",
        "approved_requirement": "decision_history",
        "confirmed_preference": "personal_preferences",
        "likes_and_dislikes": "likes_and_dislikes",
        "feedback_and_corrections": "feedback_and_corrections",
        "feedback_and_decisions": "feedback_and_corrections",
        "evaluation_and_feedback_style": "feedback_and_corrections",
    }
    if key in direct_map:
        cat = direct_map[key]
    else:
        low = (content or "").lower()
        if any(w in low for w in ("dislike", "hate", "avoid", "prefers ", "likes ")):
            cat = "likes_and_dislikes"
        elif any(w in low for w in ("concise", "detailed", "formal", "casual", "tone", "communicate", "email", "slack")):
            cat = "communication_style"
        elif any(w in low for w in ("react", "python", "fastapi", "typescript", "postgres", "docker", "stack")):
            cat = "technical_preferences" if owner_role == "client" else "professional_skills"
        elif any(w in low for w in ("dark", "light", "minimal", "dashboard", "design", "budget", "deadline")):
            cat = "project_preferences"
        elif any(w in low for w in ("approved", "rejected", "selected", "decision")):
            cat = "decision_history"
        else:
            cat = "personal_preferences"
    return cat, PERSONAL_MEMORY_CATEGORIES[cat]


def format_unified_memory_record(row: dict[str, Any], owner_role: str) -> dict[str, Any]:
    """Normalize a client_memory or freelancer_ai_memory row into the Phase 16 logical schema."""
    raw_cat = str(
        row.get("knowledge_category")
        or (row.get("structured_data") or {}).get("knowledge_category")
        or row.get("memory_type")
        or row.get("memory_category")
        or "personal_preferences"
    )
    content = str(row.get("content") or "")
    cat_key, cat_label = to_phase16_category(raw_cat, content, owner_role)
    sdata = row.get("structured_data") if isinstance(row.get("structured_data"), dict) else {}

    if owner_role == "client":
        owner_id = str(row.get("client_id") or "")
        is_confirmed = bool(row.get("is_confirmed"))
        shareable = bool(row.get("is_shareable_with_freelancer"))
        privacy = row.get("privacy_status") or ("project_shareable" if (is_confirmed and shareable) else "private")
    else:
        owner_id = str(row.get("freelancer_id") or "")
        is_confirmed = bool(row.get("is_freelancer_approved"))
        privacy = str(row.get("privacy_status") or sdata.get("privacy_status") or "private")
        if privacy not in ("private", "project_shareable"):
            privacy = "private"
        shareable = is_confirmed and privacy == "project_shareable"

    mem_status = str(row.get("memory_status") or "active")
    if mem_status == "rejected":
        conf_status = "rejected"
    elif is_confirmed:
        conf_status = "confirmed"
    else:
        conf_status = "unconfirmed"

    raw_scope = str(
        row.get("memory_scope")
        or sdata.get("memory_scope")
        or ("project_design" if (row.get("project_id") and not is_confirmed) else "permanent_personal")
    )
    conflict_id = row.get("conflict_with_memory_id") or sdata.get("conflict_with_memory_id")

    return {
        "id": str(row.get("id") or ""),
        "owner_user_id": owner_id,
        "owner_role": owner_role,
        "project_id": row.get("project_id"),
        "memory_category": cat_key,
        "memory_category_label": cat_label,
        "raw_category": raw_cat,
        "title": row.get("title") or cat_label,
        "memory_content": content,
        "content": content,
        "source_type": str(row.get("source_type") or sdata.get("source_type") or "conversation"),
        "source_conversation_id": row.get("source_conversation_id") or row.get("source_ai_conversation_id") or sdata.get("source_conversation_id"),
        "source_message_id": row.get("source_message_id") or sdata.get("source_message_id"),
        "evidence": str(row.get("evidence") or sdata.get("evidence") or ""),
        "confidence": float(row.get("confidence") if row.get("confidence") is not None else sdata.get("confidence", 0.7)),
        "confirmation_status": conf_status,
        "is_confirmed": is_confirmed,
        "privacy_status": privacy,
        "is_shareable": shareable,
        "memory_status": mem_status,
        "memory_scope": raw_scope,
        "requires_conflict_resolution": bool(conflict_id and not is_confirmed and mem_status not in ("rejected", "archived", "deleted")),
        "observation_count": int(row.get("observation_count") or sdata.get("observation_count") or 1),
        "conflict_with_memory_id": conflict_id,
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at") or row.get("created_at"),
        "last_observed_at": row.get("last_observed_at") or sdata.get("last_observed_at") or row.get("updated_at") or row.get("created_at"),
    }


def detect_memory_conflict(
    new_content: str,
    existing_memories: list[dict[str, Any]] | None,
) -> dict[str, Any] | None:
    """Detect whether a newly observed memory conflicts with an existing active memory."""
    if not existing_memories:
        return None
    low_new = normalize_memory_text(new_content)
    if not low_new:
        return None

    # 1. Check opposing attribute pairs (dark vs light, concise vs detailed, formal vs casual, minimal vs vibrant)
    for side_a, side_b, _axis in _CONFLICT_PAIRS:
        in_a = any(kw in low_new for kw in side_a)
        in_b = any(kw in low_new for kw in side_b)
        if in_a == in_b:
            continue
        target_opposite = side_b if in_a else side_a
        for mem in existing_memories:
            if not isinstance(mem, dict) or mem.get("memory_status") in ("rejected", "archived", "deleted") or mem.get("is_outdated"):
                continue
            low_ex = normalize_memory_text(str(mem.get("content") or ""))
            if any(kw in low_ex for kw in target_opposite):
                return mem

    # 2. Check prefers X vs dislikes X on the same subject token
    is_new_neg = any(w in low_new for w in ("dislike", "dislikes", "hate", "avoid", "reject"))
    is_new_pos = any(w in low_new for w in ("prefer", "prefers", "like", "likes", "love", "uses"))
    if is_new_neg != is_new_pos:
        new_subject_words = {
            w for w in re.findall(r"[a-z0-9]{4,}", low_new)
            if w not in {"prefer", "prefers", "dislike", "dislikes", "like", "likes", "love", "avoid", "reject", "that", "this", "with", "very"}
        }
        if new_subject_words:
            for mem in existing_memories:
                if not isinstance(mem, dict) or mem.get("memory_status") in ("rejected", "archived", "deleted") or mem.get("is_outdated"):
                    continue
                low_ex = normalize_memory_text(str(mem.get("content") or ""))
                ex_neg = any(w in low_ex for w in ("dislike", "dislikes", "hate", "avoid", "reject"))
                ex_pos = any(w in low_ex for w in ("prefer", "prefers", "like", "likes", "love", "uses"))
                if (is_new_neg and ex_pos) or (is_new_pos and ex_neg):
                    ex_words = set(re.findall(r"[a-z0-9]{4,}", low_ex))
                    if new_subject_words & ex_words:
                        return mem
    return None


async def safe_user_get(
    table: str,
    token: str,
    settings: Settings,
    params: dict[str, str],
    db_fn: Any = None,
) -> list[dict[str, Any]]:
    fn = db_fn or supabase_user_request
    try:
        rows = await fn("GET", table, token, settings, params=params)
        return rows if isinstance(rows, list) else []
    except HTTPException:
        return []


async def get_discovery_state(
    *,
    user_id: str,
    owner_role: str,
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> dict[str, Any]:
    """Load persisted discovery interview state with seamless fallback if migration 018 is pending."""
    fn = db_fn or supabase_user_request
    default_state: dict[str, Any] = {
        "user_id": user_id,
        "owner_role": owner_role,
        "status": "active",
        "answered_categories": [],
        "asked_questions": [],
        "last_question_category": None,
        "last_question_text": None,
    }
    try:
        rows = await fn(
            "GET",
            "ai_discovery_states",
            token,
            settings,
            params={"user_id": f"eq.{user_id}", "owner_role": f"eq.{owner_role}", "limit": "1"},
        )
        if isinstance(rows, list) and rows:
            row = rows[0]
            return {
                **default_state,
                **row,
                "answered_categories": list(row.get("answered_categories") or []),
                "asked_questions": list(row.get("asked_questions") or []),
            }
        return default_state
    except HTTPException:
        # Fallback to client_ai_twins.ai_preferences / freelancer_ai_assistants.working_preferences
        if owner_role == "client":
            rows = await safe_user_get(
                "client_ai_twins", token, settings, {"client_id": f"eq.{user_id}", "limit": "1"}, db_fn=fn
            )
            prefs = (rows[0].get("ai_preferences") or {}) if rows else {}
        else:
            rows = await safe_user_get(
                "freelancer_ai_assistants", token, settings, {"freelancer_id": f"eq.{user_id}", "limit": "1"}, db_fn=fn
            )
            prefs = (rows[0].get("working_preferences") or {}) if rows else {}
        stored = prefs.get("discovery_state") if isinstance(prefs, dict) else None
        if isinstance(stored, dict):
            return {
                **default_state,
                **stored,
                "answered_categories": list(stored.get("answered_categories") or []),
                "asked_questions": list(stored.get("asked_questions") or []),
            }
        return default_state


async def save_discovery_state(
    *,
    user_id: str,
    owner_role: str,
    state: dict[str, Any],
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> dict[str, Any]:
    """Persist discovery interview state using ai_discovery_states or legacy preferences fallback."""
    fn = db_fn or supabase_user_request
    clean_state = {
        "user_id": user_id,
        "owner_role": owner_role,
        "status": state.get("status", "active") if state.get("status") in ("active", "paused", "stopped") else "active",
        "answered_categories": list(dict.fromkeys(str(c) for c in (state.get("answered_categories") or []) if c))[:30],
        "asked_questions": list(state.get("asked_questions") or [])[-30:],
        "last_question_category": state.get("last_question_category"),
        "last_question_text": (str(state["last_question_text"])[:500] if state.get("last_question_text") else None),
    }
    try:
        rows = await fn(
            "POST",
            "ai_discovery_states",
            token,
            settings,
            params={"on_conflict": "user_id,owner_role"},
            json_body=clean_state,
            prefer="resolution=merge-duplicates,return=representation",
        )
        if isinstance(rows, list) and rows:
            return rows[0]
        return clean_state
    except HTTPException:
        # Fallback to existing client_ai_twins / freelancer_ai_assistants tables
        try:
            if owner_role == "client":
                existing = await safe_user_get(
                    "client_ai_twins", token, settings, {"client_id": f"eq.{user_id}", "limit": "1"}, db_fn=fn
                )
                prev_prefs = dict((existing[0].get("ai_preferences") or {}) if existing else {})
                prev_prefs["discovery_state"] = {
                    k: clean_state[k]
                    for k in ("status", "answered_categories", "asked_questions", "last_question_category", "last_question_text")
                }
                await fn(
                    "POST",
                    "client_ai_twins",
                    token,
                    settings,
                    params={"on_conflict": "client_id"},
                    json_body={"client_id": user_id, "ai_preferences": prev_prefs},
                    prefer="resolution=merge-duplicates,return=minimal",
                )
            else:
                existing = await safe_user_get(
                    "freelancer_ai_assistants", token, settings, {"freelancer_id": f"eq.{user_id}", "limit": "1"}, db_fn=fn
                )
                prev_prefs = dict((existing[0].get("working_preferences") or {}) if existing else {})
                prev_prefs["discovery_state"] = {
                    k: clean_state[k]
                    for k in ("status", "answered_categories", "asked_questions", "last_question_category", "last_question_text")
                }
                await fn(
                    "POST",
                    "freelancer_ai_assistants",
                    token,
                    settings,
                    params={"on_conflict": "freelancer_id"},
                    json_body={"freelancer_id": user_id, "working_preferences": prev_prefs},
                    prefer="resolution=merge-duplicates,return=minimal",
                )
        except HTTPException:
            pass
        return clean_state


async def record_learning_event(
    *,
    owner_user_id: str,
    owner_role: str,
    project_id: str | None,
    source_type: str,
    evidence: str,
    extracted_category: str,
    signal_polarity: str = "neutral",
    confidence: float = 0.65,
    source_conversation_id: str | None = None,
    source_message_id: str | None = None,
    memory_id: str | None = None,
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> None:
    fn = db_fn or supabase_user_request
    try:
        await fn(
            "POST",
            "ai_learning_events",
            token,
            settings,
            json_body={
                "owner_user_id": owner_user_id,
                "owner_role": owner_role,
                "project_id": project_id,
                "source_type": source_type[:80],
                "source_conversation_id": source_conversation_id,
                "source_message_id": source_message_id,
                "evidence": evidence[:1000],
                "extracted_category": extracted_category[:80],
                "signal_polarity": signal_polarity if signal_polarity in ("positive", "negative", "neutral") else "neutral",
                "confidence": round(max(0.0, min(1.0, confidence)), 3),
                "memory_id": memory_id,
            },
            prefer="return=minimal",
        )
    except HTTPException:
        pass


async def insert_client_memory(
    *,
    client_id: str,
    project_id: str | None,
    category: str,
    content: str,
    source_type: str = "text_message",
    evidence: str = "",
    confidence: float = 0.7,
    is_confirmed: bool = False,
    is_shareable_with_freelancer: bool = False,
    memory_scope: str | None = None,
    source_conversation_id: str | None = None,
    source_ai_conversation_id: str | None = None,
    source_message_id: str | None = None,
    existing_memories: list[dict[str, Any]] | None = None,
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> dict[str, Any] | None:
    """Deduplicate, validate privacy/safety, and persist a client memory with 020->019->018->001 fallback."""
    fn = db_fn or supabase_user_request
    clean_text = sanitize_untrusted_text(content, max_len=900)
    if len(clean_text) < 2 or is_sensitive_or_secret(clean_text):
        return None

    norm = normalize_memory_text(clean_text)
    if len(norm) < 3:
        return None

    now_iso = datetime.now(timezone.utc).isoformat()
    for mem in existing_memories or []:
        if not isinstance(mem, dict) or mem.get("memory_status") in ("rejected", "archived", "deleted"):
            continue
        existing_norm = normalize_memory_text(str(mem.get("content") or ""))
        if norm == existing_norm or (
            len(norm) >= 8 and len(existing_norm) >= 8 and (norm in existing_norm or existing_norm in norm)
        ):
            # Reinforce existing observation with updated timestamp, observation_count & confidence
            mid = str(mem.get("id") or "")
            if mid:
                new_conf = round(min(0.95, max(float(mem.get("confidence") or 0.7), confidence) + 0.04), 3)
                next_obs = int(mem.get("observation_count") or 1) + 1
                try:
                    await fn(
                        "PATCH",
                        "client_memory",
                        token,
                        settings,
                        params={"id": f"eq.{mid}", "client_id": f"eq.{client_id}"},
                        json_body={
                            "confidence": new_conf,
                            "observation_count": next_obs,
                            "last_observed_at": now_iso,
                        },
                        prefer="return=minimal",
                    )
                except HTTPException:
                    try:
                        await fn(
                            "PATCH",
                            "client_memory",
                            token,
                            settings,
                            params={"id": f"eq.{mid}", "client_id": f"eq.{client_id}"},
                            json_body={"confidence": new_conf, "last_observed_at": now_iso},
                            prefer="return=minimal",
                        )
                    except HTTPException:
                        pass
                await record_learning_event(
                    owner_user_id=client_id,
                    owner_role="client",
                    project_id=project_id,
                    source_type=source_type,
                    evidence=f"Reinforced existing memory: {evidence or clean_text}",
                    extracted_category=str(mem.get("knowledge_category") or category),
                    signal_polarity="positive",
                    confidence=new_conf,
                    source_conversation_id=source_conversation_id or source_ai_conversation_id,
                    source_message_id=source_message_id,
                    memory_id=mid,
                    token=token,
                    settings=settings,
                    db_fn=fn,
                )
            return None

    conflicting_mem = detect_memory_conflict(clean_text, existing_memories)
    conflict_id = str(conflicting_mem.get("id")) if conflicting_mem and conflicting_mem.get("id") else None
    if conflicting_mem:
        is_confirmed = False
        is_shareable_with_freelancer = False
        conflict_note = f"Conflicts with existing memory ({str(conflicting_mem.get('content') or '')[:120]}) — awaiting owner confirmation."
        evidence = f"{evidence} | {conflict_note}" if evidence else conflict_note

    canonical_cat, db_type, label = map_client_category(category)
    formatted_content = (
        clean_text if clean_text.startswith("[") else f"[{label}] {clean_text}"
    )[:1000]
    safe_source = (
        source_type
        if source_type in ("text_message", "voice_transcript", "design_reference", "external_enquiry", "approval")
        else "text_message"
    )

    resolved_scope = memory_scope or (
        "project_design"
        if (project_id and not is_confirmed and ("design" in canonical_cat or "colour" in canonical_cat or "design" in source_type))
        else ("temporary_project" if (project_id and not is_confirmed) else "permanent_personal")
    )
    if resolved_scope not in ("temporary_project", "permanent_personal", "project_design"):
        resolved_scope = "permanent_personal"

    extended_body: dict[str, Any] = {
        "project_id": project_id,
        "client_id": client_id,
        "memory_type": db_type,
        "source_type": safe_source,
        "source_message_id": source_message_id,
        "content": formatted_content,
        "is_confirmed": is_confirmed,
        "is_shareable_with_freelancer": bool(is_confirmed and is_shareable_with_freelancer),
        "knowledge_category": canonical_cat,
        "source_conversation_id": source_conversation_id,
        "source_ai_conversation_id": source_ai_conversation_id,
        "evidence": evidence[:1000],
        "confidence": round(max(0.0, min(1.0, confidence)), 3),
        "privacy_status": "project_shareable" if (is_confirmed and is_shareable_with_freelancer) else "private",
        "memory_status": "active",
        "memory_scope": resolved_scope,
        "last_observed_at": now_iso,
    }
    if conflict_id:
        extended_body["conflict_with_memory_id"] = conflict_id

    created_row: dict[str, Any] | None = None
    try:
        rows = await fn(
            "POST",
            "client_memory",
            token,
            settings,
            json_body=extended_body,
            prefer="return=representation",
        )
        created_row = rows[0] if isinstance(rows, list) and rows else None
    except HTTPException:
        # Fallback if migration 020/019 columns aren't applied yet
        fallback_body = {
            k: v
            for k, v in extended_body.items()
            if k not in ("memory_scope", "conflict_with_memory_id", "observation_count")
        }
        try:
            rows = await fn(
                "POST",
                "client_memory",
                token,
                settings,
                json_body=fallback_body,
                prefer="return=representation",
            )
            created_row = rows[0] if isinstance(rows, list) and rows else None
        except HTTPException:
            if project_id:
                core_body = {
                    "project_id": project_id,
                    "client_id": client_id,
                    "memory_type": db_type,
                    "source_type": safe_source,
                    "source_message_id": source_message_id,
                    "content": formatted_content,
                    "is_confirmed": is_confirmed,
                    "is_shareable_with_freelancer": bool(is_confirmed and is_shareable_with_freelancer),
                }
                try:
                    rows = await fn(
                        "POST",
                        "client_memory",
                        token,
                        settings,
                        json_body=core_body,
                        prefer="return=representation",
                    )
                    created_row = rows[0] if isinstance(rows, list) and rows else None
                except HTTPException:
                    created_row = None

    if created_row and created_row.get("id") and project_id:
        try:
            await fn(
                "POST",
                "client_ai_fact_history",
                token,
                settings,
                json_body={
                    "memory_id": created_row["id"],
                    "client_id": client_id,
                    "project_id": project_id,
                    "fact_category": canonical_cat,
                    "previous_value": None,
                    "new_value": formatted_content,
                    "confirmation_status": "confirmed" if is_confirmed else "unconfirmed",
                    "changed_by": client_id,
                },
                prefer="return=minimal",
            )
        except HTTPException:
            pass

    await record_learning_event(
        owner_user_id=client_id,
        owner_role="client",
        project_id=project_id,
        source_type=safe_source,
        evidence=evidence or formatted_content,
        extracted_category=canonical_cat,
        signal_polarity="negative" if "dislike" in norm or "avoid" in norm else "positive",
        confidence=confidence,
        source_conversation_id=source_conversation_id or source_ai_conversation_id,
        source_message_id=source_message_id,
        memory_id=str(created_row["id"]) if created_row and created_row.get("id") else None,
        token=token,
        settings=settings,
        db_fn=fn,
    )
    return created_row


async def insert_freelancer_memory(
    *,
    freelancer_id: str,
    project_id: str | None,
    category: str,
    title: str,
    content: str,
    source_type: str = "conversation",
    evidence: str = "",
    confidence: float = 0.7,
    is_approved: bool = False,
    privacy_status: str = "private",
    memory_scope: str | None = None,
    source_conversation_id: str | None = None,
    source_message_id: str | None = None,
    existing_memories: list[dict[str, Any]] | None = None,
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> dict[str, Any] | None:
    """Persist a freelancer personal/project memory into freelancer_ai_memory (private by default)."""
    fn = db_fn or supabase_user_request
    clean_text = sanitize_untrusted_text(content, max_len=1200)
    if len(clean_text) < 2 or is_sensitive_or_secret(clean_text):
        return None
    norm = normalize_memory_text(clean_text)
    now_iso = datetime.now(timezone.utc).isoformat()
    safe_privacy = "project_shareable" if (is_approved and privacy_status == "project_shareable") else "private"

    for mem in existing_memories or []:
        if not isinstance(mem, dict) or mem.get("is_outdated") or mem.get("memory_status") in ("rejected", "archived", "deleted"):
            continue
        existing_norm = normalize_memory_text(str(mem.get("content") or ""))
        if norm == existing_norm or (
            len(norm) >= 8 and len(existing_norm) >= 8 and (norm in existing_norm or existing_norm in norm)
        ):
            mid = str(mem.get("id") or "")
            if mid:
                new_conf = round(min(0.95, max(float(mem.get("confidence") or 0.7), confidence) + 0.04), 3)
                prev_sd = dict(mem.get("structured_data") or {}) if isinstance(mem.get("structured_data"), dict) else {}
                prev_sd["observation_count"] = int(prev_sd.get("observation_count") or 1) + 1
                prev_sd["last_observed_at"] = now_iso
                try:
                    await fn(
                        "PATCH",
                        "freelancer_ai_memory",
                        token,
                        settings,
                        params={"id": f"eq.{mid}", "freelancer_id": f"eq.{freelancer_id}"},
                        json_body={
                            "confidence": new_conf,
                            "last_observed_at": now_iso,
                            "structured_data": prev_sd,
                        },
                        prefer="return=minimal",
                    )
                except HTTPException:
                    pass
                await record_learning_event(
                    owner_user_id=freelancer_id,
                    owner_role="freelancer",
                    project_id=project_id,
                    source_type=source_type,
                    evidence=f"Reinforced existing memory: {evidence or clean_text}",
                    extracted_category=str(mem.get("knowledge_category") or category),
                    signal_polarity="positive",
                    confidence=new_conf,
                    source_conversation_id=source_conversation_id,
                    source_message_id=source_message_id,
                    memory_id=mid,
                    token=token,
                    settings=settings,
                    db_fn=fn,
                )
            return None

    conflicting_mem = detect_memory_conflict(clean_text, existing_memories)
    conflict_id = str(conflicting_mem.get("id")) if conflicting_mem and conflicting_mem.get("id") else None
    if conflicting_mem:
        is_approved = False
        safe_privacy = "private"
        conflict_note = f"Conflicts with existing memory ({str(conflicting_mem.get('content') or '')[:120]}) — awaiting owner confirmation."
        evidence = f"{evidence} | {conflict_note}" if evidence else conflict_note

    canonical_cat, db_cat = map_freelancer_category(category)
    resolved_scope = memory_scope or (
        "project_design" if (project_id and not is_approved) else ("general_habit" if is_approved else "temporary_project")
    )
    if resolved_scope not in ("temporary_project", "permanent_personal", "project_design", "general_habit"):
        resolved_scope = "permanent_personal"

    structured_meta = {
        "knowledge_category": canonical_cat,
        "source_type": source_type,
        "evidence": evidence[:600],
        "confidence": round(max(0.0, min(1.0, confidence)), 3),
        "privacy_status": safe_privacy,
        "memory_scope": resolved_scope,
        "observation_count": 1,
        "conflict_with_memory_id": conflict_id,
        "source_conversation_id": source_conversation_id,
        "source_message_id": source_message_id,
        "last_observed_at": now_iso,
    }
    extended_body: dict[str, Any] = {
        "freelancer_id": freelancer_id,
        "project_id": project_id,
        "memory_category": db_cat,
        "title": sanitize_untrusted_text(title or canonical_cat.replace("_", " ").title(), 180) or "Preference",
        "content": clean_text,
        "structured_data": structured_meta,
        "is_freelancer_approved": is_approved,
        "is_outdated": False,
        "knowledge_category": canonical_cat,
        "source_type": source_type[:80],
        "source_conversation_id": source_conversation_id,
        "source_message_id": source_message_id,
        "evidence": evidence[:1000],
        "confidence": round(max(0.0, min(1.0, confidence)), 3),
        "memory_status": "active",
        "memory_scope": resolved_scope,
        "last_observed_at": now_iso,
        "privacy_status": safe_privacy,
        "confirmation_status": "confirmed" if is_approved else "unconfirmed",
    }
    if conflict_id:
        extended_body["conflict_with_memory_id"] = conflict_id

    created_row: dict[str, Any] | None = None
    try:
        rows = await fn(
            "POST",
            "freelancer_ai_memory",
            token,
            settings,
            json_body=extended_body,
            prefer="return=representation",
        )
        created_row = rows[0] if isinstance(rows, list) and rows else None
    except HTTPException:
        # Fallback to migration 019/018 columns if 020/019 columns aren't applied yet
        m018_body = {
            k: v
            for k, v in extended_body.items()
            if k not in ("memory_scope", "privacy_status", "confirmation_status", "conflict_with_memory_id", "observation_count")
        }
        try:
            rows = await fn(
                "POST",
                "freelancer_ai_memory",
                token,
                settings,
                json_body=m018_body,
                prefer="return=representation",
            )
            created_row = rows[0] if isinstance(rows, list) and rows else None
        except HTTPException:
            core_body = {
                "freelancer_id": freelancer_id,
                "project_id": project_id,
                "memory_category": db_cat,
                "title": extended_body["title"],
                "content": clean_text,
                "structured_data": structured_meta,
                "is_freelancer_approved": is_approved,
                "is_outdated": False,
            }
            try:
                rows = await fn(
                    "POST",
                    "freelancer_ai_memory",
                    token,
                    settings,
                    json_body=core_body,
                    prefer="return=representation",
                )
                created_row = rows[0] if isinstance(rows, list) and rows else None
            except HTTPException:
                created_row = None

    await record_learning_event(
        owner_user_id=freelancer_id,
        owner_role="freelancer",
        project_id=project_id,
        source_type=source_type,
        evidence=evidence or clean_text,
        extracted_category=canonical_cat,
        signal_polarity="negative" if "dislike" in norm or "avoid" in norm else "positive",
        confidence=confidence,
        source_conversation_id=source_conversation_id,
        source_message_id=source_message_id,
        memory_id=str(created_row["id"]) if created_row and created_row.get("id") else None,
        token=token,
        settings=settings,
        db_fn=fn,
    )
    return created_row


_PREF_PATTERNS: list[tuple[re.Pattern[str], str, str, float]] = [
    (re.compile(r"\b(?:i\s+)?(?:don'?t|do\s+not)\s+like\s+([^.!?\n]{3,140})", re.IGNORECASE), "likes_and_dislikes", "Dislikes {val}", 0.85),
    (re.compile(r"\b(?:i\s+)?(?:dislike|hate|avoid|can'?t\s+stand)\s+([^.!?\n]{3,140})", re.IGNORECASE), "likes_and_dislikes", "Dislikes {val}", 0.85),
    (re.compile(r"\b(?:i\s+)?(?:normally\s+prefer|usually\s+prefer|prefer|love|really\s+like|like)\s+([^.!?\n]{3,140})", re.IGNORECASE), "likes_and_dislikes", "Prefers {val}", 0.82),
    (re.compile(r"\bi\s+(?:normally\s+|usually\s+)?(?:use|work\s+with|specialize\s+in|focus\s+on)\s+([^.!?\n]{3,140})", re.IGNORECASE), "technical_preferences", "Uses {val}", 0.84),
    (re.compile(r"\bmy\s+favou?rite\s+(colou?r|style|theme|design|app|website|tool|tech|language)s?\s+(?:is|are)\s+([^.!?\n]{2,120})", re.IGNORECASE), "favourite_colours_and_styles", "Favourite {grp1}: {grp2}", 0.88),
    (re.compile(r"\bmy\s+(?:hobby|hobbies|interest|interests)\s+(?:is|are|include)\s+([^.!?\n]{3,140})", re.IGNORECASE), "hobbies", "Interests/hobbies: {val}", 0.85),
    (re.compile(r"\bmy\s+(?:business\s+)?goal\s+(?:is|are)\s+([^.!?\n]{3,160})", re.IGNORECASE), "business_goals", "Business goal: {val}", 0.84),
    (re.compile(r"\bmy\s+budget\s+(?:is|range\s+is|limit\s+is)\s+([^.!?\n]{2,100})", re.IGNORECASE), "budget_preferences", "Budget preference: {val}", 0.85),
    (re.compile(r"\bi\s+(?:usually\s+work|prefer\s+(?:working|communicating|updates))\s+([^.!?\n]{3,140})", re.IGNORECASE), "working_habits", "Working/communication preference: {val}", 0.80),
    (re.compile(r"\b(?:please\s+)?(?:keep\s+(?:responses?|explanations?|answers?)\s+(concise|short|brief|detailed|in-depth))\b", re.IGNORECASE), "communication_preferences", "Prefers {val} responses", 0.86),
    (re.compile(r"\bmake\s+(?:it|the\s+design|the\s+layout|the\s+ui)\s+more\s+([A-Za-z0-9 \-]{3,60})", re.IGNORECASE), "design_preferences", "Design direction: make UI more {val}", 0.78),
    (re.compile(r"\buse\s+the\s+same\s+(theme|layout|style|colours?|colors?|design)\s+as\s+([^.!?\n]{3,100})", re.IGNORECASE), "design_preferences", "Reference {grp1} preference: reuse from {grp2}", 0.80),
    (re.compile(r"\b(?:actually|correction|update)\s*[,:]?\s*i\s+(?:prefer|like|use|want)\s+([^.!?\n]{3,140})", re.IGNORECASE), "feedback_and_corrections", "Correction: prefers {val}", 0.88),
]


def extract_deterministic_signals(text: str, owner_role: str = "client") -> list[dict[str, Any]]:
    """Fast, deterministic extraction of explicit likes, dislikes, preferences, and habits."""
    clean = (text or "").strip()
    if not clean or is_sensitive_or_secret(clean):
        return []
    # Skip questions like "Do you know what I like?"
    if clean.endswith("?") and len(clean) < 90:
        return []

    signals: list[dict[str, Any]] = []
    seen_norms: set[str] = set()
    for pattern, default_cat, template, conf in _PREF_PATTERNS:
        for match in pattern.finditer(clean):
            groups = match.groups()
            if len(groups) == 2:
                val_raw = f"{groups[0]} {groups[1]}".strip()
                phrase = template.format(grp1=groups[0].strip().lower(), grp2=groups[1].strip())
            else:
                val_raw = groups[0].strip()
                # Filter out non-preference conversational phrases like "like to ask" / "prefer to check"
                if re.match(r"^(?:to\s+(?:know|ask|check|see|confirm|thank)|that\s+you)\b", val_raw, re.IGNORECASE):
                    continue
                phrase = template.format(val=val_raw)

            cat = default_cat
            low = phrase.lower()
            if any(w in low for w in ("colour", "color", "theme", "bright", "dark", "light", "palette")):
                cat = "favourite_colours_and_styles" if owner_role == "client" else "design_and_dev_choices"
            elif any(w in low for w in ("design", "interface", "layout", "ui", "ux", "minimal", "clean", "professional")):
                cat = "design_preferences" if owner_role == "client" else "design_and_dev_choices"
            elif any(w in low for w in ("react", "python", "fastapi", "postgres", "typescript", "stack", "api", "docker")):
                cat = "technical_preferences" if owner_role == "client" else "skills_and_technologies"
            elif any(w in low for w in ("communicate", "slack", "email", "call", "meeting", "async", "update", "concise", "short response", "brief", "detailed", "formal", "casual", "tone")):
                cat = "communication_preferences"
            elif any(w in low for w in ("schedule", "available", "hours", "morning", "evening", "weekend")):
                cat = "availability_and_schedule" if owner_role == "freelancer" else "working_habits"

            norm = normalize_memory_text(phrase)
            if norm not in seen_norms and len(norm) >= 5:
                seen_norms.add(norm)
                signals.append({"category": cat, "content": phrase, "confidence": conf})
    return signals


async def extract_signals_with_llm(
    *,
    text: str,
    owner_role: str,
    settings: Settings,
) -> list[dict[str, Any]]:
    """Use Qwen3:4B when reachable to extract nuanced preferences from human chat messages."""
    clean = sanitize_untrusted_text(text, max_len=1500)
    if len(clean) < 6 or is_sensitive_or_secret(clean):
        return []
    categories = CLIENT_DISCOVERY_CATEGORIES if owner_role == "client" else FREELANCER_DISCOVERY_CATEGORIES
    system_prompt = (
        f"Extract ONLY explicit or strongly implied personal preferences, likes, dislikes, habits, goals, "
        f"or working methods stated by the {owner_role} in the message below. "
        "Do NOT invent facts. If none are present, return {\"signals\": []}.\n"
        f"Allowed categories: {', '.join(categories)}.\n"
        'Respond ONLY with JSON: {"signals": [{"category": string, "content": string, "confidence": number}]}'
    )
    res = await get_ai_provider(settings).chat(
        system_prompt=system_prompt,
        messages=[{"role": "user", "content": clean}],
        timeout_seconds=12.0,
        temperature=0.2,
        response_format="json",
        think=False,
    )
    if not res.available or not res.content:
        return []
    try:
        parsed = json.loads(strip_thinking_blocks(res.content))
    except json.JSONDecodeError:
        return []
    raw_signals = parsed.get("signals") if isinstance(parsed, dict) else None
    if not isinstance(raw_signals, list):
        return []
    out: list[dict[str, Any]] = []
    for item in raw_signals[:4]:
        if not isinstance(item, dict):
            continue
        content = str(item.get("content") or "").strip()
        if len(content) >= 3 and not is_sensitive_or_secret(content):
            try:
                conf = float(item.get("confidence", 0.72))
            except (TypeError, ValueError):
                conf = 0.72
            out.append(
                {
                    "category": str(item.get("category") or "general"),
                    "content": content[:300],
                    "confidence": max(0.3, min(0.95, conf)),
                }
            )
    return out


async def analyze_human_chat_for_owner(
    *,
    sender_role: str,
    sender_id: str,
    project_id: str,
    conversation_id: str,
    message_id: str | None,
    content: str,
    token: str,
    settings: Settings,
    use_llm: bool = True,
    db_fn: Any = None,
) -> list[dict[str, Any]]:
    """Analyze a human-to-human chat message and attribute learned knowledge strictly to its author.

    - Client messages -> Client AI Twin memory ONLY (never freelancer opinions).
    - Freelancer messages -> Freelancer AI Assistant memory ONLY (never saved as client preferences).
    """
    fn = db_fn or supabase_user_request
    if sender_role not in ("client", "freelancer"):
        return []

    det_signals = extract_deterministic_signals(content, owner_role=sender_role)
    llm_signals: list[dict[str, Any]] = []
    if use_llm:
        llm_signals = await extract_signals_with_llm(text=content, owner_role=sender_role, settings=settings)

    merged: list[dict[str, Any]] = []
    seen_norms: set[str] = set()
    for sig in [*det_signals, *llm_signals]:
        norm = normalize_memory_text(sig["content"])
        if norm and norm not in seen_norms:
            seen_norms.add(norm)
            merged.append(sig)

    if not merged:
        return []

    saved: list[dict[str, Any]] = []
    evidence = f"Human chat message: \"{sanitize_untrusted_text(content, 240)}\""

    if sender_role == "client":
        existing = await safe_user_get(
            "client_memory", token, settings, {"client_id": f"eq.{sender_id}", "limit": "100"}, db_fn=fn
        )
        for sig in merged[:4]:
            row = await insert_client_memory(
                client_id=sender_id,
                project_id=project_id,
                category=sig["category"],
                content=sig["content"],
                source_type="text_message",
                evidence=evidence,
                confidence=sig["confidence"],
                is_confirmed=False,
                is_shareable_with_freelancer=False,
                source_conversation_id=conversation_id,
                source_message_id=message_id,
                existing_memories=existing,
                token=token,
                settings=settings,
                db_fn=fn,
            )
            if row:
                existing.insert(0, row)
                saved.append(row)
    else:
        existing = await safe_user_get(
            "freelancer_ai_memory", token, settings, {"freelancer_id": f"eq.{sender_id}", "limit": "100"}, db_fn=fn
        )
        for sig in merged[:4]:
            row = await insert_freelancer_memory(
                freelancer_id=sender_id,
                project_id=project_id,
                category=sig["category"],
                title=sig["category"].replace("_", " ").title(),
                content=sig["content"],
                source_type="human_chat",
                evidence=evidence,
                confidence=sig["confidence"],
                is_approved=False,
                source_conversation_id=conversation_id,
                source_message_id=message_id,
                existing_memories=existing,
                token=token,
                settings=settings,
                db_fn=fn,
            )
            if row:
                existing.insert(0, row)
                saved.append(row)

    return saved


def _extract_traits(text: str) -> list[str]:
    low = (text or "").lower()
    found: list[str] = []
    for trait, kws in _STYLE_TRAIT_KEYWORDS.items():
        if any(kw in low for kw in kws):
            found.append(trait)
    return found


async def record_selection_or_decision_feedback(
    *,
    client_id: str,
    project_id: str,
    source_type: str,
    decision: str,
    item_title: str,
    item_description: str = "",
    style_tags: list[str] | None = None,
    reason: str = "",
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> dict[str, Any]:
    """Learn from design selections, rejections, and proposal/suggestion approvals & detect patterns."""
    fn = db_fn or supabase_user_request
    is_positive = decision in ("selected", "approved", "accepted", "shortlisted", "bookmarked")
    is_negative = decision in ("rejected", "declined", "changes_requested")
    combined_text = " ".join([item_title, item_description, " ".join(style_tags or []), reason])
    traits = _extract_traits(combined_text)

    summary_verb = "Selected/approved" if is_positive else ("Rejected" if is_negative else "Reviewed")
    evidence_text = f"{summary_verb} '{sanitize_untrusted_text(item_title, 120)}'" + (
        f" — {sanitize_untrusted_text(reason, 180)}" if reason.strip() else ""
    )

    existing_memories = await safe_user_get(
        "client_memory", token, settings, {"client_id": f"eq.{client_id}", "limit": "100"}, db_fn=fn
    )

    # Record tentative single-item evidence (does not assume all future projects must copy one selection)
    item_content = (
        f"{summary_verb} {item_title}"
        + (f" ({', '.join(traits)})" if traits else "")
        + " as project-specific feedback"
    )
    created = await insert_client_memory(
        client_id=client_id,
        project_id=project_id,
        category="design_preferences" if "design" in source_type or traits else "evaluation_and_feedback_style",
        content=item_content,
        source_type="design_reference" if "design" in source_type else "approval",
        evidence=evidence_text,
        confidence=0.58,
        is_confirmed=False,
        is_shareable_with_freelancer=False,
        existing_memories=existing_memories,
        token=token,
        settings=settings,
        db_fn=fn,
    )
    if created:
        existing_memories.insert(0, created)

    # Detect repeated behavioural patterns across prior events + existing memories
    events = await safe_user_get(
        "ai_learning_events",
        token,
        settings,
        {"owner_user_id": f"eq.{client_id}", "owner_role": "eq.client", "order": "created_at.desc", "limit": "40"},
        db_fn=fn,
    )
    polarity_needed = "positive" if is_positive else "negative"
    pattern_created: dict[str, Any] | None = None

    for trait in traits[:3]:
        prior_matches = 0
        for ev in events:
            if ev.get("signal_polarity") == polarity_needed and trait in str(ev.get("evidence") or "").lower():
                prior_matches += 1
        for mem in existing_memories:
            m_txt = str(mem.get("content") or "").lower()
            if (is_positive and ("selected" in m_txt or "approved" in m_txt or "prefers" in m_txt)) or (
                is_negative and ("rejected" in m_txt or "dislike" in m_txt)
            ):
                if trait in m_txt:
                    prior_matches += 1

        if prior_matches >= 2:
            pattern_content = (
                f"Repeatedly selects {trait} designs across multiple choices"
                if is_positive
                else f"Repeatedly rejects {trait} options/layouts across multiple choices"
            )
            pattern_created = await insert_client_memory(
                client_id=client_id,
                project_id=project_id,
                category="design_preferences" if is_positive else "likes_and_dislikes",
                content=pattern_content,
                source_type="design_reference" if "design" in source_type else "approval",
                evidence=f"Pattern detected across {prior_matches} client decisions (latest: {evidence_text})",
                confidence=0.78,
                is_confirmed=False,
                is_shareable_with_freelancer=False,
                existing_memories=existing_memories,
                token=token,
                settings=settings,
                db_fn=fn,
            )
            if pattern_created:
                break

    return {"recorded": created, "pattern_detected": pattern_created, "traits": traits}


async def fetch_authorized_shareable_client_memories(
    *,
    project_id: str,
    client_id: str,
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> list[dict[str, Any]]:
    """Load ONLY confirmed + freelancer-shareable client memories for authorized offline AI replies.

    Because client_memory RLS restricts direct SELECT to `client_id = auth.uid()`, an accepted
    freelancer querying Client AI Twin while the client is offline requires a backend-verified
    server query (when service credentials are configured) strictly filtered to:
    `is_confirmed = true` AND `is_shareable_with_freelancer = true` AND `memory_status != rejected/deleted`.
    """
    fn = db_fn or supabase_user_request
    rows: list[dict[str, Any]] = []
    params = {
        "client_id": f"eq.{client_id}",
        "is_confirmed": "eq.true",
        "is_shareable_with_freelancer": "eq.true",
        "order": "updated_at.desc",
        "limit": "40",
    }
    if settings.effective_secret_key and settings.is_supabase_configured:
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(
                    f"{settings.supabase_url.rstrip('/')}/rest/v1/client_memory",
                    headers=get_supabase_service_headers(settings),
                    params=params,
                )
                if resp.status_code == 200 and isinstance(resp.json(), list):
                    rows = resp.json()
        except httpx.HTTPError:
            rows = []

    if not rows:
        rows = await safe_user_get(
            "client_memory",
            token,
            settings,
            {
                "project_id": f"eq.{project_id}",
                "is_confirmed": "eq.true",
                "is_shareable_with_freelancer": "eq.true",
            },
            db_fn=fn,
        )

    # Filter strictly in Python too (defense-in-depth against private/unconfirmed leaks)
    return [
        m
        for m in rows
        if isinstance(m, dict)
        and m.get("is_confirmed") is True
        and m.get("is_shareable_with_freelancer") is True
        and m.get("memory_status", "active") == "active"
        and (not m.get("client_id") or str(m.get("client_id")) == client_id)
        and (m.get("project_id") is None or str(m.get("project_id")) == project_id)
    ]


def build_discovery_progress_summary(
    *,
    memories: list[dict[str, Any]],
    discovery_state: dict[str, Any],
    owner_role: str = "client",
) -> dict[str, Any]:
    """Compute missing categories, answered categories, and learned summary grouped by category."""
    all_cats = CLIENT_DISCOVERY_CATEGORIES if owner_role == "client" else FREELANCER_DISCOVERY_CATEGORIES
    answered = set(str(c) for c in (discovery_state.get("answered_categories") or []) if c)
    grouped: dict[str, list[dict[str, Any]]] = {}

    for mem in memories:
        if not isinstance(mem, dict):
            continue
        if mem.get("memory_status") in ("rejected", "deleted") or mem.get("is_outdated"):
            continue
        cat = str(
            mem.get("knowledge_category")
            or (mem.get("structured_data") or {}).get("knowledge_category")
            or mem.get("memory_type")
            or mem.get("memory_category")
            or "general"
        )
        if owner_role == "client":
            cat, _, _ = map_client_category(cat)
        else:
            cat, _ = map_freelancer_category(cat)
        if cat in all_cats:
            answered.add(cat)
        grouped.setdefault(cat, []).append(mem)

    missing = [c for c in all_cats if c not in answered]
    total = len(all_cats)
    completed = total - len(missing)
    progress_pct = round((completed / total) * 100) if total else 0

    return {
        "status": discovery_state.get("status", "active"),
        "total_categories": total,
        "completed_categories_count": completed,
        "progress_percent": progress_pct,
        "answered_categories": [c for c in all_cats if c in answered],
        "missing_categories": missing,
        "asked_questions": list(discovery_state.get("asked_questions") or []),
        "last_question_category": discovery_state.get("last_question_category"),
        "last_question_text": discovery_state.get("last_question_text"),
        "grouped_memories": grouped,
    }


def _derive_profile_attributes(
    *,
    owner_role: str,
    memories: list[dict[str, Any]],
    existing_profile: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Synthesize confirmed & high-confidence behavioural attributes without inventing traits."""
    confirmed = [
        m
        for m in memories
        if isinstance(m, dict)
        and m.get("memory_status", "active") == "active"
        and not m.get("is_outdated")
        and (m.get("is_confirmed") is True or m.get("is_freelancer_approved") is True)
    ]
    pool = confirmed or [
        m
        for m in memories
        if isinstance(m, dict)
        and m.get("memory_status", "active") == "active"
        and not m.get("is_outdated")
        and float(m.get("confidence") or 0) >= 0.78
    ]
    blob = " ".join(str(m.get("content") or "") for m in pool).lower()

    response_length = str((existing_profile or {}).get("preferred_response_length") or "balanced")
    if any(k in blob for k in ("concise", "short response", "short professional", "brief")):
        response_length = "concise"
    elif any(k in blob for k in ("detailed", "in-depth", "thorough", "comprehensive")):
        response_length = "detailed"

    tone = str((existing_profile or {}).get("preferred_tone") or (existing_profile or {}).get("communication_style") or "balanced")
    if any(k in blob for k in ("formal", "executive", "professional")):
        tone = "professional"
    elif any(k in blob for k in ("casual", "friendly", "conversational")):
        tone = "casual"

    comm_style = str((existing_profile or {}).get("communication_style") or tone or "balanced")
    if response_length == "concise" and tone == "professional":
        comm_style = "concise_professional"
    elif response_length == "detailed" and tone == "professional":
        comm_style = "detailed_technical" if owner_role == "freelancer" else "detailed_analytical"
    elif response_length in ("concise", "detailed"):
        comm_style = f"{response_length}_{tone}"

    personal_prefs: list[str] = []
    tech_prefs: list[str] = []
    decision_notes: list[str] = []
    for m in confirmed[:20]:
        txt = str(m.get("content") or "").strip()
        if not txt:
            continue
        cat_key, _ = to_phase16_category(
            str(m.get("knowledge_category") or m.get("memory_type") or m.get("memory_category") or ""),
            txt,
            owner_role,
        )
        if cat_key in ("technical_preferences", "professional_skills"):
            tech_prefs.append(txt[:160])
        elif cat_key in ("decision_history", "feedback_and_corrections"):
            decision_notes.append(txt[:160])
        else:
            personal_prefs.append(txt[:160])

    return {
        "communication_style": comm_style,
        "preferred_response_length": response_length,
        "preferred_tone": tone,
        "confirmed_count": len(confirmed),
        "total_memories_count": len([m for m in memories if m.get("memory_status", "active") == "active" and not m.get("is_outdated")]),
        "personal_preferences": {"highlights": personal_prefs[:10], "technical": tech_prefs[:10]},
        "decision_patterns": {"recent_decisions": decision_notes[:10]},
    }


async def get_personal_ai_profile(
    *,
    user_id: str,
    owner_role: str,
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> dict[str, Any]:
    """Load the user's independent personal AI clone identity row with JSONB fallback."""
    fn = db_fn or supabase_user_request
    table = "client_ai_twins" if owner_role == "client" else "freelancer_ai_assistants"
    id_col = "client_id" if owner_role == "client" else "freelancer_id"
    default_name = "Client AI Twin" if owner_role == "client" else "Freelancer AI Assistant"

    rows = await safe_user_get(table, token, settings, {id_col: f"eq.{user_id}", "limit": "1"}, db_fn=fn)
    row = dict(rows[0]) if rows else {id_col: user_id}
    prefs_col = "ai_preferences" if owner_role == "client" else "working_preferences"
    extra_prefs = dict(row.get(prefs_col) or {}) if isinstance(row.get(prefs_col), dict) else {}
    clone_meta = dict(extra_prefs.get("personal_clone_profile") or {}) if isinstance(extra_prefs.get("personal_clone_profile"), dict) else {}

    return {
        "owner_user_id": user_id,
        "owner_role": owner_role,
        "ai_name": row.get("ai_name") or row.get("assistant_name") or default_name,
        "communication_style": row.get("communication_style") or clone_meta.get("communication_style") or "balanced",
        "preferred_response_length": row.get("preferred_response_length") or clone_meta.get("preferred_response_length") or "balanced",
        "preferred_tone": row.get("preferred_tone") or clone_meta.get("preferred_tone") or "balanced",
        "preferred_language": row.get("preferred_language") or clone_meta.get("preferred_language") or "English",
        "preferred_working_hours": row.get("preferred_working_hours") or clone_meta.get("preferred_working_hours") or "",
        "personal_preferences": row.get("personal_preferences") or clone_meta.get("personal_preferences") or {},
        "decision_patterns": row.get("decision_patterns") or clone_meta.get("decision_patterns") or {},
        "raw": row,
    }


async def update_personal_ai_profile(
    *,
    user_id: str,
    owner_role: str,
    updates: dict[str, Any],
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> dict[str, Any]:
    """Persist personal AI clone identity settings into client_ai_twins or freelancer_ai_assistants."""
    fn = db_fn or supabase_user_request
    table = "client_ai_twins" if owner_role == "client" else "freelancer_ai_assistants"
    id_col = "client_id" if owner_role == "client" else "freelancer_id"
    prefs_col = "ai_preferences" if owner_role == "client" else "working_preferences"
    name_col = "ai_name" if owner_role == "client" else "assistant_name"

    existing_rows = await safe_user_get(table, token, settings, {id_col: f"eq.{user_id}", "limit": "1"}, db_fn=fn)
    existing = dict(existing_rows[0]) if existing_rows else {}
    prev_prefs = dict(existing.get(prefs_col) or {}) if isinstance(existing.get(prefs_col), dict) else {}
    clone_meta = dict(prev_prefs.get("personal_clone_profile") or {}) if isinstance(prev_prefs.get("personal_clone_profile"), dict) else {}

    for key in ("communication_style", "preferred_response_length", "preferred_tone", "preferred_language", "preferred_working_hours", "personal_preferences", "decision_patterns"):
        if key in updates and updates[key] is not None:
            clone_meta[key] = updates[key]
    prev_prefs["personal_clone_profile"] = clone_meta

    base_body: dict[str, Any] = {
        id_col: user_id,
        prefs_col: prev_prefs,
    }
    if updates.get("ai_name"):
        base_body[name_col] = str(updates["ai_name"]).strip()[:120]
    if owner_role == "client" and clone_meta.get("communication_style"):
        base_body["communication_style"] = str(clone_meta["communication_style"])[:80]

    extended_body = {
        **base_body,
        **({k: clone_meta[k] for k in ("communication_style", "preferred_response_length", "preferred_tone", "preferred_language", "preferred_working_hours", "personal_preferences", "decision_patterns") if k in clone_meta}),
    }
    try:
        await fn(
            "POST",
            table,
            token,
            settings,
            params={"on_conflict": id_col},
            json_body=extended_body,
            prefer="resolution=merge-duplicates,return=minimal",
        )
    except HTTPException:
        try:
            await fn(
                "POST",
                table,
                token,
                settings,
                params={"on_conflict": id_col},
                json_body=base_body,
                prefer="resolution=merge-duplicates,return=minimal",
            )
        except HTTPException:
            pass
    return await get_personal_ai_profile(user_id=user_id, owner_role=owner_role, token=token, settings=settings, db_fn=fn)


async def sync_personal_ai_profile_from_memories(
    *,
    user_id: str,
    owner_role: str,
    memories: list[dict[str, Any]],
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> dict[str, Any]:
    """Update the owner's personal AI identity profile from their confirmed & observed memories."""
    current = await get_personal_ai_profile(user_id=user_id, owner_role=owner_role, token=token, settings=settings, db_fn=db_fn)
    derived = _derive_profile_attributes(owner_role=owner_role, memories=memories, existing_profile=current)
    return await update_personal_ai_profile(
        user_id=user_id,
        owner_role=owner_role,
        updates=derived,
        token=token,
        settings=settings,
        db_fn=db_fn,
    )


async def fetch_authorized_shareable_freelancer_memories(
    *,
    freelancer_id: str,
    project_id: str | None = None,
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> list[dict[str, Any]]:
    """Load ONLY approved AND project-shareable freelancer memories for authorized client -> Freelancer AI queries.

    Private personal memories (`privacy_status != 'project_shareable'` or `is_freelancer_approved != True`)
    are strictly excluded both at query time and in Python defense-in-depth filtering.
    """
    fn = db_fn or supabase_user_request
    rows: list[dict[str, Any]] = []
    params = {
        "freelancer_id": f"eq.{freelancer_id}",
        "is_freelancer_approved": "eq.true",
        "is_outdated": "eq.false",
        "order": "updated_at.desc",
        "limit": "40",
    }
    if settings.effective_secret_key and settings.is_supabase_configured:
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(
                    f"{settings.supabase_url.rstrip('/')}/rest/v1/freelancer_ai_memory",
                    headers=get_supabase_service_headers(settings),
                    params=params,
                )
                if resp.status_code == 200 and isinstance(resp.json(), list):
                    rows = resp.json()
        except httpx.HTTPError:
            rows = []

    if not rows:
        rows = await safe_user_get("freelancer_ai_memory", token, settings, params, db_fn=fn)

    out: list[dict[str, Any]] = []
    for m in rows:
        if not isinstance(m, dict):
            continue
        if m.get("is_freelancer_approved") is not True or m.get("is_outdated"):
            continue
        if m.get("memory_status", "active") not in ("active", "confirmed"):
            continue
        if str(m.get("freelancer_id") or freelancer_id) != freelancer_id:
            continue
        sdata = m.get("structured_data") if isinstance(m.get("structured_data"), dict) else {}
        privacy = str(m.get("privacy_status") or sdata.get("privacy_status") or "private")
        if privacy != "project_shareable":
            continue
        row_pid = m.get("project_id")
        if project_id and row_pid is not None and str(row_pid) != project_id:
            continue
        out.append(m)
    return out


async def record_decision_learning(
    *,
    user_id: str,
    owner_role: str,
    project_id: str | None,
    source_type: str,
    decision: str,
    title: str,
    description: str = "",
    reason: str = "",
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> dict[str, Any] | None:
    """Record proposal/requirement/approval decision learning strictly for the authenticated actor."""
    if owner_role == "client":
        res = await record_selection_or_decision_feedback(
            client_id=user_id,
            project_id=project_id or "",
            source_type=source_type,
            decision=decision,
            item_title=title,
            item_description=description,
            reason=reason,
            token=token,
            settings=settings,
            db_fn=db_fn,
        )
        return res.get("recorded")
    fn = db_fn or supabase_user_request
    existing = await safe_user_get(
        "freelancer_ai_memory", token, settings, {"freelancer_id": f"eq.{user_id}", "limit": "60"}, db_fn=fn
    )
    verb = "Approved" if decision in ("approved", "accepted", "selected") else "Rejected" if decision in ("rejected", "declined") else "Reviewed"
    content = f"{verb} {title}" + (f" ({reason.strip()})" if reason.strip() else "")
    return await insert_freelancer_memory(
        freelancer_id=user_id,
        project_id=project_id,
        category="feedback_and_decisions",
        title=f"Decision: {title[:60]}",
        content=content,
        source_type=source_type,
        evidence=f"{verb} in {source_type}: {title[:120]}",
        confidence=0.68,
        is_approved=False,
        memory_scope="project_design",
        existing_memories=existing,
        token=token,
        settings=settings,
        db_fn=fn,
    )


async def resolve_memory_conflict(
    *,
    owner_user_id: str,
    owner_role: str,
    memory_id: str,
    resolution: str,
    token: str,
    settings: Settings,
    db_fn: Any = None,
) -> dict[str, Any]:
    """Resolve a conflicting memory observation: replace old permanently, apply to current project only, or keep old."""
    fn = db_fn or supabase_user_request
    table = "client_memory" if owner_role == "client" else "freelancer_ai_memory"
    owner_col = "client_id" if owner_role == "client" else "freelancer_id"

    rows = await safe_user_get(
        table, token, settings, {"id": f"eq.{memory_id}", owner_col: f"eq.{owner_user_id}", "limit": "1"}, db_fn=fn
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Memory not found or access denied.")
    target = rows[0]
    sdata = dict(target.get("structured_data") or {}) if isinstance(target.get("structured_data"), dict) else {}
    old_id = target.get("conflict_with_memory_id") or sdata.get("conflict_with_memory_id")

    if resolution == "keep_old":
        patch: dict[str, Any] = {"memory_status": "rejected"}
        ext_keep_patch: dict[str, Any] = dict(patch)
        if owner_role == "client":
            patch["is_confirmed"] = False
            patch["is_shareable_with_freelancer"] = False
            patch["privacy_status"] = "private"
            ext_keep_patch = dict(patch)
        else:
            patch["is_freelancer_approved"] = False
            sdata["privacy_status"] = "private"
            patch["structured_data"] = sdata
            ext_keep_patch = {**patch, "privacy_status": "private", "confirmation_status": "rejected"}
        try:
            updated = await fn(
                "PATCH", table, token, settings,
                params={"id": f"eq.{memory_id}", owner_col: f"eq.{owner_user_id}"},
                json_body=ext_keep_patch, prefer="return=representation",
            )
        except HTTPException:
            updated = await fn(
                "PATCH", table, token, settings,
                params={"id": f"eq.{memory_id}", owner_col: f"eq.{owner_user_id}"},
                json_body=patch, prefer="return=representation",
            )
        new_row = updated[0] if isinstance(updated, list) and updated else {**target, **ext_keep_patch}
    else:
        target_scope = "permanent_personal" if resolution == "replace_old" else "project_design"
        patch = {"memory_status": "active"}
        if owner_role == "client":
            patch["is_confirmed"] = True
        else:
            patch["is_freelancer_approved"] = True
            sdata["memory_scope"] = target_scope
            sdata["conflict_with_memory_id"] = None
            patch["structured_data"] = sdata

        ext_patch = {
            **patch,
            "memory_scope": target_scope,
            "conflict_with_memory_id": None,
            **({"confirmation_status": "confirmed"} if owner_role == "freelancer" else {}),
        }
        try:
            updated = await fn(
                "PATCH", table, token, settings,
                params={"id": f"eq.{memory_id}", owner_col: f"eq.{owner_user_id}"},
                json_body=ext_patch, prefer="return=representation",
            )
        except HTTPException:
            updated = await fn(
                "PATCH", table, token, settings,
                params={"id": f"eq.{memory_id}", owner_col: f"eq.{owner_user_id}"},
                json_body=patch, prefer="return=representation",
            )
        new_row = updated[0] if isinstance(updated, list) and updated else {**target, **ext_patch}

        if resolution == "replace_old" and old_id:
            old_patch: dict[str, Any] = {"memory_status": "archived"}
            old_ext_patch: dict[str, Any] = dict(old_patch)
            if owner_role == "client":
                old_patch["is_confirmed"] = False
                old_patch["is_shareable_with_freelancer"] = False
                old_patch["privacy_status"] = "private"
                old_ext_patch = dict(old_patch)
            else:
                old_patch["is_outdated"] = True
                old_patch["is_freelancer_approved"] = False
                old_ext_patch = {**old_patch, "privacy_status": "private", "confirmation_status": "unconfirmed"}
            try:
                await fn(
                    "PATCH", table, token, settings,
                    params={"id": f"eq.{old_id}", owner_col: f"eq.{owner_user_id}"},
                    json_body=old_ext_patch, prefer="return=minimal",
                )
            except HTTPException:
                try:
                    await fn(
                        "PATCH", table, token, settings,
                        params={"id": f"eq.{old_id}", owner_col: f"eq.{owner_user_id}"},
                        json_body=old_patch, prefer="return=minimal",
                    )
                except HTTPException:
                    pass

    await record_learning_event(
        owner_user_id=owner_user_id,
        owner_role=owner_role,
        project_id=str(target["project_id"]) if target.get("project_id") else None,
        source_type="conflict_resolution",
        evidence=f"Owner resolved conflict ({resolution}) on: {str(new_row.get('content') or '')[:180]}",
        extracted_category=str(new_row.get("knowledge_category") or "personal_preferences"),
        signal_polarity="negative" if resolution == "keep_old" else "positive",
        confidence=0.95,
        memory_id=memory_id,
        token=token,
        settings=settings,
        db_fn=fn,
    )
    return format_unified_memory_record(new_row, owner_role)
