"""Phase 10: Intelligent Solution Discovery Engine API routes."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.routes.domain import _validate_uuid, supabase_user_request
from app.api.routes.dual_agent import _notify_in_app, _require_authorized_participant
from app.api.routes.phase9 import _record_audit_log
from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser
from app.schemas.solution_discovery import (
    AnalyzeReferenceRequest,
    BookmarkRequest,
    CreateProposalFromResultRequest,
    DiscoveryHealthResponse,
    DiscoverySearchRequest,
    ShareReferenceRequest,
)
from app.services.ai_provider import get_ai_provider, is_provider_model_available
from app.services.learning_engine import record_selection_or_decision_feedback
from app.services.solution_discovery_service import SolutionDiscoveryService

router = APIRouter(prefix="/discovery", tags=["solution-discovery"])


async def _fetch_authorized_result(
    result_id: str,
    current_user: AuthenticatedUser,
    token: str,
    settings: Settings,
) -> tuple[dict[str, Any], dict[str, Any]]:
    clean_id = _validate_uuid(result_id, "result_id")
    rows = await supabase_user_request(
        "GET",
        "discovery_search_results",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Discovery result not found or access denied.",
        )
    result_row = rows[0]
    project = await _require_authorized_participant(
        str(result_row["project_id"]),
        current_user,
        token,
        settings,
    )
    return result_row, project


@router.get("/health", response_model=DiscoveryHealthResponse)
async def discovery_health(
    current_user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> DiscoveryHealthResponse:
    """Report web search provider status and active AI provider availability (never exposing API keys)."""
    _ = current_user
    ai_provider = get_ai_provider(settings)
    reachable, models, err = await ai_provider.check_health()
    active_model = ai_provider.model
    provider_label = ai_provider.provider_name
    ai_ok = bool(reachable) and is_provider_model_available(provider_label, models, active_model)
    search_provider = settings.effective_search_provider
    is_live = settings.is_web_search_configured

    if is_live and ai_ok:
        msg = f"Live web search ({search_provider}) and {provider_label} ({active_model}) are ready."
    elif not is_live and ai_ok:
        msg = (
            f"No live web search API key configured; running in AI-only recommendation mode with "
            f"{provider_label} ({active_model})."
        )
    elif is_live and not ai_ok:
        detail = f" ({err})" if err else ""
        msg = f"Live web search ({search_provider}) is configured, but AI provider '{provider_label}' ({active_model}) is unavailable{detail}."
    else:
        detail = f" ({err})" if err else ""
        msg = f"Both live web search provider and AI provider '{provider_label}' are currently unconfigured/unavailable{detail}."

    return DiscoveryHealthResponse(
        status="ok" if (is_live or ai_ok) else "degraded",
        search_provider=search_provider,
        is_live_web_configured=is_live,
        ollama_available=ai_ok,
        ollama_model=active_model,
        message=msg,
    )


@router.post("/projects/{project_id}/search")
async def run_solution_discovery(
    project_id: str,
    payload: DiscoverySearchRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Run intelligent solution discovery for a project using Qwen3:4B and optional live search."""
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    pid = str(project["id"])

    service = SolutionDiscoveryService(settings)
    outcome = await service.discover(
        problem_statement=payload.problem_statement,
        categories=payload.categories,
        project=project,
        max_results_per_category=payload.max_results_per_category,
        include_ai_only_fallback=payload.include_ai_only_fallback,
    )

    session_rows = await supabase_user_request(
        "POST",
        "discovery_sessions",
        token,
        settings,
        json_body={
            "project_id": pid,
            "initiated_by": current_user.id,
            "initiated_by_role": current_user.role,
            "problem_statement": payload.problem_statement.strip(),
            "selected_categories": payload.categories,
            "generated_queries": outcome["generated_queries"],
            "search_provider": outcome["search_provider"],
            "is_live_web_verified": outcome["is_live_web_verified"],
            "provider_status": outcome["provider_status"],
            "summary": outcome["summary"],
            "status": "completed",
        },
        prefer="return=representation",
    )
    session = session_rows[0] if isinstance(session_rows, list) and session_rows else {}
    session_id = str(session.get("id") or "")

    inserted_results: list[dict[str, Any]] = []
    if session_id and outcome["results"]:
        result_payloads = [
            {
                "session_id": session_id,
                "project_id": pid,
                **item,
            }
            for item in outcome["results"]
        ]
        created_results = await supabase_user_request(
            "POST",
            "discovery_search_results",
            token,
            settings,
            json_body=result_payloads,
            prefer="return=representation",
        )
        if isinstance(created_results, list):
            inserted_results = created_results

    inserted_recs: list[dict[str, Any]] = []
    if session_id and outcome["recommendations"]:
        rec_payloads = [
            {
                "session_id": session_id,
                "project_id": pid,
                **rec,
            }
            for rec in outcome["recommendations"]
        ]
        created_recs = await supabase_user_request(
            "POST",
            "discovery_recommendations",
            token,
            settings,
            json_body=rec_payloads,
            prefer="return=representation",
        )
        if isinstance(created_recs, list):
            inserted_recs = created_recs

    await _record_audit_log(
        project_id=pid,
        agent_identity=f"{current_user.role}:{current_user.username or current_user.id}",
        action_category="solution_discovery_search",
        action_description=outcome["notice"] or "Completed solution discovery session.",
        triggering_event="api:/discovery/projects/{project_id}/search",
        autonomy_level=1,
        authorization_source=current_user.role,
        approval_status="not_required",
        execution_status="completed",
        input_reference_ids=[],
        output_reference_ids=[session_id] if session_id else [],
        token=token,
        settings=settings,
    )

    return {
        "session": session,
        "results": [{**r, "is_bookmarked": False} for r in inserted_results],
        "recommendations": inserted_recs,
        "notice": outcome["notice"],
    }


