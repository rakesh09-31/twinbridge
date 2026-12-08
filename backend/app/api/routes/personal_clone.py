"""Unified Personal AI Clone Identity, Investigation, Reference Analysis & Memory Management API.

Strictly owner-isolated for each authenticated Client or Freelancer account, reusing
existing `client_memory`, `freelancer_ai_memory`, `client_ai_twins`, `freelancer_ai_assistants`,
`ai_discovery_states`, `ai_learning_events`, and `project_reference_analyses` tables.
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field

from app.api.routes.domain import _validate_uuid, supabase_user_request
from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser
from app.services.learning_engine import (
    PERSONAL_MEMORY_CATEGORIES,
    build_discovery_progress_summary,
    format_unified_memory_record,
    get_discovery_state,
    get_personal_ai_profile,
    insert_client_memory,
    insert_freelancer_memory,
    record_decision_learning,
    record_learning_event,
    resolve_memory_conflict,
    safe_user_get,
    sync_personal_ai_profile_from_memories,
    to_phase16_category,
    update_personal_ai_profile,
)
from app.services.reference_analyzer_service import (
    analyze_github_repository,
    analyze_project_document_or_notes,
    analyze_uploaded_zip,
    analyze_website_url,
)

router = APIRouter(prefix="/ai/personal-clone", tags=["personal-ai-clone"])

_PENDING_QUESTION_HINTS: dict[str, str] = {
    "likes_and_dislikes": "What design styles, layouts, or product experiences do you particularly like or want to avoid?",
    "personal_interests": "What personal interests or creative inspirations help shape how you envision projects?",
    "hobbies": "Are there hobbies or daily interests you'd like your twin to keep in mind?",
    "favourite_colours_and_styles": "Which colour palettes, typography, or light/dark themes do you prefer?",
    "design_preferences": "How do you prefer headers, navigation, cards, and animations to feel?",
    "preferred_websites_and_apps": "Are there any websites or apps whose look and usability you admire?",
    "professional_interests": "What industries or professional domains are most relevant to your work?",
    "business_goals": "What are your main business goals and success metrics for upcoming projects?",
    "working_habits": "How hands-on do you like to be during development, and what update cadence works best?",
    "communication_preferences": "Do you prefer concise summaries or detailed breakdowns, and how often should updates arrive?",
    "creative_preferences": "Do you gravitate toward minimalist, corporate, playful, or luxury aesthetics?",
    "technical_preferences": "Do you have preferred technologies, integrations, or hosting platforms?",
    "budget_preferences": "What budget range or pricing structure do you usually prefer for projects?",
    "project_priorities": "When balancing speed, visual polish, and feature depth, what comes first?",
    "long_term_ambitions": "Where do you want your products or brand to be over the next year?",
    "evaluation_and_feedback_style": "How do you prefer reviewing milestones and giving feedback?",
    "skills_and_technologies": "Which languages, frameworks, libraries, and databases are your strongest core stack?",
    "portfolio_and_completed_work": "Which past websites, apps, or GitHub repos best represent your engineering/design style?",
    "design_and_dev_choices": "How do you typically structure components, naming conventions, and UI styling?",
    "project_estimates": "How do you normally scope milestones, timelines, and effort estimates?",
    "availability_and_schedule": "What are your typical working hours and availability windows?",
    "strengths_and_interests": "Which problem areas or project types do you enjoy delivering most?",
    "feedback_and_decisions": "Are there technical patterns or workflows you deliberately avoid?",
    "preferred_project_categories": "Which types of client projects match your best work?",
}


class PersonalCloneProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ai_name: str | None = Field(default=None, min_length=2, max_length=120)
    communication_style: str | None = Field(default=None, min_length=2, max_length=80)
    preferred_response_length: Literal["concise", "balanced", "detailed"] | None = None
    preferred_tone: Literal["professional", "balanced", "casual"] | None = None
    preferred_language: str | None = Field(default=None, min_length=2, max_length=40)
    preferred_working_hours: str | None = Field(default=None, max_length=100)


class PersonalMemoryCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    memory_category: str = Field(default="personal_preferences", max_length=80)
    content: str = Field(min_length=2, max_length=1200)
    title: str | None = Field(default=None, max_length=180)
    is_confirmed: bool = True
    privacy_status: Literal["private", "project_shareable"] = "private"
    memory_scope: Literal["temporary_project", "permanent_personal", "project_design", "general_habit"] = "permanent_personal"
    project_id: str | None = None


class PersonalMemoryPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str | None = Field(default=None, min_length=2, max_length=1200)
    memory_category: str | None = Field(default=None, max_length=80)
    is_confirmed: bool | None = None
    privacy_status: Literal["private", "project_shareable"] | None = None
    memory_scope: Literal["temporary_project", "permanent_personal", "project_design", "general_habit"] | None = None
    reject: bool | None = None
    archive: bool | None = None


class ResolveConflictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    resolution: Literal["replace_old", "project_only", "keep_old"]


class ReferenceAnalysisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_kind: Literal["website_url", "github_repo", "portfolio_link", "document", "project_description", "screenshot"]
    source_url: str | None = Field(default=None, max_length=500)
    source_label: str | None = Field(default=None, max_length=180)
    text_content: str | None = Field(default=None, max_length=15000)
    project_id: str | None = None
    authorized_by_owner: bool = False


class OngoingFeedbackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str | None = None
    source_type: str = Field(default="project_feedback", max_length=60)
    decision: Literal["approved", "rejected", "selected", "declined", "changes_requested", "reviewed"] = "reviewed"
    title: str = Field(..., min_length=2, max_length=180)
    description: str = Field(default="", max_length=800)
    reason: str = Field(default="", max_length=500)


def _require_valid_role(user: AuthenticatedUser) -> str:
    if user.role not in ("client", "freelancer"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only authenticated client or freelancer accounts have a personal AI clone.",
        )
    return user.role


async def _load_owner_memories(
    user_id: str,
    owner_role: str,
    token: str,
    settings: Settings,
    *,
    include_inactive: bool = False,
) -> list[dict[str, Any]]:
    if owner_role == "client":
        rows = await safe_user_get(
            "client_memory",
            token,
            settings,
            {"client_id": f"eq.{user_id}", "order": "created_at.desc", "limit": "150"},
        )
        if include_inactive:
            return [m for m in rows if m.get("memory_status", "active") != "deleted"]
        return [m for m in rows if m.get("memory_status", "active") in ("active", "confirmed", "observed", "pending_confirmation", "updated")]

    rows = await safe_user_get(
        "freelancer_ai_memory",
        token,
        settings,
        {"freelancer_id": f"eq.{user_id}", "order": "updated_at.desc", "limit": "150"},
    )
    if include_inactive:
        return [m for m in rows if m.get("memory_status", "active") != "deleted"]
    return [m for m in rows if not m.get("is_outdated") and m.get("memory_status", "active") in ("active", "confirmed", "observed", "pending_confirmation", "updated")]


async def _save_reference_analysis_record(
    *,
    owner_user_id: str,
    owner_role: str,
    project_id: str | None,
    source_kind: str,
    source_label: str,
    source_url: str | None,
    authorized_by_owner: bool,
    accessible: bool,
    analysis_summary: dict[str, Any],
    proposed_memory_ids: list[str],
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    record = {
        "owner_user_id": owner_user_id,
        "owner_role": owner_role,
        "project_id": project_id,
        "source_kind": source_kind,
        "source_label": source_label[:180],
        "source_url": source_url,
        "authorized_by_owner": authorized_by_owner,
        "accessible": accessible,
        "analysis_summary": analysis_summary,
        "proposed_memory_ids": proposed_memory_ids,
    }
    try:
        rows = await supabase_user_request(
            "POST",
            "project_reference_analyses",
            token,
            settings,
            json_body=record,
            prefer="return=representation",
        )
        if isinstance(rows, list) and rows:
            return rows[0]
    except HTTPException:
        pass
    await record_learning_event(
        owner_user_id=owner_user_id,
        owner_role=owner_role,
        project_id=project_id,
        source_type=f"ref_{source_kind}",
        evidence=f"{source_label} (accessible={accessible}): {str(analysis_summary.get('error') or len(proposed_memory_ids))} observations",
        extracted_category="design_preferences" if owner_role == "client" else "technical_preferences",
        signal_polarity="positive" if accessible else "neutral",
        confidence=0.72 if accessible else 0.3,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    return record


async def _persist_proposed_observations(
    *,
    owner_user_id: str,
    owner_role: str,
    project_id: str | None,
    source_kind: str,
    source_label: str,
    proposed: list[dict[str, str]],
    token: str,
    settings: Settings,
) -> list[dict[str, Any]]:
    existing = await _load_owner_memories(owner_user_id, owner_role, token, settings)
    saved: list[dict[str, Any]] = []
    for obs in proposed[:6]:
        cat = str(obs.get("category") or "project_preferences")
        content = str(obs.get("content") or "").strip()
        scope = str(obs.get("scope") or "project_design")
        if not content:
            continue
        if owner_role == "client":
            src = "design_reference" if source_kind in ("website_url", "screenshot", "portfolio_link") else "text_message"
            row = await insert_client_memory(
                client_id=owner_user_id,
                project_id=project_id,
                category=cat,
                content=content,
                source_type=src,
                evidence=f"Authorized inspection of {source_label}",
                confidence=0.72,
                is_confirmed=False,
                is_shareable_with_freelancer=False,
                memory_scope=scope if scope in ("temporary_project", "permanent_personal", "project_design") else "project_design",
                existing_memories=existing,
                token=token,
                settings=settings,
                db_fn=supabase_user_request,
            )
        else:
            row = await insert_freelancer_memory(
                freelancer_id=owner_user_id,
                project_id=project_id,
                category=cat,
                title=f"Observed from {source_label[:50]}",
                content=content,
                source_type=f"reference_{source_kind}",
                evidence=f"Authorized inspection of {source_label}",
                confidence=0.74,
                is_approved=False,
                privacy_status="private",
                memory_scope=scope if scope in ("temporary_project", "permanent_personal", "project_design", "general_habit") else "project_design",
                existing_memories=existing,
                token=token,
                settings=settings,
                db_fn=supabase_user_request,
            )
        if row:
            existing.insert(0, row)
            saved.append(format_unified_memory_record(row, owner_role))
    return saved


@router.get("/profile", summary="Get Owner Personal AI Clone Identity, Investigation State & Memories")
async def get_personal_clone_overview(
    include_archived: bool = Query(default=False),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    owner_role = _require_valid_role(current_user)
    raw_memories = await _load_owner_memories(
        current_user.id, owner_role, token, settings, include_inactive=include_archived
    )
    profile = await get_personal_ai_profile(
        user_id=current_user.id, owner_role=owner_role, token=token, settings=settings, db_fn=supabase_user_request
    )
    disc_state = await get_discovery_state(
        user_id=current_user.id, owner_role=owner_role, token=token, settings=settings, db_fn=supabase_user_request
    )
    discovery = build_discovery_progress_summary(
        memories=raw_memories, discovery_state=disc_state, owner_role=owner_role
    )
    events = await safe_user_get(
        "ai_learning_events",
        token,
        settings,
        {"owner_user_id": f"eq.{current_user.id}", "owner_role": f"eq.{owner_role}", "order": "created_at.desc", "limit": "30"},
    )
    formatted = [format_unified_memory_record(m, owner_role) for m in raw_memories]
    pending_questions = [
        {"category": cat, "question": _PENDING_QUESTION_HINTS[cat]}
        for cat in discovery["missing_categories"][:6]
        if cat in _PENDING_QUESTION_HINTS
    ]
    return {
        "owner_user_id": current_user.id,
        "owner_role": owner_role,
        "profile": profile,
        "categories": [{"key": k, "label": v} for k, v in PERSONAL_MEMORY_CATEGORIES.items()],
        "memories": formatted,
        "confirmed": [m for m in formatted if m["is_confirmed"]],
        "unconfirmed": [m for m in formatted if not m["is_confirmed"] and m["memory_status"] not in ("rejected", "archived")],
        "project_derived": [m for m in formatted if m.get("project_id") or m.get("memory_scope") in ("temporary_project", "project_design")],
        "discovery": {
            "status": discovery["status"],
            "progress_percent": discovery["progress_percent"],
            "completed_categories_count": discovery["completed_categories_count"],
            "total_categories": discovery["total_categories"],
            "missing_categories": discovery["missing_categories"],
            "pending_questions": pending_questions,
        },
        "last_learning_activity": events[0] if events else None,
        "learning_events": events,
    }


@router.put("/profile", summary="Update Owner Personal AI Clone Profile")
async def update_personal_clone_profile_route(
    payload: PersonalCloneProfileUpdate,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    owner_role = _require_valid_role(current_user)
    updates = {k: v for k, v in payload.model_dump(exclude_none=True).items()}
    profile = await update_personal_ai_profile(
        user_id=current_user.id,
        owner_role=owner_role,
        updates=updates,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    return {"profile": profile}


@router.get("/memories", summary="Search, Filter & Retrieve Owner Personal AI Memories")
async def list_personal_clone_memories(
    category: str | None = Query(default=None),
    confirmation_status: Literal["all", "confirmed", "unconfirmed"] = Query(default="all"),
    scope: str | None = Query(default=None),
    memory_status: str | None = Query(default=None),
    project_id: str | None = Query(default=None),
    q: str | None = Query(default=None, max_length=200),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    owner_role = _require_valid_role(current_user)
    include_inactive = bool(memory_status in ("rejected", "archived", "all"))
    raw = await _load_owner_memories(
        current_user.id, owner_role, token, settings, include_inactive=include_inactive
    )
    formatted = [format_unified_memory_record(m, owner_role) for m in raw]
    if category and category != "all":
        formatted = [m for m in formatted if m["memory_category"] == category]
    if confirmation_status == "confirmed":
        formatted = [m for m in formatted if m["is_confirmed"]]
    elif confirmation_status == "unconfirmed":
        formatted = [m for m in formatted if not m["is_confirmed"]]
    if scope and scope != "all":
        formatted = [m for m in formatted if m.get("memory_scope") == scope]
    if memory_status and memory_status != "all":
        formatted = [m for m in formatted if m.get("memory_status") == memory_status]
    if project_id:
        clean_pid = _validate_uuid(project_id, "project_id")
        formatted = [m for m in formatted if str(m.get("project_id") or "") == clean_pid]
    if q and q.strip():
        needle = q.strip().lower()
        formatted = [
            m
            for m in formatted
            if needle in str(m.get("memory_content") or "").lower()
            or needle in str(m.get("title") or "").lower()
            or needle in str(m.get("evidence") or "").lower()
            or needle in str(m.get("memory_category_label") or "").lower()
        ]
    return {"memories": formatted}


@router.post("/memories", status_code=status.HTTP_201_CREATED, summary="Create Personal AI Memory Entry")
async def create_personal_clone_memory(
    payload: PersonalMemoryCreate,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    owner_role = _require_valid_role(current_user)
    clean_pid = _validate_uuid(payload.project_id, "project_id") if payload.project_id else None
    existing = await _load_owner_memories(current_user.id, owner_role, token, settings)
    shareable = payload.is_confirmed and payload.privacy_status == "project_shareable"

    if owner_role == "client":
        client_scope = (
            payload.memory_scope
            if payload.memory_scope in ("temporary_project", "permanent_personal", "project_design")
            else "permanent_personal"
        )
        row = await insert_client_memory(
            client_id=current_user.id,
            project_id=clean_pid,
            category=payload.memory_category,
            content=payload.content.strip(),
            source_type="text_message",
            evidence="Added directly by account owner",
            confidence=0.95 if payload.is_confirmed else 0.75,
            is_confirmed=payload.is_confirmed,
            is_shareable_with_freelancer=shareable,
            memory_scope=client_scope,
            existing_memories=existing,
            token=token,
            settings=settings,
            db_fn=supabase_user_request,
        )
    else:
        cat_key, cat_label = to_phase16_category(payload.memory_category, payload.content, "freelancer")
        row = await insert_freelancer_memory(
            freelancer_id=current_user.id,
            project_id=clean_pid,
            category=cat_key,
            title=payload.title or cat_label,
            content=payload.content.strip(),
            source_type="owner_manual",
            evidence="Added directly by account owner",
            confidence=0.95 if payload.is_confirmed else 0.75,
            is_approved=payload.is_confirmed,
            privacy_status="project_shareable" if shareable else "private",
            memory_scope=payload.memory_scope,
            existing_memories=existing,
            token=token,
            settings=settings,
            db_fn=supabase_user_request,
        )
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Memory could not be saved (duplicate, blocked sensitive data, or missing project context).",
        )
    updated_all = await _load_owner_memories(current_user.id, owner_role, token, settings)
    await sync_personal_ai_profile_from_memories(
        user_id=current_user.id,
        owner_role=owner_role,
        memories=updated_all,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    return {"memory": format_unified_memory_record(row, owner_role)}


@router.patch("/memories/{memory_id}", summary="Confirm, Edit, Reject, Archive, Scope, or Update Privacy on Memory")
async def patch_personal_clone_memory(
    memory_id: str,
    payload: PersonalMemoryPatch,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    owner_role = _require_valid_role(current_user)
    clean_id = _validate_uuid(memory_id, "memory_id")
    table = "client_memory" if owner_role == "client" else "freelancer_ai_memory"
    owner_col = "client_id" if owner_role == "client" else "freelancer_id"

    rows = await supabase_user_request(
        "GET",
        table,
        token,
        settings,
        params={"id": f"eq.{clean_id}", owner_col: f"eq.{current_user.id}", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory not found or access denied.")
    existing = rows[0]

    patch: dict[str, Any] = {}
    if owner_role == "client":
        if payload.content is not None:
            patch["content"] = payload.content.strip()[:1000]
        if payload.memory_category is not None:
            patch["knowledge_category"] = payload.memory_category[:80]
        eff_conf = payload.is_confirmed if payload.is_confirmed is not None else bool(existing.get("is_confirmed"))
        if payload.reject:
            eff_conf = False
            patch["memory_status"] = "rejected"
        elif payload.archive:
            eff_conf = False
            patch["memory_status"] = "archived"
        elif eff_conf:
            patch["memory_status"] = "active"

        eff_priv = payload.privacy_status or existing.get("privacy_status") or "private"
        eff_share = eff_conf and eff_priv == "project_shareable"
        patch["is_confirmed"] = eff_conf
        patch["is_shareable_with_freelancer"] = eff_share
        patch["privacy_status"] = "project_shareable" if eff_share else "private"

        ext_patch = dict(patch)
        if payload.memory_scope is not None:
            scoped = payload.memory_scope if payload.memory_scope in ("temporary_project", "permanent_personal", "project_design") else "permanent_personal"
            ext_patch["memory_scope"] = scoped
        try:
            updated_rows = await supabase_user_request(
                "PATCH",
                table,
                token,
                settings,
                params={"id": f"eq.{clean_id}", owner_col: f"eq.{current_user.id}"},
                json_body=ext_patch,
                prefer="return=representation",
            )
        except HTTPException:
            updated_rows = await supabase_user_request(
                "PATCH",
                table,
                token,
                settings,
                params={"id": f"eq.{clean_id}", owner_col: f"eq.{current_user.id}"},
                json_body=patch,
                prefer="return=representation",
            )
    else:
        sd = dict(existing.get("structured_data") or {}) if isinstance(existing.get("structured_data"), dict) else {}
        if payload.content is not None:
            patch["content"] = payload.content.strip()[:1200]
        if payload.memory_category is not None:
            patch["knowledge_category"] = payload.memory_category[:80]
            sd["knowledge_category"] = payload.memory_category[:80]
        eff_conf = payload.is_confirmed if payload.is_confirmed is not None else bool(existing.get("is_freelancer_approved"))
        if payload.reject:
            eff_conf = False
            patch["memory_status"] = "rejected"
        elif payload.archive:
            eff_conf = False
            patch["memory_status"] = "archived"
            patch["is_outdated"] = True
        elif eff_conf:
            patch["memory_status"] = "active"
            patch["is_outdated"] = False

        if payload.memory_scope is not None:
            sd["memory_scope"] = payload.memory_scope

        eff_priv = payload.privacy_status or sd.get("privacy_status") or existing.get("privacy_status") or "private"
        if not eff_conf:
            eff_priv = "private"
        sd["privacy_status"] = eff_priv
        patch["is_freelancer_approved"] = eff_conf
        patch["structured_data"] = sd
        ext_patch = {
            **patch,
            "privacy_status": eff_priv,
            "confirmation_status": "rejected" if payload.reject else ("confirmed" if eff_conf else "unconfirmed"),
            **({"memory_scope": payload.memory_scope} if payload.memory_scope is not None else {}),
        }
        try:
            updated_rows = await supabase_user_request(
                "PATCH",
                table,
                token,
                settings,
                params={"id": f"eq.{clean_id}", owner_col: f"eq.{current_user.id}"},
                json_body=ext_patch,
                prefer="return=representation",
            )
        except HTTPException:
            updated_rows = await supabase_user_request(
                "PATCH",
                table,
                token,
                settings,
                params={"id": f"eq.{clean_id}", owner_col: f"eq.{current_user.id}"},
                json_body=patch,
                prefer="return=representation",
            )

    new_row = updated_rows[0] if isinstance(updated_rows, list) and updated_rows else {**existing, **patch}
    await record_learning_event(
        owner_user_id=current_user.id,
        owner_role=owner_role,
        project_id=str(existing["project_id"]) if existing.get("project_id") else None,
        source_type="owner_correction" if payload.content else ("owner_rejection" if payload.reject else "owner_confirmation"),
        evidence=f"Owner updated memory: {str(new_row.get('content') or '')[:200]}",
        extracted_category=str(new_row.get("knowledge_category") or "personal_preferences"),
        signal_polarity="negative" if (payload.reject or payload.archive) else "positive",
        confidence=0.95 if (new_row.get("is_confirmed") or new_row.get("is_freelancer_approved")) else 0.7,
        memory_id=clean_id,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    all_mems = await _load_owner_memories(current_user.id, owner_role, token, settings)
    await sync_personal_ai_profile_from_memories(
        user_id=current_user.id,
        owner_role=owner_role,
        memories=all_mems,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    return {"memory": format_unified_memory_record(new_row, owner_role)}


@router.post("/memories/{memory_id}/resolve-conflict", summary="Resolve Conflicting Observation (Replace Old vs Current Project Only vs Keep Old)")
async def resolve_personal_memory_conflict(
    memory_id: str,
    payload: ResolveConflictRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    owner_role = _require_valid_role(current_user)
    clean_id = _validate_uuid(memory_id, "memory_id")
    updated_mem = await resolve_memory_conflict(
        owner_user_id=current_user.id,
        owner_role=owner_role,
        memory_id=clean_id,
        resolution=payload.resolution,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    return {"resolved": True, "resolution": payload.resolution, "memory": updated_mem}


@router.delete("/memories/{memory_id}", summary="Delete Owner Personal AI Memory")
async def delete_personal_clone_memory(
    memory_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    owner_role = _require_valid_role(current_user)
    clean_id = _validate_uuid(memory_id, "memory_id")
    table = "client_memory" if owner_role == "client" else "freelancer_ai_memory"
    owner_col = "client_id" if owner_role == "client" else "freelancer_id"

    existing = await supabase_user_request(
        "GET",
        table,
        token,
        settings,
        params={"id": f"eq.{clean_id}", owner_col: f"eq.{current_user.id}", "select": "id", "limit": "1"},
    )
    if not isinstance(existing, list) or not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory not found or access denied.")

    await supabase_user_request(
        "DELETE",
        table,
        token,
        settings,
        params={"id": f"eq.{clean_id}", owner_col: f"eq.{current_user.id}"},
    )
    return {"deleted": True, "memory_id": clean_id}


@router.post("/analyze-reference", summary="Inspect Authorized Website URL, GitHub Repo, Document or Design Notes")
async def analyze_owner_reference(
    payload: ReferenceAnalysisRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    owner_role = _require_valid_role(current_user)
    if not payload.authorized_by_owner:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Explicit owner authorization (`authorized_by_owner=true`) is required before inspecting any website, repository, or project reference.",
        )
    clean_pid = _validate_uuid(payload.project_id, "project_id") if payload.project_id else None
    label = (payload.source_label or payload.source_url or payload.source_kind).strip()[:180]

    if payload.source_kind == "github_repo":
        if owner_role != "freelancer":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="GitHub source code inspection is reserved for Freelancer AI Twin accounts.")
        analysis = await analyze_github_repository(payload.source_url or "")
    elif payload.source_kind in ("website_url", "portfolio_link"):
        analysis = await analyze_website_url(payload.source_url or "")
    else:
        analysis = analyze_project_document_or_notes(
            source_kind=payload.source_kind,
            source_label=label,
            text_content=payload.text_content or "",
            owner_role=owner_role,
            settings=settings,
        )

    accessible = bool(analysis.get("accessible"))
    proposed_memories: list[dict[str, Any]] = []
    if accessible:
        proposed_memories = await _persist_proposed_observations(
            owner_user_id=current_user.id,
            owner_role=owner_role,
            project_id=clean_pid,
            source_kind=payload.source_kind,
            source_label=label,
            proposed=list(analysis.get("proposed_observations") or []),
            token=token,
            settings=settings,
        )

    saved_record = await _save_reference_analysis_record(
        owner_user_id=current_user.id,
        owner_role=owner_role,
        project_id=clean_pid,
        source_kind=payload.source_kind,
        source_label=label,
        source_url=payload.source_url,
        authorized_by_owner=True,
        accessible=accessible,
        analysis_summary=analysis,
        proposed_memory_ids=[m["id"] for m in proposed_memories if m.get("id")],
        token=token,
        settings=settings,
    )
    return {
        "accessible": accessible,
        "error": analysis.get("error"),
        "analysis": analysis,
        "reference_record": saved_record,
        "proposed_memories": proposed_memories,
    }


@router.post("/analyze-zip", summary="Inspect Authorized Uploaded Source ZIP or Project Document")
async def analyze_owner_uploaded_zip_or_doc(
    file: UploadFile = File(...),
    authorized_by_owner: bool = Form(default=False),
    project_id: str | None = Form(default=None),
    notes: str = Form(default=""),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    owner_role = _require_valid_role(current_user)
    if not authorized_by_owner:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Explicit owner authorization is required before inspecting uploaded project archives.",
        )
    clean_pid = _validate_uuid(project_id, "project_id") if project_id else None
    filename = (file.filename or "project.zip")[:120]
    raw_bytes = await file.read(11 * 1024 * 1024)
    low_name = filename.lower()

    if low_name.endswith(".zip"):
        source_kind = "source_zip"
        analysis = analyze_uploaded_zip(raw_bytes, filename)
    elif low_name.endswith((".txt", ".md", ".json", ".csv", ".html", ".css")):
        source_kind = "document"
        decoded = raw_bytes[:50000].decode("utf-8", errors="ignore")
        if low_name.endswith(".html"):
            from app.services.reference_analyzer_service import analyze_website_html

            analysis = analyze_website_html(decoded, filename)
        else:
            analysis = analyze_project_document_or_notes(
                source_kind="document",
                source_label=filename,
                text_content=f"{decoded}\n{notes}",
                owner_role=owner_role,
                settings=settings,
            )
    else:
        source_kind = "screenshot" if low_name.endswith((".png", ".jpg", ".jpeg", ".webp", ".gif")) else "document"
        analysis = analyze_project_document_or_notes(
            source_kind=source_kind,
            source_label=filename,
            text_content=notes,
            owner_role=owner_role,
            settings=settings,
        )

    accessible = bool(analysis.get("accessible"))
    proposed_memories: list[dict[str, Any]] = []
    if accessible:
        proposed_memories = await _persist_proposed_observations(
            owner_user_id=current_user.id,
            owner_role=owner_role,
            project_id=clean_pid,
            source_kind=source_kind,
            source_label=filename,
            proposed=list(analysis.get("proposed_observations") or []),
            token=token,
            settings=settings,
        )

    saved_record = await _save_reference_analysis_record(
        owner_user_id=current_user.id,
        owner_role=owner_role,
        project_id=clean_pid,
        source_kind=source_kind,
        source_label=filename,
        source_url=None,
        authorized_by_owner=True,
        accessible=accessible,
        analysis_summary=analysis,
        proposed_memory_ids=[m["id"] for m in proposed_memories if m.get("id")],
        token=token,
        settings=settings,
    )
    return {
        "accessible": accessible,
        "error": analysis.get("error"),
        "analysis": analysis,
        "reference_record": saved_record,
        "proposed_memories": proposed_memories,
    }


@router.get("/references", summary="List Owner's Authorized Reference & Project Analyses")
async def list_owner_reference_analyses(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    owner_role = _require_valid_role(current_user)
    rows = await safe_user_get(
        "project_reference_analyses",
        token,
        settings,
        {"owner_user_id": f"eq.{current_user.id}", "owner_role": f"eq.{owner_role}", "order": "created_at.desc", "limit": "20"},
    )
    if rows:
        return {"references": rows}
    # Fallback summary from learning events if 020 isn't applied yet
    ev_rows = await safe_user_get(
        "ai_learning_events",
        token,
        settings,
        {"owner_user_id": f"eq.{current_user.id}", "owner_role": f"eq.{owner_role}", "order": "created_at.desc", "limit": "30"},
    )
    refs = [e for e in ev_rows if str(e.get("source_type") or "").startswith("ref_")]
    return {"references": refs}


@router.post("/feedback", summary="Record Ongoing Project Feedback, Milestone Outcome or Design/Code Decision")
async def record_owner_ongoing_feedback(
    payload: OngoingFeedbackRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    owner_role = _require_valid_role(current_user)
    clean_pid = _validate_uuid(payload.project_id, "project_id") if payload.project_id else None
    recorded = await record_decision_learning(
        user_id=current_user.id,
        owner_role=owner_role,
        project_id=clean_pid,
        source_type=payload.source_type,
        decision=payload.decision,
        title=payload.title,
        description=payload.description,
        reason=payload.reason,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    return {
        "recorded": format_unified_memory_record(recorded, owner_role) if recorded else None,
    }


@router.get("/events", summary="Get Owner Personal AI Learning Provenance Events")
async def list_personal_clone_events(
    limit: int = Query(default=40, ge=1, le=100),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    owner_role = _require_valid_role(current_user)
    rows = await safe_user_get(
        "ai_learning_events",
        token,
        settings,
        {"owner_user_id": f"eq.{current_user.id}", "owner_role": f"eq.{owner_role}", "order": "created_at.desc", "limit": str(limit)},
    )
    return {"events": rows}
