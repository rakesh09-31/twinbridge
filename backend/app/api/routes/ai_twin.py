import asyncio
from datetime import datetime, timezone
import json
import logging
import re
from typing import Any
import uuid

logger = logging.getLogger(__name__)

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse

from app.api.routes.domain import _validate_uuid, supabase_user_request
from app.core.auth import get_bearer_token, get_current_user, require_role
from app.core.config import Settings, get_settings
from app.schemas.ai_twin import (
    KNOWLEDGE_CATEGORIES,
    AiTwinStructuredResponse,
    ApprovalCreatePayload,
    ApprovalRespondPayload,
    ClientAiChatRequest,
    ClientFactCreateRequest,
    DesignFeedbackRequest,
    DesignSuggestionCreateRequest,
    DesignSuggestionDecisionRequest,
    DiscoveryControlRequest,
    FreelancerQuestionRequest,
    OrvynDelegateRequest,
    OrvynPlanRequest,
    RequirementDraftCreateRequest,
)
from app.schemas.auth import AuthenticatedUser
from app.services.ai_service import ClientAiTwinService
from app.services.learning_engine import (
    CLIENT_DISCOVERY_CATEGORIES,
    build_discovery_progress_summary,
    detect_discovery_command,
    extract_deterministic_signals,
    fetch_authorized_shareable_client_memories,
    get_discovery_state,
    get_personal_ai_profile,
    insert_client_memory,
    map_client_category,
    record_selection_or_decision_feedback,
    save_discovery_state,
    sync_personal_ai_profile_from_memories,
)
from app.services.orvyn_adapter import OrvynAdapter

router = APIRouter(prefix="/client/ai-twin", tags=["client-ai-twin"])

_PREFIX_TAG_RE = re.compile(r"^\[[^\]]+\]\s*")


async def _safe_supabase_get(
    table: str,
    token: str,
    settings: Settings,
    params: dict[str, str],
) -> list[dict[str, Any]]:
    try:
        rows = await supabase_user_request("GET", table, token, settings, params=params)
        return rows if isinstance(rows, list) else []
    except HTTPException:
        return []


def _normalize_memory_text(text: str) -> str:
    stripped = _PREFIX_TAG_RE.sub("", (text or "").strip())
    return " ".join(stripped.lower().split())


def _map_category_to_db_type(category: str) -> tuple[str, str]:
    key = re.sub(r"[^a-z0-9]+", "_", (category or "").strip().lower()).strip("_")
    aliases = {
        "design": "design_preferences",
        "design_preference": "design_preferences",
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
        "communication": "communication_preferences",
        "working_habit": "working_habits",
        "technical": "technical_preferences",
        "business_goal": "business_goals",
        "requirement": "project_requirements",
        "budget": "budget_preferences",
        "working_method": "preferred_working_methods",
    }
    canonical = aliases.get(key, key)
    if canonical not in KNOWLEDGE_CATEGORIES:
        canonical = "general"
    label = KNOWLEDGE_CATEGORIES[canonical]
    if canonical in ("design_preferences", "favourite_colours_and_styles"):
        return "design_preference", label
    if canonical == "project_requirements":
        return "original_statement", label
    return "inferred_information", label


def _resolve_memory_ids(
    raw_ids: list[str],
    memories: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    resolved: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw in raw_ids:
        needle = (raw or "").strip().lower()
        if not needle:
            continue
        for mem in memories:
            mid = str(mem.get("id") or "")
            if not mid or mid in seen:
                continue
            if mid.lower() == needle or (len(needle) >= 6 and mid.lower().startswith(needle)):
                seen.add(mid)
                resolved.append(mem)
                break
    return resolved


async def _apply_memory_actions(
    *,
    structured: AiTwinStructuredResponse,
    memories: list[dict[str, Any]],
    client_id: str,
    project_id: str | None,
    token: str,
    settings: Settings,
) -> dict[str, int]:
    """Persist unconfirmed extractions and apply client-requested confirmations/edits/deletions."""
    counts = {"extracted": 0, "confirmed": 0, "updated": 0, "deleted": 0}
    unconfirmed = [m for m in memories if isinstance(m, dict) and not m.get("is_confirmed") and m.get("id")]

    # 1. Confirmations
    to_confirm = _resolve_memory_ids(structured.confirm_memory_ids, unconfirmed)
    if not to_confirm and structured.confirm_latest_unconfirmed and unconfirmed:
        proj_unconfirmed = [m for m in unconfirmed if str(m.get("project_id") or "") == project_id]
        pool = proj_unconfirmed or unconfirmed
        to_confirm = pool[:3]

    confirmed_norms: set[str] = set()
    for mem in to_confirm:
        mid = str(mem["id"])
        confirmed_norms.add(_normalize_memory_text(str(mem.get("content") or "")))
        new_type = (
            "confirmed_preference"
            if mem.get("memory_type") in ("inferred_information", "original_statement")
            else mem.get("memory_type") or "confirmed_preference"
        )
        await supabase_user_request(
            "PATCH",
            "client_memory",
            token,
            settings,
            params={"id": f"eq.{mid}", "client_id": f"eq.{client_id}"},
            json_body={"is_confirmed": True, "memory_type": new_type},
            prefer="return=minimal",
        )
        effective_pid = mem.get("project_id") or project_id
        if effective_pid:
            try:
                await supabase_user_request(
                    "POST",
                    "client_ai_fact_history",
                    token,
                    settings,
                    json_body={
                        "memory_id": mid,
                        "client_id": client_id,
                        "project_id": str(effective_pid),
                        "fact_category": new_type,
                        "previous_value": mem.get("content"),
                        "new_value": mem.get("content") or "",
                        "confirmation_status": "confirmed",
                        "changed_by": client_id,
                    },
                    prefer="return=minimal",
                )
            except HTTPException:
                pass
        counts["confirmed"] += 1

    # 2. Rejections & Deletions
    delete_targets = _resolve_memory_ids(
        [*structured.reject_memory_ids, *structured.delete_memory_ids],
        memories,
    )
    deleted_ids: set[str] = set()
    for mem in delete_targets:
        mid = str(mem.get("id") or "")
        if not mid or mid in deleted_ids:
            continue
        deleted_ids.add(mid)
        effective_pid = mem.get("project_id") or project_id
        if effective_pid:
            try:
                await supabase_user_request(
                    "POST",
                    "client_ai_fact_history",
                    token,
                    settings,
                    json_body={
                        "memory_id": mid,
                        "client_id": client_id,
                        "project_id": str(effective_pid),
                        "fact_category": str(mem.get("memory_type") or "inferred_information"),
                        "previous_value": mem.get("content"),
                        "new_value": str(mem.get("content") or ""),
                        "confirmation_status": "rejected",
                        "changed_by": client_id,
                    },
                    prefer="return=minimal",
                )
            except HTTPException:
                pass
        await supabase_user_request(
            "DELETE",
            "client_memory",
            token,
            settings,
            params={"id": f"eq.{mid}", "client_id": f"eq.{client_id}"},
        )
        counts["deleted"] += 1

    # 3. Corrections / Updates
    for upd in structured.updated_memories:
        matches = _resolve_memory_ids([upd.id], memories)
        if not matches:
            continue
        mem = matches[0]
        mid = str(mem.get("id") or "")
        if not mid or mid in deleted_ids:
            continue
        new_content = upd.content.strip()[:1000]
        await supabase_user_request(
            "PATCH",
            "client_memory",
            token,
            settings,
            params={"id": f"eq.{mid}", "client_id": f"eq.{client_id}"},
            json_body={"content": new_content},
            prefer="return=minimal",
        )
        effective_pid = mem.get("project_id") or project_id
        if effective_pid:
            try:
                await supabase_user_request(
                    "POST",
                    "client_ai_fact_history",
                    token,
                    settings,
                    json_body={
                        "memory_id": mid,
                        "client_id": client_id,
                        "project_id": str(effective_pid),
                        "fact_category": str(mem.get("memory_type") or "inferred_information"),
                        "previous_value": mem.get("content"),
                        "new_value": new_content,
                        "confirmation_status": "confirmed" if mem.get("is_confirmed") else "unconfirmed",
                        "changed_by": client_id,
                    },
                    prefer="return=minimal",
                )
            except HTTPException:
                pass
        counts["updated"] += 1

    # 4. Newly extracted preferences (always saved as unconfirmed & private)
    existing_norms = {
        _normalize_memory_text(str(m.get("content") or ""))
        for m in memories
        if isinstance(m, dict) and str(m.get("id") or "") not in deleted_ids
    } | confirmed_norms

    for ext in structured.extracted_memories[:5]:
        norm = _normalize_memory_text(ext.content)
        if len(norm) < 3 or norm in existing_norms:
            continue
        if any(norm in ex or ex in norm for ex in existing_norms if len(ex) >= 6):
            continue
        created_row = await insert_client_memory(
            client_id=client_id,
            project_id=project_id,
            category=ext.category,
            content=ext.content,
            source_type="text_message",
            evidence=ext.evidence or "Shared during Client AI Twin conversation",
            confidence=ext.confidence,
            is_confirmed=False,
            is_shareable_with_freelancer=False,
            existing_memories=memories,
            token=token,
            settings=settings,
            db_fn=supabase_user_request,
        )
        if created_row:
            memories.insert(0, created_row)
            existing_norms.add(norm)
            counts["extracted"] += 1

    return counts


async def _require_owned_project(
    project_id: str,
    client_id: str,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    clean_pid = _validate_uuid(project_id, "project_id")
    rows = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"id": f"eq.{clean_pid}", "client_id": f"eq.{client_id}", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the authorized project owner can access this Client AI Twin resource.",
        )
    return rows[0]


@router.get("", summary="Client AI Twin Overview")
async def get_client_ai_twin_overview(
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    projects = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"client_id": f"eq.{current_user.id}", "order": "updated_at.desc"},
    )
    approvals = await supabase_user_request(
        "GET",
        "approvals",
        token,
        settings,
        params={"status": "eq.pending", "order": "created_at.desc"},
    )
    ai_health, models = await ClientAiTwinService(settings).check_model_health()

    return {
        "assistant_name": "Client AI Twin",
        "client_id": current_user.id,
        "projects": projects if isinstance(projects, list) else [],
        "pending_approvals_count": len(approvals) if isinstance(approvals, list) else 0,
        "ollama": {
            "available": ai_health.model_available,
            "ollama_status": ai_health.ollama_status,
            "configured_model": ai_health.configured_model,
            "installed_models": models,
            "error": ai_health.error_message,
        },
    }


