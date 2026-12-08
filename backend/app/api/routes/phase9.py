from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.routes.domain import _validate_uuid, supabase_user_request
from app.api.routes.dual_agent import _notify_in_app, _require_authorized_participant
from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser
from app.schemas.phase9 import (
    AutonomyUpdateRequest,
    ProposalCreateRequest,
    ProposalReviewRequest,
    SyncTriggerRequest,
)
from app.services.autonomy_sync_service import (
    REVERSIBLE_LEVEL2_ACTIONS,
    build_sync_snapshot,
    evaluate_autonomy_action,
)
from app.services.dual_agent_service import DualAgentService
from app.services.learning_engine import record_decision_learning, record_selection_or_decision_feedback

router = APIRouter(prefix="/governance", tags=["phase9-autonomy-sync"])


async def _record_audit_log(
    *,
    project_id: str,
    agent_identity: str,
    action_category: str,
    action_description: str,
    triggering_event: str,
    autonomy_level: int,
    authorization_source: str,
    approval_status: str,
    execution_status: str,
    input_reference_ids: list[str] | None = None,
    output_reference_ids: list[str] | None = None,
    error_details: str | None = None,
    token: str,
    settings: Settings,
) -> None:
    try:
        await supabase_user_request(
            "POST",
            "ai_action_audit_logs",
            token,
            settings,
            json_body={
                "project_id": project_id,
                "agent_identity": agent_identity,
                "action_category": action_category,
                "action_description": action_description[:500],
                "triggering_event": triggering_event[:200],
                "input_reference_ids": input_reference_ids or [],
                "output_reference_ids": output_reference_ids or [],
                "autonomy_level": autonomy_level,
                "authorization_source": authorization_source[:120],
                "approval_status": approval_status,
                "execution_status": execution_status,
                "error_details": error_details[:500] if error_details else None,
            },
            prefer="return=minimal",
        )
    except HTTPException:
        pass


