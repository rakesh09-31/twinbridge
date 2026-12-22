"""Client Workspace API: Connected Freelancers list & Client -> Freelancer AI Assistant chat + discovery."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
import httpx
from pydantic import BaseModel, ConfigDict, Field

from app.api.routes.domain import _validate_uuid, supabase_user_request
from app.core.auth import get_bearer_token, get_current_user, get_supabase_service_headers, require_role
from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser
from app.services.learning_engine import (
    fetch_authorized_shareable_client_memories,
    fetch_authorized_shareable_freelancer_memories,
    insert_client_memory,
)
from app.services.ai_provider import get_active_model_name, get_ai_provider
from app.services.ollama import sanitize_untrusted_text
from app.services.orvyn_adapter import OrvynAdapter, OrvynIntentResult
from app.services.project_discovery_service import (
    build_structured_project_brief,
    classify_freelancer_chat_intent,
    default_discovery_state,
    enforce_reply_safety_and_quality,
    extract_and_merge_requirements,
    format_project_brief_markdown,
    pick_next_discovery_question,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/client", tags=["client-workspace"])


class ClientToFreelancerAiRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    freelancer_id: str
    message: str = Field(..., min_length=1, max_length=3000)
    history: list[dict[str, str]] = Field(default_factory=list, max_length=20)


class ConfirmProjectBriefRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    freelancer_id: str
    project: str | None = Field(default=None, max_length=160)
    business: str | None = Field(default=None, max_length=160)
    objective: str | None = Field(default=None, max_length=600)
    features: list[str] | None = None
    payment_requirements: str | None = Field(default=None, max_length=300)
    design_preferences: str | None = Field(default=None, max_length=300)
    brand_colours: str | None = Field(default=None, max_length=200)
    budget: str | None = Field(default=None, max_length=160)
    deadline: str | None = Field(default=None, max_length=160)
    notes: str | None = Field(default=None, max_length=1000)


async def _safe_get(
    table: str,
    token: str,
    settings: Settings,
    params: dict[str, str],
) -> list[dict[str, Any]]:
    try:
        rows = await supabase_user_request("GET", table, token, settings, params=params)
        return rows if isinstance(rows, list) else []
    except Exception as exc:
        logger.warning("Optional Supabase lookup failed (table=%s, error=%s).", table, type(exc).__name__)
        return []


def _conv_title_for_freelancer_ai(freelancer_id: str, freelancer_name: str) -> str:
    return f"freelancer_ai:{freelancer_id} | {sanitize_untrusted_text(freelancer_name, 80)}"


def _state_storage_key(project_id: str, freelancer_id: str) -> str:
    return f"{project_id}:{freelancer_id}"


async def _verify_client_and_freelancer_access(
    *,
    project_id: str,
    freelancer_id: str,
    client_id: str,
    token: str,
    settings: Settings,
) -> tuple[str, str, dict[str, Any], dict[str, Any]]:
    pid = _validate_uuid(project_id, "project_id")
    fid = _validate_uuid(freelancer_id, "freelancer_id")

    projects = await _safe_get(
        "projects",
        token,
        settings,
        {"id": f"eq.{pid}", "client_id": f"eq.{client_id}", "limit": "1"},
    )
    if not projects:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the owning client can query the Freelancer AI Assistant for this project.",
        )
    project = projects[0]

    members = await _safe_get(
        "project_members",
        token,
        settings,
        {
            "project_id": f"eq.{pid}",
            "user_id": f"eq.{fid}",
            "invitation_status": "eq.accepted",
            "limit": "1",
        },
    )
    if not members:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Selected freelancer is not an accepted member of this project.",
        )

    freelancer_profiles: list[dict[str, Any]] = []
    if settings.effective_secret_key and settings.is_supabase_configured:
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(
                    f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
                    headers=get_supabase_service_headers(settings),
                    params={
                        "id": f"eq.{fid}",
                        "select": "id,full_name,username,primary_skill,skills,bio",
                        "limit": "1",
                    },
                )
                if resp.status_code == 200 and isinstance(resp.json(), list):
                    freelancer_profiles = resp.json()
        except Exception:
            freelancer_profiles = []
    if not freelancer_profiles:
        freelancer_profiles = await _safe_get(
            "profiles",
            token,
            settings,
            {"id": f"eq.{fid}", "select": "id,full_name,username,primary_skill,skills,bio", "limit": "1"},
        )
    f_prof = freelancer_profiles[0] if freelancer_profiles else {}
    return pid, fid, project, f_prof


async def _load_persistent_freelancer_ai_session(
    *,
    project_id: str,
    freelancer_id: str,
    freelancer_name: str,
    client_id: str,
    token: str,
    settings: Settings,
    create_if_missing: bool = False,
) -> tuple[dict[str, Any] | None, list[dict[str, Any]], dict[str, Any]]:
    """Load (or create) persistent Supabase conversation + messages + discovery_state."""
    prefix = f"freelancer_ai:{freelancer_id}"
    convs = await _safe_get(
        "conversations",
        token,
        settings,
        {
            "project_id": f"eq.{project_id}",
            "conversation_type": "eq.client_to_freelancer_ai",
            "visibility_scope": "eq.client_private",
            "order": "updated_at.desc",
            "limit": "20",
        },
    )
    conv = next(
        (c for c in convs if isinstance(c, dict) and str(c.get("title") or "").startswith(prefix)),
        None,
    )
    if conv is None and create_if_missing:
        try:
            created = await supabase_user_request(
                "POST",
                "conversations",
                token,
                settings,
                json_body={
                    "project_id": project_id,
                    "created_by": client_id,
                    "title": _conv_title_for_freelancer_ai(freelancer_id, freelancer_name),
                    "conversation_type": "client_to_freelancer_ai",
                    "visibility_scope": "client_private",
                    "status": "active",
                },
                prefer="return=representation",
            )
            if isinstance(created, list) and created:
                conv = created[0]
        except Exception:
            conv = None

    messages: list[dict[str, Any]] = []
    state_from_msg: dict[str, Any] | None = None
    if conv and conv.get("id"):
        cid = str(conv["id"])
        raw_msgs = await _safe_get(
            "messages",
            token,
            settings,
            {"conversation_id": f"eq.{cid}", "order": "created_at.asc", "limit": "80"},
        )
        messages = [m for m in raw_msgs if isinstance(m, dict)]
        for m in reversed(messages):
            meta = m.get("metadata")
            if isinstance(meta, dict) and isinstance(meta.get("discovery_state"), dict):
                state_from_msg = meta["discovery_state"]
                break

    # Also check client_ai_twins.ai_preferences backup state
    twin_rows = await _safe_get(
        "client_ai_twins",
        token,
        settings,
        {"client_id": f"eq.{client_id}", "limit": "1"},
    )
    twin_prefs = (
        dict(twin_rows[0].get("ai_preferences") or {})
        if twin_rows and isinstance(twin_rows[0].get("ai_preferences"), dict)
        else {}
    )
    disc_map = dict(twin_prefs.get("project_discovery_states") or {})
    state_from_twin = disc_map.get(_state_storage_key(project_id, freelancer_id))

    resolved_state = state_from_msg or (state_from_twin if isinstance(state_from_twin, dict) else None)
    if not isinstance(resolved_state, dict):
        resolved_state = default_discovery_state(project_id, freelancer_id, freelancer_name)
    else:
        resolved_state = {**default_discovery_state(project_id, freelancer_id, freelancer_name), **resolved_state}
        resolved_state["freelancer_name"] = freelancer_name

    return conv, messages, resolved_state


async def _persist_discovery_state_backup(
    *,
    client_id: str,
    project_id: str,
    freelancer_id: str,
    state: dict[str, Any],
    token: str,
    settings: Settings,
) -> None:
    """Persist structured discovery state in client_ai_twins.ai_preferences (client-private only)."""
    try:
        rows = await _safe_get(
            "client_ai_twins", token, settings, {"client_id": f"eq.{client_id}", "limit": "1"}
        )
        prefs = dict(rows[0].get("ai_preferences") or {}) if rows and isinstance(rows[0].get("ai_preferences"), dict) else {}
        disc_map = dict(prefs.get("project_discovery_states") or {})
        disc_map[_state_storage_key(project_id, freelancer_id)] = state
        prefs["project_discovery_states"] = disc_map
        await supabase_user_request(
            "POST",
            "client_ai_twins",
            token,
            settings,
            params={"on_conflict": "client_id"},
            json_body={"client_id": client_id, "ai_preferences": prefs},
            prefer="resolution=merge-duplicates,return=minimal",
        )
    except Exception:
        pass


async def _persist_freelancer_ai_turn(
    *,
    conv: dict[str, Any] | None,
    project_id: str,
    freelancer_id: str,
    client_id: str,
    user_content: str,
    ai_content: str,
    model_name: str,
    intent: str,
    discovery_state: dict[str, Any],
    token: str,
    settings: Settings,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Persist both client message and AI reply into Supabase messages + discovery backup."""
    user_msg: dict[str, Any] | None = None
    ai_msg: dict[str, Any] | None = None

    if conv and conv.get("id"):
        cid = str(conv["id"])
        try:
            u_rows = await supabase_user_request(
                "POST",
                "messages",
                token,
                settings,
                json_body={
                    "conversation_id": cid,
                    "project_id": project_id,
                    "sender_id": client_id,
                    "sender_type": "client",
                    "is_ai_generated": False,
                    "source_channel": "in_app",
                    "content": user_content,
                    "message_type": "text",
                    "metadata": {"intent": intent},
                },
                prefer="return=representation",
            )
            if isinstance(u_rows, list) and u_rows:
                user_msg = u_rows[0]
        except Exception:
            user_msg = None

        try:
            a_rows = await supabase_user_request(
                "POST",
                "messages",
                token,
                settings,
                json_body={
                    "conversation_id": cid,
                    "project_id": project_id,
                    "sender_id": None,
                    "sender_type": "freelancer_ai_assistant",
                    "is_ai_generated": True,
                    "source_channel": "in_app",
                    "content": ai_content,
                    "message_type": "ai_response",
                    "metadata": {
                        "model": model_name,
                        "intent": intent,
                        "discovery_state": discovery_state,
                        "project_brief": discovery_state.get("project_brief"),
                    },
                },
                prefer="return=representation",
            )
            if isinstance(a_rows, list) and a_rows:
                ai_msg = a_rows[0]
        except Exception:
            ai_msg = None

    await _persist_discovery_state_backup(
        client_id=client_id,
        project_id=project_id,
        freelancer_id=freelancer_id,
        state=discovery_state,
        token=token,
        settings=settings,
    )
    return user_msg, ai_msg