@router.get("/projects/{project_id}/sessions")
async def list_discovery_sessions(
    project_id: str,
    limit: int = Query(default=20, ge=1, le=100),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """List past solution discovery sessions for an authorized project."""
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    pid = str(project["id"])
    sessions = await supabase_user_request(
        "GET",
        "discovery_sessions",
        token,
        settings,
        params={
            "project_id": f"eq.{pid}",
            "order": "created_at.desc",
            "limit": str(limit),
        },
    )
    return {
        "project_id": pid,
        "sessions": sessions if isinstance(sessions, list) else [],
    }


@router.get("/projects/{project_id}/results")
async def list_discovery_results(
    project_id: str,
    session_id: str | None = Query(default=None),
    category: str | None = Query(default=None),
    bookmarked_only: bool = Query(default=False),
    limit: int = Query(default=60, ge=1, le=200),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """List discovery results (optionally filtered by session, category, or bookmarks)."""
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    pid = str(project["id"])

    params: dict[str, str] = {
        "project_id": f"eq.{pid}",
        "order": "relevance_score.desc,created_at.desc",
        "limit": str(limit),
    }
    if session_id:
        params["session_id"] = f"eq.{_validate_uuid(session_id, 'session_id')}"
    if category:
        params["category"] = f"eq.{category}"

    rows = await supabase_user_request("GET", "discovery_search_results", token, settings, params=params)
    results = rows if isinstance(rows, list) else []

    bookmarks = await supabase_user_request(
        "GET",
        "discovery_bookmarks",
        token,
        settings,
        params={"project_id": f"eq.{pid}", "user_id": f"eq.{current_user.id}"},
    )
    bookmarked_ids = {
        str(b["result_id"])
        for b in (bookmarks if isinstance(bookmarks, list) else [])
        if b.get("result_id")
    }

    recs_params: dict[str, str] = {"project_id": f"eq.{pid}", "order": "created_at.desc", "limit": "20"}
    if session_id:
        recs_params["session_id"] = f"eq.{_validate_uuid(session_id, 'session_id')}"
    recs = await supabase_user_request(
        "GET", "discovery_recommendations", token, settings, params=recs_params
    )

    enriched = [{**r, "is_bookmarked": str(r.get("id")) in bookmarked_ids} for r in results]
    if bookmarked_only:
        enriched = [r for r in enriched if r["is_bookmarked"]]

    return {
        "project_id": pid,
        "results": enriched,
        "recommendations": recs if isinstance(recs, list) else [],
    }


@router.get("/results/{result_id}")
async def get_discovery_result_detail(
    result_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Retrieve a single discovery result with bookmark & sharing state."""
    result_row, project = await _fetch_authorized_result(result_id, current_user, token, settings)
    pid = str(project["id"])
    rid = str(result_row["id"])

    bookmarks = await supabase_user_request(
        "GET",
        "discovery_bookmarks",
        token,
        settings,
        params={"result_id": f"eq.{rid}", "user_id": f"eq.{current_user.id}", "limit": "1"},
    )
    shared = await supabase_user_request(
        "GET",
        "discovery_shared_references",
        token,
        settings,
        params={"result_id": f"eq.{rid}", "order": "created_at.desc"},
    )
    return {
        "project_id": pid,
        "result": {**result_row, "is_bookmarked": bool(isinstance(bookmarks, list) and bookmarks)},
        "shared_references": shared if isinstance(shared, list) else [],
    }


@router.post("/results/{result_id}/bookmark")
async def toggle_discovery_bookmark(
    result_id: str,
    payload: BookmarkRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Bookmark or unbookmark a discovery result for the current participant."""
    result_row, project = await _fetch_authorized_result(result_id, current_user, token, settings)
    pid = str(project["id"])
    rid = str(result_row["id"])

    existing = await supabase_user_request(
        "GET",
        "discovery_bookmarks",
        token,
        settings,
        params={"project_id": f"eq.{pid}", "result_id": f"eq.{rid}", "user_id": f"eq.{current_user.id}", "limit": "1"},
    )
    if isinstance(existing, list) and existing:
        await supabase_user_request(
            "DELETE",
            "discovery_bookmarks",
            token,
            settings,
            params={"id": f"eq.{existing[0]['id']}"},
        )
        return {"result_id": rid, "bookmarked": False}

    created = await supabase_user_request(
        "POST",
        "discovery_bookmarks",
        token,
        settings,
        json_body={
            "project_id": pid,
            "result_id": rid,
            "user_id": current_user.id,
            "note": payload.note.strip(),
        },
        prefer="return=representation",
    )
    if current_user.role == "client":
        try:
            await record_selection_or_decision_feedback(
                client_id=current_user.id,
                project_id=pid,
                source_type="design_reference",
                decision="bookmarked",
                item_title=str(result_row.get("title") or "Discovery Reference"),
                item_description=str(result_row.get("snippet") or result_row.get("why_relevant") or ""),
                reason=payload.note,
                token=token,
                settings=settings,
            )
        except Exception:
            pass

    return {
        "result_id": rid,
        "bookmarked": True,
        "bookmark": created[0] if isinstance(created, list) and created else {},
    }


@router.post("/results/{result_id}/share")
async def share_discovery_reference(
    result_id: str,
    payload: ShareReferenceRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Share a discovery reference into project chat or dual-agent context (never auto-approves)."""
    result_row, project = await _fetch_authorized_result(result_id, current_user, token, settings)
    pid = str(project["id"])
    rid = str(result_row["id"])

    created = await supabase_user_request(
        "POST",
        "discovery_shared_references",
        token,
        settings,
        json_body={
            "project_id": pid,
            "result_id": rid,
            "shared_by": current_user.id,
            "shared_by_role": current_user.role,
            "target_channel": payload.target_channel,
            "note": payload.note.strip(),
        },
        prefer="return=representation",
    )

    recipient_id = (
        project.get("accepted_freelancer_id")
        if current_user.role == "client"
        else project.get("client_id")
    )
    if recipient_id:
        await _notify_in_app(
            user_id=str(recipient_id),
            project_id=pid,
            event_type="discovery_reference_shared",
            title="Solution Reference Shared",
            message=f"A reference '{result_row.get('title')}' was shared via {payload.target_channel.replace('_', ' ')}.",
            token=token,
            settings=settings,
        )

    return {
        "shared": created[0] if isinstance(created, list) and created else {},
        "auto_approved": False,
    }


@router.post("/results/{result_id}/analyze")
async def analyze_discovery_reference(
    result_id: str,
    payload: AnalyzeReferenceRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Run Qwen3:4B deep evaluation on a single discovery reference."""
    result_row, project = await _fetch_authorized_result(result_id, current_user, token, settings)
    rid = str(result_row["id"])

    service = SolutionDiscoveryService(settings)
    deep = await service.analyze_single_reference(
        result_row=result_row,
        project=project,
        focus_question=payload.focus_question,
    )

    updated_analysis = {
        **(result_row.get("ai_analysis") or {}),
        "deep_evaluation": deep.model_dump(),
    }
    await supabase_user_request(
        "PATCH",
        "discovery_search_results",
        token,
        settings,
        params={"id": f"eq.{rid}"},
        json_body={
            "ai_analysis": updated_analysis,
            "complexity_level": deep.complexity_level,
            "estimated_effort": deep.estimated_effort[:120],
            "dependencies": deep.dependencies[:10],
        },
    )
    return {
        "result_id": rid,
        "analysis": deep.model_dump(),
    }


@router.post("/results/{result_id}/proposal")
async def create_proposal_from_discovery(
    result_id: str,
    payload: CreateProposalFromResultRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Convert a discovery result into a Phase 9 human-approved project proposal (pending)."""
    result_row, project = await _fetch_authorized_result(result_id, current_user, token, settings)
    pid = str(project["id"])
    rid = str(result_row["id"])

    proposal_title = (payload.title or f"Adopt Reference: {result_row.get('title', 'Solution')}").strip()[:200]
    verified_label = (
        f"Live web verified via {result_row.get('source_provider', 'web')}"
        if result_row.get("is_live_web_verified")
        else "AI-only recommendation (not live-web verified)"
    )
    description_parts = [
        payload.rationale.strip() or result_row.get("why_relevant") or result_row.get("snippet") or "",
        f"Category: {result_row.get('category')}",
        f"Verification: {verified_label}",
    ]
    if result_row.get("url"):
        description_parts.append(f"Reference URL: {result_row['url']}")
    if payload.expected_impact.strip():
        description_parts.append(f"Expected Impact: {payload.expected_impact.strip()}")

    required_approver = "both" if project.get("accepted_freelancer_id") else "client"

    created = await supabase_user_request(
        "POST",
        "project_proposals",
        token,
        settings,
        json_body={
            "project_id": pid,
            "title": proposal_title,
            "description": "\n".join(p for p in description_parts if p),
            "category": "technical_proposal",
            "created_by": current_user.id,
            "created_by_identity": f"{current_user.role}:{current_user.username or current_user.id}",
            "supporting_info": {
                "source": "phase10_solution_discovery",
                "discovery_result_id": rid,
                "url": result_row.get("url", ""),
                "is_live_web_verified": bool(result_row.get("is_live_web_verified")),
                "complexity_level": result_row.get("complexity_level", "medium"),
                "dependencies": result_row.get("dependencies", []),
            },
            "previous_value": None,
            "proposed_value": {
                "title": result_row.get("title"),
                "category": result_row.get("category"),
                "url": result_row.get("url", ""),
                "estimated_effort": result_row.get("estimated_effort", ""),
            },
            "version": 1,
            "approval_status": "pending",
            "required_approver": required_approver,
            "idempotency_key": f"discovery-{rid}-{uuid.uuid4().hex[:8]}",
        },
        prefer="return=representation",
    )
    proposal = created[0] if isinstance(created, list) and created else {}
    proposal_id = proposal.get("id")

    await supabase_user_request(
        "POST",
        "discovery_shared_references",
        token,
        settings,
        json_body={
            "project_id": pid,
            "result_id": rid,
            "shared_by": current_user.id,
            "shared_by_role": current_user.role,
            "target_channel": "proposal",
            "note": payload.rationale.strip()[:500],
            "proposal_id": proposal_id,
        },
    )

    await _record_audit_log(
        project_id=pid,
        agent_identity=f"{current_user.role}:{current_user.username or current_user.id}",
        action_category="discovery_to_proposal",
        action_description=f"Created Phase 9 proposal from discovery result {rid}.",
        triggering_event="api:/discovery/results/{result_id}/proposal",
        autonomy_level=1,
        authorization_source=current_user.role,
        approval_status="pending",
        execution_status="drafted",
        input_reference_ids=[rid],
        output_reference_ids=[str(proposal_id)] if proposal_id else [],
        token=token,
        settings=settings,
    )

    return {
        "proposal": proposal,
        "requires_human_approval": True,
    }