async def _get_project_autonomy(
    project_id: str,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    rows = await supabase_user_request(
        "GET",
        "project_autonomy_settings",
        token,
        settings,
        params={"project_id": f"eq.{project_id}", "limit": "1"},
    )
    if isinstance(rows, list) and rows:
        return rows[0]
    return {
        "project_id": project_id,
        "autonomy_level": 1,  # Default Level 1 = Draft
        "allowed_automated_actions": [],
    }


async def _run_project_sync(
    *,
    project: dict[str, Any],
    idempotency_key: str | None,
    force: bool,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    pid = project["id"]
    existing_sync = await supabase_user_request(
        "GET", "project_sync_states", token, settings, params={"project_id": f"eq.{pid}", "limit": "1"}
    )
    current_sync = existing_sync[0] if isinstance(existing_sync, list) and existing_sync else None

    if (
        not force
        and idempotency_key
        and current_sync
        and current_sync.get("last_idempotency_key") == idempotency_key
        and current_sync.get("sync_status") == "synced"
    ):
        return {"duplicate_sync": True, "sync_state": current_sync}

    try:
        reqs = await supabase_user_request("GET", "requirements", token, settings, params={"project_id": f"eq.{pid}"})
        decisions = await supabase_user_request(
            "GET", "project_decision_versions", token, settings, params={"project_id": f"eq.{pid}", "order": "created_at.desc"}
        )
        proposals = await supabase_user_request(
            "GET", "project_proposals", token, settings, params={"project_id": f"eq.{pid}", "order": "created_at.desc"}
        )
        suggestions = await supabase_user_request(
            "GET", "ai_suggestions", token, settings, params={"project_id": f"eq.{pid}"}
        )
        conflicts = await supabase_user_request(
            "GET", "dual_agent_conflicts", token, settings, params={"project_id": f"eq.{pid}"}
        )
        plans = await supabase_user_request(
            "GET", "freelancer_technical_plans", token, settings, params={"project_id": f"eq.{pid}"}
        )
        memories = await supabase_user_request(
            "GET", "freelancer_ai_memory", token, settings, params={"project_id": f"eq.{pid}", "memory_category": "eq.unresolved_question"}
        )
        history = await supabase_user_request(
            "GET", "client_ai_fact_history", token, settings, params={"project_id": f"eq.{pid}", "confirmation_status": "eq.outdated"}
        )

        snapshot = build_sync_snapshot(
            requirements=reqs if isinstance(reqs, list) else [],
            decisions=decisions if isinstance(decisions, list) else [],
            proposals=proposals if isinstance(proposals, list) else [],
            suggestions=suggestions if isinstance(suggestions, list) else [],
            conflicts=conflicts if isinstance(conflicts, list) else [],
            technical_plans=plans if isinstance(plans, list) else [],
            unresolved_memories=memories if isinstance(memories, list) else [],
            outdated_history=history if isinstance(history, list) else [],
        )

        ai_health, _ = await DualAgentService(settings).check_model_health()
        agent_label = "ready" if ai_health.model_available else "unavailable"
        now_iso = datetime.now(timezone.utc).isoformat()

        saved = await supabase_user_request(
            "POST",
            "project_sync_states",
            token,
            settings,
            params={"on_conflict": "project_id"},
            json_body={
                "project_id": pid,
                "client_ai_status": agent_label,
                "freelancer_ai_status": agent_label,
                "dual_agent_status": agent_label,
                "sync_status": "synced",
                "last_synced_at": now_iso,
                "last_idempotency_key": idempotency_key,
                "pending_items": snapshot["pending_proposals"],
                "sync_snapshot": snapshot,
                "last_error": None,
            },
            prefer="resolution=merge-duplicates,return=representation",
        )
        sync_row = saved[0] if isinstance(saved, list) and saved else {"project_id": pid, "sync_status": "synced", "sync_snapshot": snapshot}

        autonomy = await _get_project_autonomy(pid, token, settings)
        await _record_audit_log(
            project_id=pid,
            agent_identity="sync_engine",
            action_category="sync_context",
            action_description="Synchronized confirmed requirements, proposals, milestones, and conflicts.",
            triggering_event="manual_or_approval_sync",
            autonomy_level=int(autonomy.get("autonomy_level", 1)),
            authorization_source="human_triggered_or_approval",
            approval_status="approved",
            execution_status="executed",
            token=token,
            settings=settings,
        )
        return {"duplicate_sync": False, "sync_state": sync_row}
    except Exception as exc:
        err_msg = str(exc)[:400]
        await supabase_user_request(
            "POST",
            "project_sync_states",
            token,
            settings,
            json_body={
                "project_id": pid,
                "sync_status": "failed",
                "last_error": err_msg,
            },
            prefer="resolution=merge-duplicates,return=minimal",
        )
        return {"duplicate_sync": False, "sync_state": {"project_id": pid, "sync_status": "failed", "last_error": err_msg}}


@router.get("/projects/{project_id}/approvals", summary="List Project Proposals & Approvals")
async def list_project_approvals(
    project_id: str,
    status_filter: str = Query(default="all", max_length=40),
    category: str = Query(default="all", max_length=50),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    params: dict[str, str] = {"project_id": f"eq.{project['id']}", "order": "created_at.desc"}
    if status_filter != "all":
        params["approval_status"] = f"eq.{status_filter}"
    if category != "all":
        params["category"] = f"eq.{category}"

    rows = await supabase_user_request("GET", "project_proposals", token, settings, params=params)
    return {
        "project": project,
        "viewer_role": current_user.role,
        "proposals": rows if isinstance(rows, list) else [],
    }


@router.post("/projects/{project_id}/proposals", status_code=status.HTTP_201_CREATED, summary="Create Project Proposal")
async def create_project_proposal(
    project_id: str,
    payload: ProposalCreateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    pid = project["id"]

    if payload.idempotency_key:
        existing = await supabase_user_request(
            "GET",
            "project_proposals",
            token,
            settings,
            params={"project_id": f"eq.{pid}", "idempotency_key": f"eq.{payload.idempotency_key}", "limit": "1"},
        )
        if isinstance(existing, list) and existing:
            return {"duplicate": True, "proposal": existing[0]}

    created = await supabase_user_request(
        "POST",
        "project_proposals",
        token,
        settings,
        json_body={
            "project_id": pid,
            "title": payload.title.strip(),
            "description": payload.description.strip(),
            "category": payload.category,
            "created_by": current_user.id,
            "created_by_identity": f"{current_user.role}:{current_user.username or current_user.id}",
            "supporting_info": payload.supporting_info,
            "previous_value": payload.previous_value,
            "proposed_value": payload.proposed_value,
            "version": 1,
            "approval_status": "draft" if payload.is_draft else "pending",
            "required_approver": payload.required_approver,
            "idempotency_key": payload.idempotency_key,
        },
        prefer="return=representation",
    )
    prop = created[0] if isinstance(created, list) and created else {}

    if not payload.is_draft and project.get("client_id") and payload.required_approver in ("client", "both"):
        await _notify_in_app(
            user_id=str(project["client_id"]),
            project_id=pid,
            event_type="proposal_approval_required",
            title="Approval Required",
            message=f"New proposal '{payload.title}' requires your review.",
            token=token,
            settings=settings,
        )

    return {"duplicate": False, "proposal": prop}


@router.post("/proposals/{proposal_id}/review", summary="Approve, Reject, or Request Changes on Proposal")
async def review_project_proposal(
    proposal_id: str,
    payload: ProposalReviewRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(proposal_id, "proposal_id")
    existing = await supabase_user_request(
        "GET", "project_proposals", token, settings, params={"id": f"eq.{clean_id}", "limit": "1"}
    )
    if not isinstance(existing, list) or not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proposal not found or access denied.")
    proposal = existing[0]
    project = await _require_authorized_participant(str(proposal["project_id"]), current_user, token, settings)
    pid = project["id"]

    # Role authorization check
    req_approver = proposal.get("required_approver", "client")
    if req_approver in ("client", "freelancer") and current_user.role != req_approver:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Only an authorized {req_approver} can review this proposal.",
        )

    # Concurrency & duplicate-approval guard
    current_status = proposal.get("approval_status")
    if current_status in ("approved", "rejected", "cancelled"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Proposal has already been finalized with status '{current_status}'.",
        )
    if payload.expected_version is not None and int(proposal.get("version", 1)) != payload.expected_version:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Stale proposal version. Refresh before reviewing.",
        )

    new_version = int(proposal.get("version", 1)) + (1 if payload.decision == "changes_requested" else 0)
    updated_rows = await supabase_user_request(
        "PATCH",
        "project_proposals",
        token,
        settings,
        params={"id": f"eq.{clean_id}"},
        json_body={
            "approval_status": payload.decision,
            "reviewed_by": current_user.id,
            "reviewed_at": datetime.now(timezone.utc).isoformat(),
            "review_comments": payload.review_comments.strip(),
            "version": new_version,
        },
        prefer="return=representation",
    )
    updated_proposal = updated_rows[0] if isinstance(updated_rows, list) and updated_rows else proposal

    sync_result = None
    if payload.decision == "approved":
        # Append-only versioned decision record
        await supabase_user_request(
            "POST",
            "project_decision_versions",
            token,
            settings,
            json_body={
                "project_id": pid,
                "proposal_id": clean_id,
                "entity_type": proposal.get("category", "project_requirement"),
                "version_number": int(proposal.get("version", 1)),
                "previous_value": proposal.get("previous_value"),
                "proposed_value": proposal.get("proposed_value"),
                "final_approved_value": proposal.get("proposed_value") or {"title": proposal.get("title"), "description": proposal.get("description")},
                "responsible_actor": proposal.get("created_by_identity", "unknown"),
                "approved_by": current_user.id,
                "reason": payload.review_comments.strip() or "Approved by authorized human reviewer.",
            },
            prefer="return=minimal",
        )

        # Apply canonical requirement update if requirement category
        if proposal.get("category") == "project_requirement":
            await supabase_user_request(
                "POST",
                "requirements",
                token,
                settings,
                json_body={
                    "project_id": pid,
                    "created_by": proposal.get("created_by") or current_user.id,
                    "title": proposal.get("title", "Approved Requirement"),
                    "description": proposal.get("description", ""),
                    "category": "functional",
                    "priority": "medium",
                    "status": "approved",
                    "approved_by": current_user.id,
                    "approved_at": datetime.now(timezone.utc).isoformat(),
                },
                prefer="return=minimal",
            )

        sync_result = await _run_project_sync(
            project=project,
            idempotency_key=f"approval-{clean_id}-v{proposal.get('version', 1)}",
            force=True,
            token=token,
            settings=settings,
        )

    # Notify creator if different from reviewer
    creator_id = proposal.get("created_by")
    if creator_id and str(creator_id) != current_user.id:
        await _notify_in_app(
            user_id=str(creator_id),
            project_id=pid,
            event_type=f"proposal_{payload.decision}",
            title=f"Proposal {payload.decision.replace('_', ' ').title()}",
            message=f"'{proposal.get('title')}' was marked {payload.decision.replace('_', ' ')}.",
            token=token,
            settings=settings,
        )

    if current_user.role == "client" and payload.decision in ("approved", "rejected", "changes_requested"):
        try:
            await record_selection_or_decision_feedback(
                client_id=current_user.id,
                project_id=pid,
                source_type="proposal",
                decision=payload.decision,
                item_title=str(proposal.get("title") or "Project Proposal"),
                item_description=str(proposal.get("description") or ""),
                reason=payload.review_comments,
                token=token,
                settings=settings,
            )
        except Exception:
            pass
    elif current_user.role == "freelancer" and payload.decision in ("approved", "rejected", "changes_requested"):
        try:
            await record_decision_learning(
                user_id=current_user.id,
                owner_role="freelancer",
                project_id=pid,
                source_type="proposal",
                decision=payload.decision,
                title=str(proposal.get("title") or "Project Proposal"),
                description=str(proposal.get("description") or ""),
                reason=payload.review_comments,
                token=token,
                settings=settings,
            )
        except Exception:
            pass

    return {"proposal": updated_proposal, "sync": sync_result}


@router.get("/projects/{project_id}/sync", summary="Get Project Synchronization State")
async def get_project_sync_state(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    rows = await supabase_user_request(
        "GET", "project_sync_states", token, settings, params={"project_id": f"eq.{project['id']}", "limit": "1"}
    )
    return {
        "sync_state": rows[0] if isinstance(rows, list) and rows else {"project_id": project["id"], "sync_status": "pending", "sync_snapshot": {}},
    }


@router.post("/projects/{project_id}/sync", summary="Synchronize AI Agents & Project Context")
async def trigger_project_sync(
    project_id: str,
    payload: SyncTriggerRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    return await _run_project_sync(
        project=project,
        idempotency_key=payload.idempotency_key,
        force=payload.force,
        token=token,
        settings=settings,
    )


@router.get("/projects/{project_id}/decisions", summary="List Versioned Project Decision History")
async def list_project_decisions(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    rows = await supabase_user_request(
        "GET",
        "project_decision_versions",
        token,
        settings,
        params={"project_id": f"eq.{project['id']}", "order": "created_at.desc"},
    )
    return {"decisions": rows if isinstance(rows, list) else []}


@router.get("/projects/{project_id}/autonomy", summary="Get Project Autonomy Level")
async def get_project_autonomy(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    autonomy = await _get_project_autonomy(project["id"], token, settings)
    return {"autonomy": autonomy}


@router.put("/projects/{project_id}/autonomy", summary="Configure Project Autonomy Level")
async def update_project_autonomy(
    project_id: str,
    payload: AutonomyUpdateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    if current_user.role != "client" or str(project.get("client_id")) != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the owning client can configure project autonomy levels.",
        )

    safe_actions = [a for a in payload.allowed_automated_actions if a in REVERSIBLE_LEVEL2_ACTIONS]
    saved = await supabase_user_request(
        "POST",
        "project_autonomy_settings",
        token,
        settings,
        json_body={
            "project_id": project["id"],
            "autonomy_level": payload.autonomy_level,
            "allowed_automated_actions": safe_actions if payload.autonomy_level == 2 else [],
            "configured_by": current_user.id,
        },
        prefer="resolution=merge-duplicates,return=representation",
    )
    return {"autonomy": saved[0] if isinstance(saved, list) and saved else {"project_id": project["id"], "autonomy_level": payload.autonomy_level}}


@router.get("/projects/{project_id}/audit-logs", summary="List Immutable AI Action Audit Logs")
async def list_ai_audit_logs(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    rows = await supabase_user_request(
        "GET",
        "ai_action_audit_logs",
        token,
        settings,
        params={"project_id": f"eq.{project['id']}", "order": "created_at.desc", "limit": "50"},
    )
    return {"audit_logs": rows if isinstance(rows, list) else []}


@router.post("/projects/{project_id}/autonomy/evaluate", summary="Evaluate and Audit an AI Action")
async def evaluate_and_log_action(
    project_id: str,
    action_category: str = Query(..., min_length=2, max_length=80),
    agent_identity: str = Query(default="client_ai_twin", max_length=60),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    autonomy = await _get_project_autonomy(project["id"], token, settings)
    level = int(autonomy.get("autonomy_level", 1))
    decision = evaluate_autonomy_action(
        autonomy_level=level,
        action_category=action_category,
        allowed_automated_actions=autonomy.get("allowed_automated_actions"),
    )
    await _record_audit_log(
        project_id=project["id"],
        agent_identity=agent_identity if agent_identity in ("client_ai_twin", "freelancer_ai_assistant", "dual_agent_engine", "sync_engine") else "dual_agent_engine",
        action_category=action_category,
        action_description=decision.reason,
        triggering_event="autonomy_gate_check",
        autonomy_level=level,
        authorization_source=f"autonomy_level_{level}",
        approval_status="not_required" if decision.allowed else "pending",
        execution_status=decision.execution_status,
        token=token,
        settings=settings,
    )
    if not decision.allowed:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=decision.reason)
    return {"allowed": True, "autonomy_level": level, "reason": decision.reason}