async def _persist_confirmed_project_brief(
    *,
    project_id: str,
    client_id: str,
    brief: dict[str, Any],
    token: str,
    settings: Settings,
) -> int:
    """Save client-confirmed Project Brief into project_requirements & client_memory (never touches freelancer memory or acceptance)."""
    now_iso = datetime.now(timezone.utc).isoformat()
    saved_count = 0

    brief_summary_desc = (
        f"Project: {brief.get('project', 'Project')} | "
        f"Business: {brief.get('business', 'To be confirmed')} | "
        f"Objective: {brief.get('objective', '')} | "
        f"Features: {', '.join(brief.get('features') or [])} | "
        f"Payment: {brief.get('payment_requirements', 'To be confirmed')} | "
        f"Design: {brief.get('design_preferences', 'To be confirmed')} | "
        f"Proposed Budget: {brief.get('budget', 'Not provided')} | "
        f"Expected Deadline: {brief.get('deadline', 'Not provided')}"
    )[:1200]

    items: list[tuple[str, str, str]] = [
        (f"Confirmed Project Brief: {brief.get('project', 'Project')}", brief_summary_desc, "high"),
    ]
    for feat in (brief.get("features") or [])[:6]:
        clean_feat = str(feat).strip()
        if clean_feat:
            items.append((f"Feature: {clean_feat[:90]}", clean_feat, "medium"))

    for title, desc, prio in items:
        try:
            rows = await supabase_user_request(
                "POST",
                "project_requirements",
                token,
                settings,
                json_body={
                    "project_id": project_id,
                    "requirement_title": title[:120],
                    "requirement_description": desc[:1000],
                    "priority": prio,
                    "confirmation_status": "approved",
                    "created_by": client_id,
                    "approved_by": client_id,
                    "approved_at": now_iso,
                },
                prefer="return=representation",
            )
            if isinstance(rows, list) and rows:
                saved_count += 1
        except Exception:
            pass

    # Save client-owned shareable project requirement fact (never freelancer memory)
    try:
        existing_c = await _safe_get(
            "client_memory",
            token,
            settings,
            {"client_id": f"eq.{client_id}", "limit": "50"},
        )
        await insert_client_memory(
            client_id=client_id,
            project_id=project_id,
            category="project_requirements",
            content=brief_summary_desc[:900],
            source_type="approval",
            evidence="Confirmed Project Brief by client in Freelancer AI workspace",
            confidence=0.95,
            is_confirmed=True,
            is_shareable_with_freelancer=True,
            existing_memories=existing_c,
            token=token,
            settings=settings,
            db_fn=supabase_user_request,
        )
    except Exception:
        pass

    return saved_count