@router.get("/projects/{project_id}", summary="Client AI Twin Project Dashboard")
async def get_client_ai_twin_project(
    project_id: str,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_owned_project(project_id, current_user.id, token, settings)
    pid = project["id"]

    memories = await _safe_supabase_get(
        "client_memory", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc"}
    )
    reqs = await _safe_supabase_get(
        "requirements", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc"}
    )
    proj_reqs = await _safe_supabase_get(
        "project_requirements", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc"}
    )
    combined_reqs = [*reqs, *proj_reqs]
    suggestions = await _safe_supabase_get(
        "ai_suggestions", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc"}
    )
    approvals = await _safe_supabase_get(
        "approvals", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc"}
    )
    convs = await _safe_supabase_get(
        "client_ai_conversations",
        token,
        settings,
        {"project_id": f"eq.{pid}", "order": "updated_at.desc"},
    )
    return {
        "assistant_name": "Client AI Twin",
        "project": project,
        "memories": memories,
        "requirements": combined_reqs,
        "suggestions": suggestions,
        "approvals": approvals,
        "conversations": convs,
    }


def _general_conv_id(client_id: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_OID, f"client-personal-clone:{client_id}"))


async def _load_general_personal_chat(
    client_id: str,
    token: str,
    settings: Settings,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    rows = await _safe_supabase_get(
        "client_ai_twins", token, settings, {"client_id": f"eq.{client_id}", "limit": "1"}
    )
    prefs = (rows[0].get("ai_preferences") or {}) if rows and isinstance(rows[0].get("ai_preferences"), dict) else {}
    history = list(prefs.get("personal_chat_history") or [])
    conv = {
        "id": _general_conv_id(client_id),
        "client_id": client_id,
        "project_id": None,
        "title": "Personal AI Clone — General Session",
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    return conv, history


async def _append_general_personal_message(
    *,
    client_id: str,
    sender_role: str,
    content: str,
    status_val: str = "completed",
    model_name: str | None = None,
    metadata: dict[str, Any] | None = None,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    rows = await _safe_supabase_get(
        "client_ai_twins", token, settings, {"client_id": f"eq.{client_id}", "limit": "1"}
    )
    prefs = dict((rows[0].get("ai_preferences") or {}) if rows and isinstance(rows[0].get("ai_preferences"), dict) else {})
    history = list(prefs.get("personal_chat_history") or [])
    msg = {
        "id": str(uuid.uuid4()),
        "conversation_id": _general_conv_id(client_id),
        "client_id": client_id,
        "project_id": None,
        "sender_role": sender_role,
        "content": content,
        "model_name": model_name,
        "status": status_val,
        "metadata": metadata or {},
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    history.append(msg)
    prefs["personal_chat_history"] = history[-60:]
    try:
        await supabase_user_request(
            "POST",
            "client_ai_twins",
            token,
            settings,
            params={"on_conflict": "client_id"},
            json_body={"client_id": client_id, "ai_preferences": prefs},
            prefer="resolution=merge-duplicates,return=minimal",
        )
    except HTTPException:
        pass
    return msg


async def _resolve_client_ai_session(
    *,
    project_id: str | None,
    conversation_id: str | None,
    client_id: str,
    token: str,
    settings: Settings,
) -> tuple[dict[str, Any] | None, str | None, dict[str, Any], list[dict[str, Any]], bool]:
    """Resolve project-scoped or project-independent Client AI Clone session with seamless fallback."""
    project: dict[str, Any] | None = None
    pid: str | None = None
    if project_id and project_id.strip():
        project = await _require_owned_project(project_id, client_id, token, settings)
        pid = str(project["id"])

    if conversation_id:
        clean_cid = _validate_uuid(conversation_id, "conversation_id")
        if pid is None and clean_cid == _general_conv_id(client_id):
            conv, history_rows = await _load_general_personal_chat(client_id, token, settings)
            return None, None, conv, history_rows, True
        convs = await supabase_user_request(
            "GET",
            "client_ai_conversations",
            token,
            settings,
            params={"id": f"eq.{clean_cid}", "client_id": f"eq.{client_id}", "limit": "1"},
        )
        if not isinstance(convs, list) or not convs:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="AI conversation not found.")
        conv = convs[0]
        prior_msgs = await supabase_user_request(
            "GET",
            "client_ai_messages",
            token,
            settings,
            params={"conversation_id": f"eq.{clean_cid}", "order": "created_at.asc"},
        )
        return project, pid, conv, prior_msgs if isinstance(prior_msgs, list) else [], False

    title = f"{project.get('project_title', 'Project')} — Client AI Twin" if project else "Personal AI Clone — General"
    try:
        created = await supabase_user_request(
            "POST",
            "client_ai_conversations",
            token,
            settings,
            json_body={
                "client_id": client_id,
                "project_id": pid,
                "title": title,
            },
            prefer="return=representation",
        )
        conv = created[0] if isinstance(created, list) and created else {}
        if conv.get("id"):
            return project, pid, conv, [], False
    except HTTPException:
        if pid is not None:
            raise
    # Fallback for general (no-project) session when 019 nullable project_id isn't applied yet
    conv, history_rows = await _load_general_personal_chat(client_id, token, settings)
    return None, None, conv, history_rows, True


@router.get("/conversations", summary="List Private Client AI Twin Conversations")
async def list_client_ai_conversations(
    project_id: str | None = None,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    params: dict[str, str] = {"client_id": f"eq.{current_user.id}", "order": "updated_at.desc"}
    if project_id:
        params["project_id"] = f"eq.{_validate_uuid(project_id, 'project_id')}"
    rows = await supabase_user_request("GET", "client_ai_conversations", token, settings, params=params)
    convs = list(rows) if isinstance(rows, list) else []
    if not project_id:
        gen_conv, gen_msgs = await _load_general_personal_chat(current_user.id, token, settings)
        if gen_msgs and not any(str(c.get("id")) == gen_conv["id"] for c in convs):
            convs.insert(0, gen_conv)
    return {"conversations": convs}


@router.get("/conversations/{conversation_id}", summary="Get Private Client AI Twin Conversation")
async def get_client_ai_conversation(
    conversation_id: str,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_cid = _validate_uuid(conversation_id, "conversation_id")
    if clean_cid == _general_conv_id(current_user.id):
        conv, msgs = await _load_general_personal_chat(current_user.id, token, settings)
        return {"conversation": conv, "messages": msgs}
    convs = await supabase_user_request(
        "GET",
        "client_ai_conversations",
        token,
        settings,
        params={"id": f"eq.{clean_cid}", "client_id": f"eq.{current_user.id}", "limit": "1"},
    )
    if not isinstance(convs, list) or not convs:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found or access denied.")
    msgs = await supabase_user_request(
        "GET",
        "client_ai_messages",
        token,
        settings,
        params={"conversation_id": f"eq.{clean_cid}", "order": "created_at.asc"},
    )
    return {"conversation": convs[0], "messages": msgs if isinstance(msgs, list) else []}


@router.delete("/conversations/{conversation_id}", summary="Delete Own Client AI Twin Conversation")
async def delete_client_ai_conversation(
    conversation_id: str,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Delete a specific Client AI conversation without deleting long-term personal memories."""
    clean_cid = _validate_uuid(conversation_id, "conversation_id")
    if clean_cid == _general_conv_id(current_user.id):
        rows = await _safe_supabase_get(
            "client_ai_twins", token, settings, {"client_id": f"eq.{current_user.id}", "limit": "1"}
        )
        prefs = dict((rows[0].get("ai_preferences") or {}) if rows and isinstance(rows[0].get("ai_preferences"), dict) else {})
        prefs["personal_chat_history"] = []
        await supabase_user_request(
            "POST",
            "client_ai_twins",
            token,
            settings,
            params={"on_conflict": "client_id"},
            json_body={"client_id": current_user.id, "ai_preferences": prefs},
            prefer="resolution=merge-duplicates,return=minimal",
        )
        return {"deleted": True, "conversation_id": clean_cid}

    convs = await supabase_user_request(
        "GET",
        "client_ai_conversations",
        token,
        settings,
        params={"id": f"eq.{clean_cid}", "client_id": f"eq.{current_user.id}", "limit": "1"},
    )
    if not isinstance(convs, list) or not convs:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found or access denied.")

    await supabase_user_request(
        "DELETE",
        "client_ai_conversations",
        token,
        settings,
        params={"id": f"eq.{clean_cid}", "client_id": f"eq.{current_user.id}"},
        prefer="return=minimal",
    )
    return {"deleted": True, "conversation_id": clean_cid}


@router.get("/general/conversation", summary="Get Project-Independent Personal AI Clone Conversation")
async def get_general_personal_conversation(
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    rows = await _safe_supabase_get(
        "client_ai_conversations",
        token,
        settings,
        {"client_id": f"eq.{current_user.id}", "project_id": "is.null", "order": "updated_at.desc", "limit": "1"},
    )
    if rows:
        cid = str(rows[0]["id"])
        msgs = await _safe_supabase_get(
            "client_ai_messages", token, settings, {"conversation_id": f"eq.{cid}", "order": "created_at.asc"}
        )
        return {"conversation": rows[0], "messages": msgs}
    conv, msgs = await _load_general_personal_chat(current_user.id, token, settings)
    return {"conversation": conv, "messages": msgs}


@router.post("/general/new", summary="Start a Fresh Project-Independent Client AI Twin Conversation")
async def start_new_general_personal_conversation(
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Create a fresh general AI Twin conversation (or reset fallback thread while keeping all memories intact)."""
    try:
        created = await supabase_user_request(
            "POST",
            "client_ai_conversations",
            token,
            settings,
            json_body={
                "client_id": current_user.id,
                "project_id": None,
                "title": "My AI Twin — Chat",
            },
            prefer="return=representation",
        )
        if isinstance(created, list) and created:
            return {"conversation": created[0], "messages": []}
    except HTTPException:
        pass

    rows = await _safe_supabase_get(
        "client_ai_twins", token, settings, {"client_id": f"eq.{current_user.id}", "limit": "1"}
    )
    prefs = dict((rows[0].get("ai_preferences") or {}) if rows and isinstance(rows[0].get("ai_preferences"), dict) else {})
    prefs["personal_chat_history"] = []
    try:
        await supabase_user_request(
            "POST",
            "client_ai_twins",
            token,
            settings,
            params={"on_conflict": "client_id"},
            json_body={"client_id": current_user.id, "ai_preferences": prefs},
            prefer="resolution=merge-duplicates,return=minimal",
        )
    except HTTPException:
        pass
    conv, _ = await _load_general_personal_chat(current_user.id, token, settings)
    return {"conversation": conv, "messages": []}


@router.post("/chat", summary="Chat with Client AI Twin")
async def chat_with_client_ai_twin(
    payload: ClientAiChatRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project, pid, conv, history_rows, is_jsonb_fallback = await _resolve_client_ai_session(
        project_id=payload.project_id,
        conversation_id=payload.conversation_id,
        client_id=current_user.id,
        token=token,
        settings=settings,
    )
    clean_cid = str(conv["id"])

    # Always preserve the user's message before invoking the AI model
    if is_jsonb_fallback:
        user_msg = await _append_general_personal_message(
            client_id=current_user.id,
            sender_role="client",
            content=payload.message.strip(),
            token=token,
            settings=settings,
        )
        user_msg_rows = [user_msg]
    else:
        user_msg_rows = await supabase_user_request(
            "POST",
            "client_ai_messages",
            token,
            settings,
            json_body={
                "conversation_id": clean_cid,
                "client_id": current_user.id,
                "project_id": pid,
                "sender_role": "client",
                "content": payload.message.strip(),
                "status": "completed",
            },
            prefer="return=representation",
        )

    # Load all personal client memories across workspaces (strictly client-owned via RLS + client_id filter)
    memories = await _safe_supabase_get(
        "client_memory",
        token,
        settings,
        {"client_id": f"eq.{current_user.id}", "order": "created_at.desc", "limit": "100"},
    )
    all_projects = await _safe_supabase_get(
        "projects",
        token,
        settings,
        {"client_id": f"eq.{current_user.id}", "order": "updated_at.desc", "limit": "20"},
    )
    reqs = await _safe_supabase_get("requirements", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc"}) if pid else []
    proj_reqs = await _safe_supabase_get("project_requirements", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc"}) if pid else []
    suggestions = await _safe_supabase_get("ai_suggestions", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc"}) if pid else []
    approvals = await _safe_supabase_get("approvals", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc"}) if pid else []
    fact_history = await _safe_supabase_get(
        "client_ai_fact_history",
        token,
        settings,
        {"client_id": f"eq.{current_user.id}", "order": "created_at.desc", "limit": "50"},
    )
    discovery_state = await get_discovery_state(
        user_id=current_user.id, owner_role="client", token=token, settings=settings, db_fn=supabase_user_request
    )
    learning_events = await _safe_supabase_get(
        "ai_learning_events",
        token,
        settings,
        {"owner_user_id": f"eq.{current_user.id}", "owner_role": "eq.client", "order": "created_at.desc", "limit": "20"},
    )
    personal_profile = await get_personal_ai_profile(
        user_id=current_user.id, owner_role="client", token=token, settings=settings, db_fn=supabase_user_request
    )

    cmd = detect_discovery_command(payload.message)
    if cmd == "stop":
        discovery_state["status"] = "stopped"
    elif cmd == "pause":
        discovery_state["status"] = "paused"
    elif cmd == "start":
        discovery_state["status"] = "active"

    ai_service = ClientAiTwinService(settings)
    ai_res = await ai_service.generate_client_response(
        user_message=payload.message,
        project=project,
        client_id=current_user.id,
        conversation_history=history_rows,
        memories=memories,
        requirements=[*reqs, *proj_reqs],
        suggestions=suggestions,
        approvals=approvals,
        fact_history=fact_history,
        all_projects=all_projects,
        discovery_state=discovery_state,
        learning_events=learning_events,
        personal_ai_profile=personal_profile,
    )

    if not ai_res.ai_available or ai_res.structured_response is None:
        if cmd in ("stop", "pause", "start"):
            await save_discovery_state(
                user_id=current_user.id,
                owner_role="client",
                state=discovery_state,
                token=token,
                settings=settings,
                db_fn=supabase_user_request,
            )
        notice = (
            f"Client AI Twin is currently unavailable ({ai_res.model}): "
            f"{ai_res.error or 'Unable to reach AI service.'} "
            "Your message has been saved — please retry once the model is available."
        )
        if is_jsonb_fallback:
            ai_msg_rows = [
                await _append_general_personal_message(
                    client_id=current_user.id,
                    sender_role="client_ai_twin",
                    content=notice,
                    status_val="ai_unavailable",
                    model_name=ai_res.model,
                    metadata={"error": ai_res.error, "timed_out": ai_res.timed_out},
                    token=token,
                    settings=settings,
                )
            ]
        else:
            ai_msg_rows = await supabase_user_request(
                "POST",
                "client_ai_messages",
                token,
                settings,
                json_body={
                    "conversation_id": clean_cid,
                    "client_id": current_user.id,
                    "project_id": pid,
                    "sender_role": "client_ai_twin",
                    "content": notice,
                    "model_name": ai_res.model,
                    "status": "ai_unavailable",
                    "metadata": {"error": ai_res.error, "timed_out": ai_res.timed_out},
                },
                prefer="return=representation",
            )
        return {
            "ai_available": False,
            "conversation": conv,
            "user_message": user_msg_rows[0] if user_msg_rows else None,
            "ai_message": ai_msg_rows[0] if ai_msg_rows else None,
            "structured_response": None,
            "error": ai_res.error,
        }

    structured = ai_res.structured_response

    # Ensure explicit preference statements are captured even if Qwen3 omitted extracted_memories
    if not structured.extracted_memories and not structured.confirm_latest_unconfirmed and not cmd:
        det = extract_deterministic_signals(payload.message, owner_role="client")
        if det:
            from app.schemas.ai_twin import ExtractedMemoryDraft
            structured = structured.model_copy(
                update={
                    "extracted_memories": [
                        ExtractedMemoryDraft(
                            category=d["category"],
                            content=d["content"],
                            evidence=f"Client chat statement: {payload.message.strip()[:200]}",
                            confidence=d["confidence"],
                        )
                        for d in det[:3]
                    ]
                }
            )

    memory_updates = await _apply_memory_actions(
        structured=structured,
        memories=memories,
        client_id=current_user.id,
        project_id=pid,
        token=token,
        settings=settings,
    )

    # Update discovery interview state cleanly
    answered = list(discovery_state.get("answered_categories") or [])
    if discovery_state.get("last_question_category") and not cmd:
        if structured.extracted_memories or len(payload.message.strip().split()) >= 2:
            if discovery_state["last_question_category"] not in answered:
                answered.append(str(discovery_state["last_question_category"]))
    for ext in structured.extracted_memories:
        cat, _, _ = map_client_category(ext.category)
        if cat not in answered:
            answered.append(cat)

    asked = list(discovery_state.get("asked_questions") or [])
    if discovery_state.get("status") == "active" and structured.is_discovery_question and structured.discovery_question:
        q_text = structured.discovery_question.strip()
        if q_text and q_text not in asked:
            asked.append(q_text)
        discovery_state["last_question_category"] = structured.discovery_question_category or "general"
        discovery_state["last_question_text"] = q_text
    elif discovery_state.get("status") != "active":
        discovery_state["last_question_category"] = None
        discovery_state["last_question_text"] = None

    discovery_state["answered_categories"] = answered
    discovery_state["asked_questions"] = asked[-30:]
    saved_discovery = await save_discovery_state(
        user_id=current_user.id,
        owner_role="client",
        state=discovery_state,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    progress = build_discovery_progress_summary(
        memories=memories, discovery_state=saved_discovery, owner_role="client"
    )

    if memory_updates.get("extracted") or memory_updates.get("confirmed") or memory_updates.get("updated") or memory_updates.get("deleted"):
        await sync_personal_ai_profile_from_memories(
            user_id=current_user.id,
            owner_role="client",
            memories=memories,
            token=token,
            settings=settings,
            db_fn=supabase_user_request,
        )

    if is_jsonb_fallback:
        ai_msg_rows = [
            await _append_general_personal_message(
                client_id=current_user.id,
                sender_role="client_ai_twin",
                content=structured.response_text,
                status_val="completed",
                model_name=ai_res.model,
                metadata=structured.model_dump(),
                token=token,
                settings=settings,
            )
        ]
    else:
        ai_msg_rows = await supabase_user_request(
            "POST",
            "client_ai_messages",
            token,
            settings,
            json_body={
                "conversation_id": clean_cid,
                "client_id": current_user.id,
                "project_id": pid,
                "sender_role": "client_ai_twin",
                "content": structured.response_text,
                "model_name": ai_res.model,
                "status": "completed",
                "metadata": structured.model_dump(),
            },
            prefer="return=representation",
        )
    return {
        "ai_available": True,
        "conversation": conv,
        "user_message": user_msg_rows[0] if user_msg_rows else None,
        "ai_message": ai_msg_rows[0] if ai_msg_rows else None,
        "structured_response": structured.model_dump(),
        "memory_updates": memory_updates,
        "orvyn": ai_res.orvyn_metadata,
        "discovery": {
            "status": progress["status"],
            "progress_percent": progress["progress_percent"],
            "completed_categories_count": progress["completed_categories_count"],
            "total_categories": progress["total_categories"],
            "missing_categories": progress["missing_categories"],
        },
    }


@router.get("/orvyn/agents", summary="List ORVYN Specialist Personas for Client AI Twin")
async def get_client_orvyn_agents(
    _current_user: AuthenticatedUser = Depends(require_role("client")),
) -> dict[str, Any]:
    return {
        "agents": OrvynAdapter.get_agent_catalog(),
        "orvyn_status": OrvynAdapter.submodule_status(),
    }


@router.post("/projects/{project_id}/plan", summary="Generate ORVYN Reasoning & Project Plan for Client")
async def generate_client_orvyn_plan(
    project_id: str,
    payload: OrvynPlanRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_owned_project(project_id, current_user.id, token, settings)
    pid = project["id"]
    memories = await _safe_supabase_get(
        "client_memory",
        token,
        settings,
        {"client_id": f"eq.{current_user.id}", "order": "created_at.desc", "limit": "60"},
    )
    ranked = await OrvynAdapter.rank_contextual_memories(
        query=payload.task, memories=memories, settings=settings, use_embeddings=False, top_k=30
    )
    reqs = await _safe_supabase_get("requirements", token, settings, {"project_id": f"eq.{pid}"})
    proj_reqs = await _safe_supabase_get("project_requirements", token, settings, {"project_id": f"eq.{pid}"})
    approvals = await _safe_supabase_get("approvals", token, settings, {"project_id": f"eq.{pid}"})

    rag = ClientAiTwinService(settings).build_project_rag_context(
        project=project,
        memories=ranked,
        requirements=[*reqs, *proj_reqs],
        approvals=approvals,
        freelancer_only=False,
    )
    res = await OrvynAdapter.run_reasoning_plan(
        task=payload.task,
        authorized_context=rag.context_text,
        owner_role="client",
        settings=settings,
    )
    return {
        "ai_available": res.ai_available,
        "model": res.model,
        "agent_id": res.agent_id,
        "agent_name": res.agent_name,
        "plan": res.result_text,
        "steps": res.steps,
        "total_time_ms": res.total_time_ms,
        "error": res.error,
    }


@router.post("/projects/{project_id}/delegate", summary="Delegate Task Across ORVYN Agents for Client")
async def delegate_client_orvyn_task(
    project_id: str,
    payload: OrvynDelegateRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_owned_project(project_id, current_user.id, token, settings)
    pid = project["id"]
    memories = await _safe_supabase_get(
        "client_memory",
        token,
        settings,
        {"client_id": f"eq.{current_user.id}", "order": "created_at.desc", "limit": "60"},
    )
    ranked = await OrvynAdapter.rank_contextual_memories(
        query=payload.task, memories=memories, settings=settings, use_embeddings=False, top_k=30
    )
    reqs = await _safe_supabase_get("requirements", token, settings, {"project_id": f"eq.{pid}"})
    proj_reqs = await _safe_supabase_get("project_requirements", token, settings, {"project_id": f"eq.{pid}"})
    approvals = await _safe_supabase_get("approvals", token, settings, {"project_id": f"eq.{pid}"})

    rag = ClientAiTwinService(settings).build_project_rag_context(
        project=project,
        memories=ranked,
        requirements=[*reqs, *proj_reqs],
        approvals=approvals,
        freelancer_only=False,
    )
    res = await OrvynAdapter.run_multi_agent_delegation(
        agent_id=payload.agent_id,
        task=payload.task,
        authorized_context=rag.context_text,
        owner_role="client",
        settings=settings,
    )
    return {
        "ai_available": res.ai_available,
        "model": res.model,
        "agent_id": res.agent_id,
        "agent_name": res.agent_name,
        "result": res.result_text,
        "steps": res.steps,
        "total_time_ms": res.total_time_ms,
        "code_validation": OrvynAdapter.validate_python_code(res.result_text),
        "error": res.error,
    }


@router.post("/chat/stream", summary="Stream Client AI Twin Response as NDJSON via ORVYN")
async def stream_chat_with_client_ai_twin(
    payload: ClientAiChatRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    project, pid, conv, prior_msgs, is_jsonb_fallback = await _resolve_client_ai_session(
        project_id=payload.project_id,
        conversation_id=payload.conversation_id,
        client_id=current_user.id,
        token=token,
        settings=settings,
    )
    clean_cid = str(conv["id"])

    if is_jsonb_fallback:
        user_msg_rows = [
            await _append_general_personal_message(
                client_id=current_user.id,
                sender_role="client",
                content=payload.message.strip(),
                token=token,
                settings=settings,
            )
        ]
    else:
        user_msg_rows = await supabase_user_request(
            "POST",
            "client_ai_messages",
            token,
            settings,
            json_body={
                "conversation_id": clean_cid,
                "client_id": current_user.id,
                "project_id": pid,
                "sender_role": "client",
                "content": payload.message.strip(),
                "status": "completed",
            },
            prefer="return=representation",
        )

    async def _empty_list() -> list[dict[str, Any]]:
        return []

    memories, reqs, proj_reqs, approvals, discovery_state, personal_profile = await asyncio.gather(
        _safe_supabase_get(
            "client_memory",
            token,
            settings,
            {"client_id": f"eq.{current_user.id}", "order": "created_at.desc", "limit": "60"},
        ),
        _safe_supabase_get("requirements", token, settings, {"project_id": f"eq.{pid}"}) if pid else _empty_list(),
        _safe_supabase_get("project_requirements", token, settings, {"project_id": f"eq.{pid}"}) if pid else _empty_list(),
        _safe_supabase_get("approvals", token, settings, {"project_id": f"eq.{pid}"}) if pid else _empty_list(),
        get_discovery_state(
            user_id=current_user.id, owner_role="client", token=token, settings=settings, db_fn=supabase_user_request
        ),
        get_personal_ai_profile(
            user_id=current_user.id, owner_role="client", token=token, settings=settings, db_fn=supabase_user_request
        ),
    )
    ranked_memories = await OrvynAdapter.rank_contextual_memories(
        query=payload.message, memories=memories, settings=settings, use_embeddings=False, top_k=16
    )
    cmd = detect_discovery_command(payload.message)
    if cmd == "stop":
        discovery_state["status"] = "stopped"
    elif cmd == "pause":
        discovery_state["status"] = "paused"
    elif cmd == "start":
        discovery_state["status"] = "active"

    routing = OrvynAdapter.classify_intent(payload.message, role="client")
    rag = ClientAiTwinService(settings).build_project_rag_context(
        project=project,
        client_id=current_user.id,
        memories=ranked_memories,
        requirements=[*reqs, *proj_reqs],
        approvals=approvals,
        freelancer_only=False,
        personal_ai_profile=personal_profile,
    )
    progress = build_discovery_progress_summary(
        memories=memories, discovery_state=discovery_state, owner_role="client"
    )
    asked_qs = [str(q) for q in (discovery_state.get("asked_questions") or [])[-8:]]
    next_cat = (progress["missing_categories"] or ["design_preferences"])[0]
    disc_hint = (
        f"Personal discovery is ACTIVE (next focus category: {next_cat}). "
        f"Previous question: {discovery_state.get('last_question_text') or 'None'}. "
        f"Already asked questions (DO NOT repeat these): {'; '.join(asked_qs) or 'None'}. "
        "First answer directly. If the client shared a preference, like, dislike, or goal (e.g. colours, design style, UI/UX, useful features, communication style, or project requirements), "
        "briefly acknowledge it naturally (e.g. 'I'll remember that...') and follow up directly on THAT topic rather than switching abruptly. "
        "Never force unrelated hobby or weekend questions. End with ONE relevant, concise question about an unlearned application/design/project preference."
        if discovery_state.get("status") == "active"
        else f"Personal discovery is {str(discovery_state.get('status') or 'stopped').upper()}. Do NOT ask discovery interview questions."
    )
    system_prompt = (
        "You are Client AI Twin, the personal AI assistant of the authenticated TwinBridge client.\n"
        f"{routing.mode_guidance}\n"
        f"{disc_hint}\n"
        "Never reveal private reasoning or <think> tags, never claim unauthorized budget/deadline/scope approvals, "
        "and never invent unconfirmed preferences.\n\n"
        f"AUTHORIZED CONTEXT:\n{rag.context_text}"
    )

    clean_latest = payload.message.strip()
    valid_prior = [
        msg
        for msg in prior_msgs
        if isinstance(msg, dict) and msg.get("status") != "ai_unavailable" and str(msg.get("content") or "").strip()
    ]
    if valid_prior and valid_prior[-1].get("sender_role") == "client" and str(valid_prior[-1].get("content") or "").strip() == clean_latest:
        valid_prior = valid_prior[:-1]

    hist_lines: list[str] = []
    for msg in valid_prior[-8:]:
        who = "Client" if msg.get("sender_role") == "client" else "Client AI Twin"
        hist_lines.append(f"{who}: {str(msg['content']).strip()[:600]}")
    composed_prompt = (
        f"CONVERSATION_HISTORY:\n{chr(10).join(hist_lines) if hist_lines else '(New conversation)'}\n\n"
        f"LATEST_MESSAGE:\n{clean_latest}"
    )
    logger.info(
        "Client AI Twin stream start (conv_history=%d, memories=%d, prompt_chars=%d, fallback=%s).",
        len(hist_lines),
        len(ranked_memories),
        len(system_prompt) + len(composed_prompt),
        is_jsonb_fallback,
    )

    async def _ndjson_stream():
        final_text = ""
        ai_available = False
        err_msg: str | None = None
        async for evt in OrvynAdapter.stream_chat(
            user_message=payload.message,
            user_prompt=composed_prompt,
            system_prompt=system_prompt,
            twinbridge_role="client",
            settings=settings,
        ):
            if not evt.get("done"):
                yield json.dumps(evt, ensure_ascii=False) + "\n"
            else:
                ai_available = bool(evt.get("ai_available"))
                final_text = str(evt.get("full_text") or "")
                err_msg = evt.get("error")

                extracted_count = 0
                answered = list(discovery_state.get("answered_categories") or [])
                if ai_available and final_text and not cmd:
                    if discovery_state.get("last_question_category") and len(payload.message.strip().split()) >= 2:
                        lcat = str(discovery_state["last_question_category"])
                        if lcat not in answered:
                            answered.append(lcat)
                    try:
                        for sig in extract_deterministic_signals(payload.message, owner_role="client")[:3]:
                            row = await insert_client_memory(
                                client_id=current_user.id,
                                project_id=pid,
                                category=sig["category"],
                                content=sig["content"],
                                source_type="text_message",
                                evidence=f"Client streaming chat: {payload.message.strip()[:200]}",
                                confidence=sig["confidence"],
                                is_confirmed=False,
                                is_shareable_with_freelancer=False,
                                existing_memories=memories,
                                token=token,
                                settings=settings,
                                db_fn=supabase_user_request,
                            )
                            if row:
                                memories.insert(0, row)
                                extracted_count += 1
                            cat, _, _ = map_client_category(sig["category"])
                            if cat not in answered:
                                answered.append(cat)
                    except Exception as mem_exc:
                        logger.warning(
                            "Client AI Twin post-stream memory insert failed (%s).",
                            type(mem_exc).__name__,
                        )

                asked = list(discovery_state.get("asked_questions") or [])
                if discovery_state.get("status") == "active" and "?" in final_text:
                    q_candidate = final_text.rsplit("?", 1)[0].split("\n")[-1].split(".")[-1].strip()
                    if len(q_candidate) >= 6:
                        q_full = f"{q_candidate}?"
                        if q_full not in asked:
                            asked.append(q_full)
                        discovery_state["last_question_category"] = next_cat
                        discovery_state["last_question_text"] = q_full
                elif discovery_state.get("status") != "active":
                    discovery_state["last_question_category"] = None
                    discovery_state["last_question_text"] = None
                discovery_state["answered_categories"] = answered
                discovery_state["asked_questions"] = asked[-30:]
                try:
                    saved_disc = await save_discovery_state(
                        user_id=current_user.id,
                        owner_role="client",
                        state=discovery_state,
                        token=token,
                        settings=settings,
                        db_fn=supabase_user_request,
                    )
                except Exception:
                    saved_disc = discovery_state
                updated_progress = build_discovery_progress_summary(
                    memories=memories, discovery_state=saved_disc, owner_role="client"
                )

                saved_content = (
                    final_text
                    if (ai_available and final_text)
                    else f"Client AI Twin is currently unavailable: {err_msg or 'Unable to reach AI service.'}"
                )
                ai_msg_rows: list[dict[str, Any]] = []
                try:
                    if is_jsonb_fallback:
                        ai_msg_rows = [
                            await _append_general_personal_message(
                                client_id=current_user.id,
                                sender_role="client_ai_twin",
                                content=saved_content,
                                status_val="completed" if (ai_available and final_text) else "ai_unavailable",
                                model_name=evt.get("model"),
                                metadata={"orvyn_intent": routing.intent, "streamed": True},
                                token=token,
                                settings=settings,
                            )
                        ]
                    else:
                        ai_msg_rows = await supabase_user_request(
                            "POST",
                            "client_ai_messages",
                            token,
                            settings,
                            json_body={
                                "conversation_id": clean_cid,
                                "client_id": current_user.id,
                                "project_id": pid,
                                "sender_role": "client_ai_twin",
                                "content": saved_content,
                                "model_name": evt.get("model"),
                                "status": "completed" if (ai_available and final_text) else "ai_unavailable",
                                "metadata": {"orvyn_intent": routing.intent, "streamed": True},
                            },
                            prefer="return=representation",
                        )
                except Exception:
                    ai_msg_rows = []
                terminal = {
                    **evt,
                    "conversation": conv,
                    "user_message": user_msg_rows[0] if user_msg_rows else None,
                    "ai_message": ai_msg_rows[0] if ai_msg_rows else None,
                    "memory_updates": {"extracted": extracted_count},
                    "discovery": {
                        "status": updated_progress["status"],
                        "progress_percent": updated_progress["progress_percent"],
                        "completed_categories_count": updated_progress["completed_categories_count"],
                        "total_categories": updated_progress["total_categories"],
                        "missing_categories": updated_progress["missing_categories"],
                    },
                }
                yield json.dumps(terminal, ensure_ascii=False) + "\n"

    return StreamingResponse(
        _ndjson_stream(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/projects/{project_id}/knowledge", summary="Get Categorized Client Knowledge")
async def get_project_knowledge(
    project_id: str,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_owned_project(project_id, current_user.id, token, settings)
    pid = project["id"]
    memories = await supabase_user_request(
        "GET", "client_memory", token, settings, params={"project_id": f"eq.{pid}", "order": "created_at.desc"}
    )
    rows = memories if isinstance(memories, list) else []
    return {
        "confirmed": [m for m in rows if m.get("is_confirmed")],
        "unconfirmed": [m for m in rows if not m.get("is_confirmed")],
    }


@router.post("/projects/{project_id}/facts", status_code=status.HTTP_201_CREATED, summary="Store Unconfirmed Client Fact")
async def create_client_fact(
    project_id: str,
    payload: ClientFactCreateRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_owned_project(project_id, current_user.id, token, settings)
    pid = project["id"]
    created = await supabase_user_request(
        "POST",
        "client_memory",
        token,
        settings,
        json_body={
            "project_id": pid,
            "client_id": current_user.id,
            "memory_type": payload.memory_type,
            "source_type": payload.source_type,
            "content": payload.content.strip(),
            "is_confirmed": False,
            "is_shareable_with_freelancer": payload.is_shareable_with_freelancer,
        },
        prefer="return=representation",
    )
    mem = created[0] if isinstance(created, list) and created else {}
    if mem.get("id"):
        await supabase_user_request(
            "POST",
            "client_ai_fact_history",
            token,
            settings,
            json_body={
                "memory_id": mem["id"],
                "client_id": current_user.id,
                "project_id": pid,
                "fact_category": payload.memory_type,
                "previous_value": None,
                "new_value": payload.content.strip(),
                "confirmation_status": "unconfirmed",
                "changed_by": current_user.id,
            },
            prefer="return=minimal",
        )
    return {"fact": mem}


@router.get("/discovery", summary="Get Client Personal Discovery Status & Learned Profile")
async def get_client_discovery_status(
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    memories = await _safe_supabase_get(
        "client_memory",
        token,
        settings,
        {"client_id": f"eq.{current_user.id}", "order": "created_at.desc", "limit": "120"},
    )
    active_memories = [m for m in memories if m.get("memory_status", "active") == "active"]
    disc_state = await get_discovery_state(
        user_id=current_user.id, owner_role="client", token=token, settings=settings, db_fn=supabase_user_request
    )
    summary = build_discovery_progress_summary(
        memories=active_memories, discovery_state=disc_state, owner_role="client"
    )
    events = await _safe_supabase_get(
        "ai_learning_events",
        token,
        settings,
        {"owner_user_id": f"eq.{current_user.id}", "owner_role": "eq.client", "order": "created_at.desc", "limit": "20"},
    )
    return {
        "discovery": {
            "status": summary["status"],
            "progress_percent": summary["progress_percent"],
            "completed_categories_count": summary["completed_categories_count"],
            "total_categories": summary["total_categories"],
            "answered_categories": summary["answered_categories"],
            "missing_categories": summary["missing_categories"],
            "last_question_category": summary["last_question_category"],
            "last_question_text": summary["last_question_text"],
        },
        "confirmed": [m for m in active_memories if m.get("is_confirmed")],
        "unconfirmed": [m for m in active_memories if not m.get("is_confirmed")],
        "learned_by_category": summary["grouped_memories"],
        "recent_learning_events": events,
    }


@router.post("/discovery", summary="Start, Pause, Resume, or Stop Personal Discovery Interview")
async def control_client_discovery(
    payload: DiscoveryControlRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    disc_state = await get_discovery_state(
        user_id=current_user.id, owner_role="client", token=token, settings=settings, db_fn=supabase_user_request
    )
    status_map = {"start": "active", "resume": "active", "pause": "paused", "stop": "stopped"}
    disc_state["status"] = status_map[payload.action]
    if payload.action in ("pause", "stop"):
        disc_state["last_question_category"] = None
        disc_state["last_question_text"] = None

    saved = await save_discovery_state(
        user_id=current_user.id, owner_role="client", state=disc_state, token=token, settings=settings, db_fn=supabase_user_request
    )
    memories = await _safe_supabase_get(
        "client_memory",
        token,
        settings,
        {"client_id": f"eq.{current_user.id}", "order": "created_at.desc", "limit": "120"},
    )
    summary = build_discovery_progress_summary(
        memories=[m for m in memories if m.get("memory_status", "active") == "active"],
        discovery_state=saved,
        owner_role="client",
    )
    return {
        "action": payload.action,
        "discovery": {
            "status": summary["status"],
            "progress_percent": summary["progress_percent"],
            "completed_categories_count": summary["completed_categories_count"],
            "total_categories": summary["total_categories"],
            "answered_categories": summary["answered_categories"],
            "missing_categories": summary["missing_categories"],
        },
    }


@router.post("/design-feedback", status_code=status.HTTP_201_CREATED, summary="Record Design Selection or Rejection Learning")
async def record_client_design_feedback(
    payload: DesignFeedbackRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_owned_project(payload.project_id, current_user.id, token, settings)
    pid = str(project["id"])

    if payload.reference_id:
        clean_rid = _validate_uuid(payload.reference_id, "reference_id")
        try:
            await supabase_user_request(
                "PATCH",
                "design_references",
                token,
                settings,
                params={"id": f"eq.{clean_rid}", "project_id": f"eq.{pid}"},
                json_body={
                    "selection_status": payload.decision,
                    "client_notes": payload.reason.strip(),
                    "selected_by": current_user.id,
                    "selected_at": datetime.now(timezone.utc).isoformat(),
                },
                prefer="return=minimal",
            )
        except HTTPException:
            pass

    outcome = await record_selection_or_decision_feedback(
        client_id=current_user.id,
        project_id=pid,
        source_type="design_reference",
        decision=payload.decision,
        item_title=payload.design_title,
        item_description=payload.design_description,
        style_tags=payload.style_tags,
        reason=payload.reason,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    return {
        "project_id": pid,
        "decision": payload.decision,
        "learned_evidence": outcome["recorded"],
        "pattern_detected": outcome["pattern_detected"],
        "traits": outcome["traits"],
    }


@router.get("/facts/all", summary="List Client Personal Knowledge Across All Projects")
async def list_all_client_facts(
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    rows = await supabase_user_request(
        "GET",
        "client_memory",
        token,
        settings,
        params={"client_id": f"eq.{current_user.id}", "order": "created_at.desc", "limit": "100"},
    )
    items = rows if isinstance(rows, list) else []
    return {
        "confirmed": [m for m in items if m.get("is_confirmed")],
        "unconfirmed": [m for m in items if not m.get("is_confirmed")],
    }


@router.patch("/facts/{fact_id}", summary="Confirm, Reject, or Update a Client Memory Fact")
async def update_client_fact(
    fact_id: str,
    payload: dict[str, Any],
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(fact_id, "fact_id")
    existing = await supabase_user_request(
        "GET",
        "client_memory",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "client_id": f"eq.{current_user.id}", "limit": "1"},
    )
    if not isinstance(existing, list) or not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory fact not found.")
    fact = existing[0]

    update_fields: dict[str, Any] = {}
    if "is_confirmed" in payload:
        update_fields["is_confirmed"] = bool(payload["is_confirmed"])
    if "is_shareable_with_freelancer" in payload:
        update_fields["is_shareable_with_freelancer"] = bool(payload["is_shareable_with_freelancer"])
    if isinstance(payload.get("content"), str) and payload["content"].strip():
        update_fields["content"] = payload["content"].strip()[:1000]
    if not update_fields:
        return {"fact": fact}

    effective_confirmed = update_fields.get("is_confirmed", bool(fact.get("is_confirmed")))
    effective_shareable = (
        update_fields.get("is_shareable_with_freelancer", bool(fact.get("is_shareable_with_freelancer")))
        if effective_confirmed
        else False
    )
    if "is_confirmed" in update_fields or "is_shareable_with_freelancer" in update_fields:
        update_fields["is_shareable_with_freelancer"] = effective_shareable
        update_fields["privacy_status"] = "project_shareable" if effective_shareable else "private"

    updated = await supabase_user_request(
        "PATCH",
        "client_memory",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "client_id": f"eq.{current_user.id}"},
        json_body=update_fields,
        prefer="return=representation",
    )
    new_fact = updated[0] if isinstance(updated, list) and updated else fact
    status_label = str(
        payload.get("status_label")
        or ("confirmed" if new_fact.get("is_confirmed") else "rejected")
    )
    if fact.get("project_id"):
        try:
            await supabase_user_request(
                "POST",
                "client_ai_fact_history",
                token,
                settings,
                json_body={
                    "memory_id": clean_id,
                    "client_id": current_user.id,
                    "project_id": fact["project_id"],
                    "fact_category": fact.get("memory_type", "preference"),
                    "previous_value": fact.get("content"),
                    "new_value": new_fact.get("content"),
                    "confirmation_status": status_label,
                    "changed_by": current_user.id,
                },
                prefer="return=minimal",
            )
        except HTTPException:
            pass
    all_mems = await _safe_supabase_get(
        "client_memory", token, settings, {"client_id": f"eq.{current_user.id}", "limit": "60"}
    )
    await sync_personal_ai_profile_from_memories(
        user_id=current_user.id,
        owner_role="client",
        memories=all_mems,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    return {"fact": new_fact}


@router.delete("/facts/{fact_id}", summary="Delete a Client Memory Fact")
async def delete_client_fact(
    fact_id: str,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(fact_id, "fact_id")
    await supabase_user_request(
        "DELETE",
        "client_memory",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "client_id": f"eq.{current_user.id}"},
    )
    return {"deleted": True, "fact_id": clean_id}


@router.get("/projects/{project_id}/facts/history", summary="Get Client Fact Audit History")
async def get_client_fact_history(
    project_id: str,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_owned_project(project_id, current_user.id, token, settings)
    rows = await supabase_user_request(
        "GET",
        "client_ai_fact_history",
        token,
        settings,
        params={"project_id": f"eq.{project['id']}", "order": "created_at.desc"},
    )
    return {"history": rows if isinstance(rows, list) else []}


@router.post("/projects/{project_id}/requirements/draft", status_code=status.HTTP_201_CREATED)
async def create_requirement_draft(
    project_id: str,
    payload: RequirementDraftCreateRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_owned_project(project_id, current_user.id, token, settings)
    rows = await supabase_user_request(
        "POST",
        "requirements",
        token,
        settings,
        json_body={
            "project_id": project["id"],
            "created_by": current_user.id,
            "title": payload.title.strip(),
            "description": payload.description.strip(),
            "category": payload.category,
            "priority": payload.priority,
            "status": "draft",
        },
        prefer="return=representation",
    )
    return {"requirement": rows[0] if isinstance(rows, list) and rows else None}


@router.get("/projects/{project_id}/requirements")
async def list_ai_twin_requirements(
    project_id: str,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_owned_project(project_id, current_user.id, token, settings)
    rows = await supabase_user_request(
        "GET", "requirements", token, settings, params={"project_id": f"eq.{project['id']}", "order": "created_at.desc"}
    )
    return {"requirements": rows if isinstance(rows, list) else []}


@router.post("/projects/{project_id}/suggestions", status_code=status.HTTP_201_CREATED)
async def create_design_suggestion(
    project_id: str,
    payload: DesignSuggestionCreateRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_owned_project(project_id, current_user.id, token, settings)
    rows = await supabase_user_request(
        "POST",
        "ai_suggestions",
        token,
        settings,
        json_body={
            "project_id": project["id"],
            "agent_type": "client_ai_twin",
            "title": payload.title.strip(),
            "problem_addressed": payload.problem_addressed.strip(),
            "recommended_solution": payload.recommended_solution.strip(),
            "advantages": payload.advantages,
            "limitations": payload.limitations,
            "estimated_complexity": payload.estimated_complexity,
            "status": "pending",
            "created_by": current_user.id,
            "suggestion_type": "design",
            "suggestion_content": payload.recommended_solution.strip(),
        },
        prefer="return=representation",
    )
    return {"suggestion": rows[0] if isinstance(rows, list) and rows else None}


@router.get("/projects/{project_id}/suggestions")
async def list_design_suggestions(
    project_id: str,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_owned_project(project_id, current_user.id, token, settings)
    rows = await supabase_user_request(
        "GET", "ai_suggestions", token, settings, params={"project_id": f"eq.{project['id']}", "order": "created_at.desc"}
    )
    return {"suggestions": rows if isinstance(rows, list) else []}


@router.patch("/suggestions/{suggestion_id}")
async def decide_design_suggestion(
    suggestion_id: str,
    payload: DesignSuggestionDecisionRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_sid = _validate_uuid(suggestion_id, "suggestion_id")
    db_status_map = {"approved": "accepted", "rejected": "rejected", "superseded": "modified"}
    rows = await supabase_user_request(
        "PATCH",
        "ai_suggestions",
        token,
        settings,
        params={"id": f"eq.{clean_sid}"},
        json_body={
            "status": db_status_map[payload.status],
            "reviewed_by": current_user.id,
            "reviewed_at": datetime.now(timezone.utc).isoformat(),
        },
        prefer="return=representation",
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Suggestion not found or access denied.")
    sugg = rows[0]
    if sugg.get("project_id") and payload.status in ("approved", "rejected"):
        await record_selection_or_decision_feedback(
            client_id=current_user.id,
            project_id=str(sugg["project_id"]),
            source_type="ai_suggestion",
            decision=payload.status,
            item_title=str(sugg.get("title") or "Design Suggestion"),
            item_description=str(sugg.get("recommended_solution") or ""),
            token=token,
            settings=settings,
        )
    return {"suggestion": sugg}


@router.post("/approvals", status_code=status.HTTP_201_CREATED)
async def create_approval_request(
    payload: ApprovalCreatePayload,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_owned_project(payload.project_id, current_user.id, token, settings)
    type_map = {
        "requirement": "requirement_approval",
        "design": "design_approval",
        "deadline": "deadline_change",
        "budget": "budget_change",
        "scope_change": "scope_change",
    }
    rows = await supabase_user_request(
        "POST",
        "approvals",
        token,
        settings,
        json_body={
            "project_id": project["id"],
            "requested_by_user_id": current_user.id,
            "requested_by_agent": "client_ai_twin",
            "approval_type": type_map[payload.approval_type],
            "entity_type": payload.entity_type,
            "entity_id": _validate_uuid(payload.entity_id, "entity_id") if payload.entity_id else None,
            "summary": payload.summary.strip(),
            "status": "pending",
        },
        prefer="return=representation",
    )
    return {"approval": rows[0] if isinstance(rows, list) and rows else None}


@router.get("/approvals")
async def list_approvals(
    project_id: str | None = None,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    params: dict[str, str] = {"order": "created_at.desc"}
    if project_id:
        params["project_id"] = f"eq.{_validate_uuid(project_id, 'project_id')}"
    rows = await supabase_user_request("GET", "approvals", token, settings, params=params)
    return {"approvals": rows if isinstance(rows, list) else []}


@router.post("/approvals/{approval_id}/respond")
async def respond_to_approval(
    approval_id: str,
    payload: ApprovalRespondPayload,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_aid = _validate_uuid(approval_id, "approval_id")
    rows = await supabase_user_request(
        "PATCH",
        "approvals",
        token,
        settings,
        params={"id": f"eq.{clean_aid}"},
        json_body={
            "status": payload.decision,
            "decided_by": current_user.id,
            "decision_note": payload.decision_note.strip(),
            "decided_at": datetime.now(timezone.utc).isoformat(),
        },
        prefer="return=representation",
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Approval not found or access denied.")
    app_row = rows[0]
    if app_row.get("project_id") and payload.decision in ("approved", "rejected"):
        await record_selection_or_decision_feedback(
            client_id=current_user.id,
            project_id=str(app_row["project_id"]),
            source_type="approval",
            decision=payload.decision,
            item_title=str(app_row.get("summary") or app_row.get("approval_type") or "Approval"),
            reason=payload.decision_note,
            token=token,
            settings=settings,
        )
    return {"approval": app_row}


@router.post("/projects/{project_id}/freelancer-answer", summary="Answer Freelancer Question from Confirmed Shareable Facts Only")
async def answer_freelancer_question(
    project_id: str,
    payload: FreelancerQuestionRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_pid = _validate_uuid(project_id, "project_id")
    projects = await supabase_user_request(
        "GET", "projects", token, settings, params={"id": f"eq.{clean_pid}", "limit": "1"}
    )
    if not isinstance(projects, list) or not projects:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to access this project.")
    project = projects[0]

    # Verify caller is the owning client OR an accepted member on this project
    is_owner = str(project.get("client_id") or "") == current_user.id
    if not is_owner:
        members = await _safe_supabase_get(
            "project_members",
            token,
            settings,
            {
                "project_id": f"eq.{clean_pid}",
                "user_id": f"eq.{current_user.id}",
                "invitation_status": "eq.accepted",
                "limit": "1",
            },
        )
        if not members:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only accepted project members or the project owner can query Client AI Twin.",
            )

    memories = await fetch_authorized_shareable_client_memories(
        project_id=clean_pid,
        client_id=str(project.get("client_id") or ""),
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    reqs = await _safe_supabase_get(
        "requirements",
        token,
        settings,
        {"project_id": f"eq.{clean_pid}", "status": "eq.approved"},
    )
    proj_reqs = await _safe_supabase_get(
        "project_requirements",
        token,
        settings,
        {"project_id": f"eq.{clean_pid}", "confirmation_status": "in.(approved,confirmed)"},
    )
    approvals = await _safe_supabase_get(
        "approvals",
        token,
        settings,
        {"project_id": f"eq.{clean_pid}", "status": "eq.approved"},
    )

    ai_res = await ClientAiTwinService(settings).answer_freelancer_question(
        question=payload.question,
        project=project,
        memories=memories,
        requirements=[*reqs, *proj_reqs],
        approvals=approvals,
    )
    if not ai_res.ai_available or ai_res.structured_response is None:
        return {
            "is_ai_generated": True,
            "ai_available": False,
            "assistant_name": "Client AI Twin",
            "confirmed": False,
            "answer": (
                "Client AI Twin is currently unavailable to answer this question. "
                "Please retry once the AI service is available."
            ),
            "structured_response": None,
            "error": ai_res.error,
        }

    structured = ai_res.structured_response
    return {
        "is_ai_generated": True,
        "ai_available": True,
        "assistant_name": "Client AI Twin",
        "confirmed": not structured.requires_client_approval,
        "answer": structured.response_text,
        "structured_response": structured.model_dump(),
    }