@router.get("/connected-freelancers", summary="List Connected Freelancers for Client Home")
async def list_connected_freelancers(
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Return freelancers connected to the authenticated client via accepted project memberships."""
    projects_raw = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"client_id": f"eq.{current_user.id}", "category": "neq.direct_message", "order": "updated_at.desc"},
    )
    projects = projects_raw if isinstance(projects_raw, list) else []
    if not projects:
        return {"connections": []}

    proj_by_id = {str(p["id"]): p for p in projects if p.get("id")}
    pids = list(proj_by_id.keys())
    in_clause = f"in.({','.join(pids)})"

    members_raw = await supabase_user_request(
        "GET",
        "project_members",
        token,
        settings,
        params={
            "project_id": in_clause,
            "invitation_status": "eq.accepted",
            "select": "project_id,user_id,member_role,invitation_status",
        },
    )
    members = members_raw if isinstance(members_raw, list) else []
    accepted_links = [
        m for m in members if m.get("user_id") and str(m["user_id"]) != current_user.id
    ]
    if not accepted_links:
        return {"connections": []}

    freelancer_ids = list({str(m["user_id"]) for m in accepted_links})
    f_in = f"in.({','.join(freelancer_ids)})"

    profiles: list[dict[str, Any]] = []
    if settings.effective_secret_key and settings.is_supabase_configured:
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(
                    f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
                    headers=get_supabase_service_headers(settings),
                    params={
                        "id": f_in,
                        "select": "id,full_name,username,avatar_url,primary_skill,skills,role",
                    },
                )
                if resp.status_code == 200 and isinstance(resp.json(), list):
                    profiles = resp.json()
        except Exception:
            profiles = []

    if not profiles:
        profiles = await _safe_get(
            "profiles",
            token,
            settings,
            {
                "id": f_in,
                "select": "id,full_name,username,avatar_url,primary_skill,skills,role",
            },
        )
    prof_by_id = {str(p["id"]): p for p in profiles if p.get("id")}

    convs = await _safe_get(
        "conversations",
        token,
        settings,
        {"project_id": in_clause, "order": "updated_at.desc"},
    )
    human_convs = [
        c
        for c in convs
        if not c.get("conversation_type") or c.get("conversation_type") == "human_to_human"
    ]
    conv_by_proj: dict[str, dict[str, Any]] = {}
    for c in human_convs or convs:
        pid = str(c.get("project_id") or "")
        if pid and pid not in conv_by_proj:
            conv_by_proj[pid] = c

    conv_ids = [str(c["id"]) for c in conv_by_proj.values() if c.get("id")]
    last_msg_by_conv: dict[str, dict[str, Any]] = {}
    unread_by_conv: dict[str, int] = {}
    if conv_ids:
        recent_msgs = await _safe_get(
            "messages",
            token,
            settings,
            {
                "conversation_id": f"in.({','.join(conv_ids)})",
                "order": "created_at.desc",
                "limit": "120",
            },
        )
        for m in recent_msgs:
            cid = str(m.get("conversation_id") or "")
            if not cid:
                continue
            if cid not in last_msg_by_conv:
                last_msg_by_conv[cid] = m
            if str(m.get("sender_id") or "") != current_user.id and m.get("is_read") is False:
                unread_by_conv[cid] = unread_by_conv.get(cid, 0) + 1

    connections: list[dict[str, Any]] = []
    for link in accepted_links:
        pid = str(link["project_id"])
        fid = str(link["user_id"])
        proj = proj_by_id.get(pid)
        prof = prof_by_id.get(fid)
        if not proj or not prof:
            continue
        conv = conv_by_proj.get(pid)
        cid = str(conv["id"]) if conv and conv.get("id") else None
        last_msg = last_msg_by_conv.get(cid or "")
        last_activity = (
            (last_msg or {}).get("created_at")
            or (conv or {}).get("updated_at")
            or proj.get("updated_at")
            or ""
        )
        connections.append(
            {
                "freelancer_id": fid,
                "full_name": prof.get("full_name") or prof.get("username") or "Freelancer",
                "username": prof.get("username") or fid[:8],
                "avatar_url": prof.get("avatar_url"),
                "primary_skill": prof.get("primary_skill") or "Specialist",
                "skills": list(prof.get("skills") or []),
                "project_id": pid,
                "project_title": proj.get("title") or proj.get("project_title") or "Untitled Project",
                "project_status": proj.get("status") or "open",
                "connection_status": "connected",
                "conversation_id": cid,
                "has_messages": bool(last_msg),
                "last_message_preview": str((last_msg or {}).get("content") or "")[:120],
                "last_message_at": last_activity,
                "unread_count": unread_by_conv.get(cid, 0) if cid else 0,
            }
        )

    # Sort strictly: connections with actual messages first (by latest message timestamp desc),
    # then connections without messages (by fallback conversation/project timestamp desc),
    # with a deterministic tie-breaker on username + project_id.
    connections.sort(key=lambda item: (item.get("username") or "", item.get("project_id") or ""))
    connections.sort(
        key=lambda item: (1 if item.get("has_messages") else 0, item.get("last_message_at") or ""),
        reverse=True,
    )
    return {"connections": connections}


@router.get("/freelancer-ai/conversation", summary="Load Persistent Client -> Freelancer AI History & Discovery State")
async def get_freelancer_ai_conversation_for_client(
    project_id: str = Query(...),
    freelancer_id: str = Query(...),
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Load persisted conversation messages and project discovery state from Supabase."""
    pid, fid, _project, f_prof = await _verify_client_and_freelancer_access(
        project_id=project_id,
        freelancer_id=freelancer_id,
        client_id=current_user.id,
        token=token,
        settings=settings,
    )
    f_name = f_prof.get("full_name") or f_prof.get("username") or "Freelancer"
    conv, messages, state = await _load_persistent_freelancer_ai_session(
        project_id=pid,
        freelancer_id=fid,
        freelancer_name=f_name,
        client_id=current_user.id,
        token=token,
        settings=settings,
        create_if_missing=False,
    )
    return {
        "conversation": conv,
        "messages": messages,
        "discovery_state": state,
        "project_brief": state.get("project_brief"),
        "freelancer_name": f_name,
    }


@router.delete("/freelancer-ai/conversation", summary="Reset Persistent Client -> Freelancer AI Conversation")
async def clear_freelancer_ai_conversation_for_client(
    project_id: str = Query(...),
    freelancer_id: str = Query(...),
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Clear stored messages and reset project discovery state for this client-freelancer pair."""
    pid, fid, _project, f_prof = await _verify_client_and_freelancer_access(
        project_id=project_id,
        freelancer_id=freelancer_id,
        client_id=current_user.id,
        token=token,
        settings=settings,
    )
    f_name = f_prof.get("full_name") or f_prof.get("username") or "Freelancer"
    conv, _msgs, _state = await _load_persistent_freelancer_ai_session(
        project_id=pid,
        freelancer_id=fid,
        freelancer_name=f_name,
        client_id=current_user.id,
        token=token,
        settings=settings,
        create_if_missing=False,
    )
    if conv and conv.get("id"):
        try:
            await supabase_user_request(
                "DELETE",
                "messages",
                token,
                settings,
                params={"conversation_id": f"eq.{conv['id']}"},
                prefer="return=minimal",
            )
        except Exception:
            pass
    fresh_state = default_discovery_state(pid, fid, f_name)
    await _persist_discovery_state_backup(
        client_id=current_user.id,
        project_id=pid,
        freelancer_id=fid,
        state=fresh_state,
        token=token,
        settings=settings,
    )
    return {"cleared": True, "discovery_state": fresh_state}


@router.post("/freelancer-ai/brief/confirm", summary="Confirm and Save Editable Project Brief")
async def confirm_freelancer_ai_project_brief(
    payload: ConfirmProjectBriefRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Save client-confirmed Project Brief into project_requirements without triggering freelancer acceptance."""
    pid, fid, _project, f_prof = await _verify_client_and_freelancer_access(
        project_id=payload.project_id,
        freelancer_id=payload.freelancer_id,
        client_id=current_user.id,
        token=token,
        settings=settings,
    )
    f_name = f_prof.get("full_name") or f_prof.get("username") or "Freelancer"
    conv, _msgs, state = await _load_persistent_freelancer_ai_session(
        project_id=pid,
        freelancer_id=fid,
        freelancer_name=f_name,
        client_id=current_user.id,
        token=token,
        settings=settings,
        create_if_missing=True,
    )

    collected = dict(state.get("collected") or {})
    if payload.business:
        collected["business_name"] = payload.business.strip()
    if payload.objective:
        collected["objective"] = payload.objective.strip()
    if payload.features is not None:
        collected["features"] = [f.strip() for f in payload.features if f and f.strip()]
    if payload.payment_requirements:
        collected["payment_requirements"] = payload.payment_requirements.strip()
    if payload.design_preferences:
        collected["design_preferences"] = payload.design_preferences.strip()
    if payload.brand_colours:
        collected["brand_colours"] = payload.brand_colours.strip()
    if payload.budget:
        collected["budget"] = payload.budget.strip()
    if payload.deadline:
        collected["deadline"] = payload.deadline.strip()
    if payload.notes:
        add_list = list(collected.get("additional_requirements") or [])
        add_list.append(payload.notes.strip())
        collected["additional_requirements"] = add_list

    if payload.project:
        state["project_label"] = payload.project.strip()
    state["project_detected"] = True
    state["collected"] = collected
    state["brief_ready"] = True
    state["brief_confirmed"] = True
    state["discovery_stage"] = "brief_confirmed"
    state["pending_slot"] = None
    brief = build_structured_project_brief(state)
    brief["confirmed_by_client"] = True
    state["project_brief"] = brief
    state["updated_at"] = datetime.now(timezone.utc).isoformat()

    saved_count = await _persist_confirmed_project_brief(
        project_id=pid,
        client_id=current_user.id,
        brief=brief,
        token=token,
        settings=settings,
    )

    confirm_text = (
        f"Your **Project Brief** for **{brief['business']}** ({brief['project']}) has been confirmed and saved to your project requirements ({saved_count} items recorded). "
        f"You can share or discuss it with **{f_name}** in **Human Chat**. Final scope, budget, and timeline commitments require {f_name}'s direct approval."
    )
    _u, ai_msg = await _persist_freelancer_ai_turn(
        conv=conv,
        project_id=pid,
        freelancer_id=fid,
        client_id=current_user.id,
        user_content="Confirm and save project brief.",
        ai_content=confirm_text,
        model_name="system",
        intent="brief_confirmation",
        discovery_state=state,
        token=token,
        settings=settings,
    )
    return {
        "confirmed": True,
        "brief": brief,
        "discovery_state": state,
        "saved_requirements_count": saved_count,
        "message": ai_msg or {"content": confirm_text},
    }


async def _prepare_freelancer_ai_context_for_client(
    *,
    payload: ClientToFreelancerAiRequest,
    current_user: AuthenticatedUser,
    token: str,
    settings: Settings,
) -> tuple[
    str,
    str,
    str,
    dict[str, Any],
    dict[str, Any] | None,
    dict[str, Any],
    str,
    str | None,
    str | None,
    OrvynIntentResult,
    str,
    str,
    str,
    bool,
    str,
]:
    """Verify authorization, load/update persistent discovery state, and build prompt for Client -> Freelancer AI."""
    pid, fid, project, f_prof = await _verify_client_and_freelancer_access(
        project_id=payload.project_id,
        freelancer_id=payload.freelancer_id,
        client_id=current_user.id,
        token=token,
        settings=settings,
    )
    f_name = f_prof.get("full_name") or f_prof.get("username") or "Freelancer"

    conv, db_messages, prev_state = await _load_persistent_freelancer_ai_session(
        project_id=pid,
        freelancer_id=fid,
        freelancer_name=f_name,
        client_id=current_user.id,
        token=token,
        settings=settings,
        create_if_missing=True,
    )

    # Public/shareable freelancer professional records (never private memories)
    f_skills_rows = await _safe_get(
        "freelancer_skills",
        token,
        settings,
        {"freelancer_id": f"eq.{fid}", "select": "skill_name,proficiency_level", "limit": "20"},
    )
    f_portfolio_rows = await _safe_get(
        "freelancer_portfolio",
        token,
        settings,
        {"freelancer_id": f"eq.{fid}", "select": "title,description,category,skills_used", "limit": "6"},
    )
    shareable_f_memories = await fetch_authorized_shareable_freelancer_memories(
        freelancer_id=fid,
        project_id=pid,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )

    # Authorized project context ONLY (never private Client AI Twin transcripts or unconfirmed facts)
    proj_reqs = await _safe_get(
        "project_requirements",
        token,
        settings,
        {"project_id": f"eq.{pid}", "confirmation_status": "in.(approved,confirmed)"},
    )
    std_reqs = await _safe_get(
        "requirements",
        token,
        settings,
        {"project_id": f"eq.{pid}", "status": "eq.approved"},
    )
    reqs = [*std_reqs, *proj_reqs]
    plans = await _safe_get(
        "freelancer_technical_plans",
        token,
        settings,
        {"project_id": f"eq.{pid}", "freelancer_id": f"eq.{fid}", "order": "updated_at.desc", "limit": "3"},
    )
    shared_memories = await fetch_authorized_shareable_client_memories(
        project_id=pid,
        client_id=current_user.id,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    if not shared_memories:
        shared_memories = await _safe_get(
            "client_memory",
            token,
            settings,
            {
                "project_id": f"eq.{pid}",
                "is_confirmed": "eq.true",
                "is_shareable_with_freelancer": "eq.true",
                "limit": "15",
            },
        )

    safe_question = sanitize_untrusted_text(payload.message, max_len=2000)

    # 1. Classify conversation intent & advance persistent Project Discovery State
    conv_intent = classify_freelancer_chat_intent(safe_question, prev_state, f_name)
    next_state, newly_captured = extract_and_merge_requirements(
        message=safe_question,
        intent=conv_intent,
        state=prev_state,
    )
    next_slot, next_question = pick_next_discovery_question(next_state)
    if next_slot and next_question and conv_intent in ("project_request", "project_clarification", "budget_deadline"):
        next_state["pending_slot"] = next_slot
        next_state.setdefault("questions_asked", []).append(
            {"slot": next_slot, "question": next_question}
        )
    elif conv_intent in ("brief_request", "brief_modification", "brief_confirmation"):
        next_state["pending_slot"] = None

    # 2. Classify ORVYN execution parameters, overriding overly terse FAST clamping during discovery
    orvyn_intent = OrvynAdapter.classify_intent(safe_question, role="freelancer")
    if orvyn_intent.intent == "FAST" and conv_intent in (
        "project_request",
        "project_clarification",
        "budget_deadline",
        "brief_request",
        "brief_modification",
        "brief_confirmation",
        "identity_question",
        "acceptance_status",
        "greeting",
    ):
        orvyn_intent = OrvynIntentResult(
            intent="GENERAL",
            confidence=orvyn_intent.confidence,
            badge="Project Discovery",
            color="#00C8F5",
            num_predict=1300,
            recommended_temperature=0.45,
            is_planning=False,
            should_delegate=False,
            mode_guidance=OrvynAdapter.build_mode_guidance(intent="GENERAL", is_planning=False, role="freelancer"),
        )

    ranked_f_mem = await OrvynAdapter.rank_contextual_memories(
        query=safe_question, memories=shareable_f_memories, settings=settings, use_embeddings=False, top_k=12
    )
    ranked_c_mem = await OrvynAdapter.rank_contextual_memories(
        query=safe_question, memories=shared_memories, settings=settings, use_embeddings=False, top_k=10
    )

    skill_parts = [
        f"{s.get('skill_name')} ({s.get('proficiency_level')})"
        for s in f_skills_rows
        if isinstance(s, dict) and s.get("skill_name")
    ] or list(f_prof.get("skills") or [])
    f_skills = ", ".join(skill_parts) or f_prof.get("primary_skill") or "Not documented beyond profile title"

    collected = next_state.get("collected") or {}
    collected_summary = [
        f"- {k}: {v}"
        for k, v in collected.items()
        if (isinstance(v, list) and len(v) > 0) or (isinstance(v, str) and v.strip())
    ]
    asked_history = [
        f"- [{q.get('slot')}] {q.get('question')}"
        for q in (next_state.get("questions_asked") or [])[-10:]
        if isinstance(q, dict)
    ]

    project_status = str(project.get("status") or "open")
    context_lines = [
        f"Freelancer Represented: {f_name} (@{f_prof.get('username') or 'freelancer'}, {f_prof.get('primary_skill') or 'Freelancer'})",
        f"Freelancer Bio: {sanitize_untrusted_text(str(f_prof.get('bio') or 'Not specified'), 300)}",
        f"Freelancer Documented Skills: {f_skills}",
        "Freelancer Portfolio Highlights: "
        + (
            "; ".join(
                f"{p.get('title')}: {sanitize_untrusted_text(str(p.get('description') or ''), 100)}"
                for p in f_portfolio_rows[:4]
                if isinstance(p, dict) and p.get("title")
            )
            or "None listed"
        ),
        "Freelancer Confirmed & Shareable Preferences / Working Approach: "
        + (
            "; ".join(sanitize_untrusted_text(str(m.get("content") or ""), 150) for m in ranked_f_mem)
            or "None confirmed for sharing beyond documented profile skills"
        ),
        f"Workspace Project Title: {project.get('title') or project.get('project_title') or 'Untitled'}",
        f"Workspace Project Status: {project_status} (Freelancer connected on project; formal scope/budget commitments require freelancer approval)",
        f"Approved Project Requirements ({len(reqs)}): "
        + (
            "; ".join(
                str(r.get("requirement_title") or r.get("title") or r.get("requirement_description") or r.get("description") or "")[:140]
                for r in reqs[:10]
            )
            or "None confirmed yet"
        ),
        f"Technical Plans Available: {len(plans)}"
        + (
            f" ({sanitize_untrusted_text(str(plans[0].get('project_understanding') or ''), 220)})"
            if plans and isinstance(plans[0], dict)
            else ""
        ),
        f"Confirmed Shareable Client Preferences ({len(ranked_c_mem)}): "
        + ("; ".join(str(m.get("content") or "")[:120] for m in ranked_c_mem) or "None"),
    ]

    # Build intent-specific behavioural instructions
    if conv_intent == "greeting":
        turn_instruction = (
            f"Greet the client politely and immediately identify yourself as {f_name}'s Personal AI Assistant. "
            "Briefly mention you can explain her/his documented skills & working style or help gather project requirements."
        )
    elif conv_intent == "identity_question":
        turn_instruction = (
            f"Explicitly clarify that you are {f_name}'s Personal AI Assistant — NOT {f_name} in person. "
            f"Do NOT say 'Yes' to being the human freelancer. Explain you can share {f_name}'s documented capabilities and collect project requirements for {f_name} to review."
        )
    elif conv_intent == "acceptance_status":
        turn_instruction = (
            f"Honesty rule: Report the workspace project status ('{project_status}') and explain that you are an AI assistant and CANNOT accept, approve, or commit to work on {f_name}'s behalf. {f_name} must confirm acceptance/terms directly."
        )
    elif conv_intent == "stop_discovery":
        turn_instruction = "Acknowledge that project discovery questions are paused/stopped, and summarize what has been collected so far."
    elif conv_intent == "freelancer_capability":
        turn_instruction = (
            f"Answer strictly from {f_name}'s Documented Skills, Portfolio, and Confirmed & Shareable Preferences above. "
            "Never assume or claim what the freelancer does NOT know; if a requested detail isn't documented, state clearly that it needs direct confirmation from "
            f"{f_name}."
        )
    elif conv_intent in ("brief_request", "brief_modification") or (
        next_state.get("brief_ready") and not next_state.get("brief_confirmed") and next_state.get("project_brief")
    ):
        brief_md = format_project_brief_markdown(next_state["project_brief"])
        turn_instruction = (
            "Present the updated structured PROJECT BRIEF clearly using this exact structure and confirmation question:\n\n"
            f"{brief_md}"
        )
    elif conv_intent == "brief_confirmation":
        turn_instruction = (
            "Confirm warmly that the Project Brief has been marked as client-confirmed and saved to project requirements, "
            f"and note that {f_name} still needs to review and approve final scope, pricing, and timeline directly."
        )
    elif conv_intent in ("project_request", "project_clarification", "budget_deadline"):
        budget_note = (
            f" Explicitly note that proposed budgets/timelines are recorded for {f_name}'s review and not yet finalized."
            if conv_intent == "budget_deadline" or collected.get("budget") or collected.get("deadline")
            else ""
        )
        if next_question:
            turn_instruction = (
                f"Acknowledge the client's project request/answer naturally in 1 sentence (never say 'I don't have any doubts'),{budget_note} "
                f"and ask ONLY THIS ONE next focused question (do not ask multiple questions at once):\n"
                f"NEXT QUESTION: {next_question}"
            )
        else:
            turn_instruction = (
                "Acknowledge the client's details and invite them to review or generate the structured Project Brief."
            )
    else:
        turn_instruction = (
            f"Respond naturally and helpfully as {f_name}'s Personal AI Assistant using the authorized context."
        )

    system_prompt = (
        f"You are the Personal AI Assistant (AI clone) representing {f_name} on TwinBridge AI.\n"
        "CRITICAL RULES:\n"
        f"1. ALWAYS identify as {f_name}'s AI assistant — NEVER claim to be {f_name} personally or say 'Yes, I am your freelancer'.\n"
        "2. NEVER respond with 'I don't have any doubts about your project' or repeat 'How can I assist you today?' once a conversation is underway.\n"
        "3. NEVER fabricate skills, portfolio items, or claim the freelancer already approved requirements, budgets, deadlines, or scope.\n"
        "4. During project discovery, NEVER ask questions that are already answered in COLLECTED_REQUIREMENTS or listed in QUESTIONS_ALREADY_ASKED, and ask ONLY ONE question per turn.\n\n"
        f"CURRENT CONVERSATION INTENT: {conv_intent}\n"
        f"TURN INSTRUCTION:\n{turn_instruction}\n\n"
        f"{orvyn_intent.mode_guidance}"
    )

    # Prefer authoritative persisted DB history; fall back to client-supplied history if DB empty (e.g. unit test mocks)
    source_history = (
        [
            {
                "role": "assistant" if m.get("sender_type") == "freelancer_ai_assistant" else "user",
                "content": str(m.get("content") or ""),
            }
            for m in db_messages
        ]
        if db_messages
        else list(payload.history)
    )
    history_lines: list[str] = []
    for h in source_history[-12:]:
        label = "Assistant" if h.get("role") == "assistant" else "Client"
        content = sanitize_untrusted_text(str(h.get("content") or ""), max_len=1000)
        if content:
            history_lines.append(f"{label}: {content}")

    discovery_block = (
        f"Project Detected: {next_state.get('project_detected')} ({next_state.get('project_label') or 'None'})\n"
        f"Discovery Stage: {next_state.get('discovery_stage')}\n"
        f"Newly Captured This Turn: {', '.join(newly_captured) or 'None'}\n"
        "COLLECTED_REQUIREMENTS:\n"
        + ("\n".join(collected_summary) if collected_summary else "- None yet")
        + "\nQUESTIONS_ALREADY_ASKED (DO NOT REPEAT):\n"
        + ("\n".join(asked_history) if asked_history else "- None yet")
    )

    composed_prompt = (
        "Authorized Project & Freelancer Context:\n"
        + "\n".join(context_lines)
        + "\n\nPersistent Project Discovery State:\n"
        + discovery_block
        + "\n\nConversation History:\n"
        + ("\n".join(history_lines) if history_lines else "(New conversation)")
        + f"\n\nLatest Client Message:\n{safe_question}"
    )

    should_confirm_brief_in_db = bool(conv_intent == "brief_confirmation" and next_state.get("project_brief"))
    prev_ai_reply = ""
    for item in reversed(source_history):
        if item.get("role") == "assistant" and item.get("content"):
            prev_ai_reply = str(item["content"])
            break

    return (
        pid,
        fid,
        f_name,
        project,
        conv,
        next_state,
        conv_intent,
        next_slot,
        next_question,
        orvyn_intent,
        system_prompt,
        composed_prompt,
        safe_question,
        should_confirm_brief_in_db,
        prev_ai_reply,
    )


@router.post("/freelancer-ai/chat", summary="Client asks Selected Freelancer's AI Assistant")
async def chat_with_freelancer_ai_from_client(
    payload: ClientToFreelancerAiRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Allow an authorized client to converse with a connected freelancer's AI Assistant with persistent discovery state."""
    (
        pid,
        fid,
        f_name,
        project,
        conv,
        next_state,
        conv_intent,
        next_slot,
        next_question,
        orvyn_intent,
        base_sys_prompt,
        composed_prompt,
        safe_q,
        should_confirm_brief,
        prev_ai_reply,
    ) = await _prepare_freelancer_ai_context_for_client(
        payload=payload, current_user=current_user, token=token, settings=settings
    )
    system_prompt = (
        f"{base_sys_prompt}\n\n"
        'Respond ONLY with JSON matching {"response_text": string} containing the direct final reply.'
    )

    ai_provider = get_ai_provider(settings)
    res = await ai_provider.chat(
        system_prompt=system_prompt,
        messages=[{"role": "user", "content": composed_prompt}],
        temperature=orvyn_intent.recommended_temperature,
        num_predict=max(1100, orvyn_intent.num_predict),
        response_format={
            "type": "object",
            "properties": {"response_text": {"type": "string"}},
            "required": ["response_text"],
        },
        think=False,
    )
    if not res.available or not res.content:
        reason = f" {res.error}" if res.error else ""
        return {
            "available": False,
            "sender_agent": "freelancer_ai_assistant",
            "ai_generated": True,
            "freelancer_name": f_name,
            "reply": (
                f"Freelancer AI Assistant is temporarily unavailable.{reason} "
                "Please try again shortly, or message the freelancer directly in Human Chat."
            ).strip(),
            "discovery_state": next_state,
            "error": res.error,
        }

    raw_reply = OrvynAdapter.extract_response_text_from_json_or_plain(
        res.content,
        intent=orvyn_intent.intent,
    )
    cleaned_reply = enforce_reply_safety_and_quality(
        reply=raw_reply,
        intent=conv_intent,
        freelancer_name=f_name,
        state=next_state,
        next_slot=next_slot,
        next_question=next_question,
        project_status=str(project.get("status") or "open"),
        previous_assistant_reply=prev_ai_reply,
    )

    if should_confirm_brief and next_state.get("project_brief"):
        await _persist_confirmed_project_brief(
            project_id=pid,
            client_id=current_user.id,
            brief=next_state["project_brief"],
            token=token,
            settings=settings,
        )

    await _persist_freelancer_ai_turn(
        conv=conv,
        project_id=pid,
        freelancer_id=fid,
        client_id=current_user.id,
        user_content=safe_q,
        ai_content=cleaned_reply,
        model_name=res.model,
        intent=conv_intent,
        discovery_state=next_state,
        token=token,
        settings=settings,
    )

    return {
        "available": True,
        "sender_agent": "freelancer_ai_assistant",
        "ai_generated": True,
        "model": res.model,
        "freelancer_name": f_name,
        "reply": cleaned_reply,
        "intent": conv_intent,
        "discovery_state": next_state,
        "project_brief": next_state.get("project_brief"),
        "orvyn": {
            "intent": orvyn_intent.intent,
            "badge": orvyn_intent.badge,
            "color": orvyn_intent.color,
            "code_validation": OrvynAdapter.validate_python_code(cleaned_reply),
        },
    }


@router.post("/freelancer-ai/chat/stream", summary="Stream Client -> Freelancer AI Assistant Response as NDJSON via ORVYN")
async def stream_chat_with_freelancer_ai_from_client(
    payload: ClientToFreelancerAiRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    """Stream NDJSON tokens from Freelancer's Personal AI Assistant via ORVYN + Qwen3:4B with persistent discovery."""
    (
        pid,
        fid,
        f_name,
        project,
        conv,
        next_state,
        conv_intent,
        next_slot,
        next_question,
        orvyn_intent,
        base_sys_prompt,
        composed_prompt,
        safe_question,
        should_confirm_brief,
        prev_ai_reply,
    ) = await _prepare_freelancer_ai_context_for_client(
        payload=payload, current_user=current_user, token=token, settings=settings
    )

    async def _ndjson_stream():
        async for evt in OrvynAdapter.stream_chat(
            user_message=safe_question,
            user_prompt=composed_prompt,
            system_prompt=base_sys_prompt,
            twinbridge_role="freelancer",
            settings=settings,
        ):
            if not evt.get("done"):
                yield json.dumps(evt, ensure_ascii=False) + "\n"
            else:
                ai_avail = bool(evt.get("ai_available", True))
                raw_text = str(evt.get("full_text") or "")
                guarded_text = (
                    enforce_reply_safety_and_quality(
                        reply=raw_text,
                        intent=conv_intent,
                        freelancer_name=f_name,
                        state=next_state,
                        next_slot=next_slot,
                        next_question=next_question,
                        project_status=str(project.get("status") or "open"),
                        previous_assistant_reply=prev_ai_reply,
                    )
                    if ai_avail
                    else ""
                )

                if ai_avail and guarded_text:
                    if should_confirm_brief and next_state.get("project_brief"):
                        await _persist_confirmed_project_brief(
                            project_id=pid,
                            client_id=current_user.id,
                            brief=next_state["project_brief"],
                            token=token,
                            settings=settings,
                        )
                    await _persist_freelancer_ai_turn(
                        conv=conv,
                        project_id=pid,
                        freelancer_id=fid,
                        client_id=current_user.id,
                        user_content=safe_question,
                        ai_content=guarded_text,
                        model_name=str(evt.get("model") or get_active_model_name(settings)),
                        intent=conv_intent,
                        discovery_state=next_state,
                        token=token,
                        settings=settings,
                    )

                terminal = {
                    **evt,
                    "full_text": guarded_text if ai_avail else raw_text,
                    "sender_agent": "freelancer_ai_assistant",
                    "ai_generated": True,
                    "freelancer_name": f_name,
                    "intent": conv_intent,
                    "discovery_state": next_state,
                    "project_brief": next_state.get("project_brief"),
                    "orvyn": {
                        "intent": orvyn_intent.intent,
                        "badge": orvyn_intent.badge,
                        "color": orvyn_intent.color,
                        "code_validation": OrvynAdapter.validate_python_code(guarded_text or raw_text),
                    },
                }
                yield json.dumps(terminal, ensure_ascii=False) + "\n"

    return StreamingResponse(
        _ndjson_stream(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
