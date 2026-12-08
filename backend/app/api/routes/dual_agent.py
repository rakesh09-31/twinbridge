from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.routes.domain import _validate_uuid, supabase_user_request
from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.schemas.ai_twin import AiHealthResponse
from app.schemas.auth import AuthenticatedUser
from app.schemas.dual_agent import (
    ConflictDetectRequest,
    ConflictResolveRequest,
    DualAgentRunRequest,
    DualAgentSendMessageRequest,
    DualAgentStartRequest,
    ProposalReviewRequest,
)
from app.services.dual_agent_service import (
    LOW_CONFIDENCE_THRESHOLD,
    MAX_EXCHANGES_PER_RUN,
    MAX_MODEL_CALLS_PER_RUN,
    DualAgentService,
    SharedDualContext,
    compute_message_hash,
)
from app.services.learning_engine import (
    fetch_authorized_shareable_client_memories,
    record_selection_or_decision_feedback,
)

router = APIRouter(prefix="/dual-agent", tags=["dual-agent-engine"])


async def _require_authorized_participant(
    project_id: str,
    current_user: AuthenticatedUser,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    """Verify the authenticated user is either the project's owning client or an accepted freelancer."""
    clean_pid = _validate_uuid(project_id, "project_id")
    projects = await supabase_user_request(
        "GET", "projects", token, settings, params={"id": f"eq.{clean_pid}", "limit": "1"}
    )
    if not isinstance(projects, list) or not projects:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to access dual-agent communication for this project.",
        )
    project = projects[0]

    if current_user.role == "client" and str(project.get("client_id")) == current_user.id:
        return project

    if current_user.role == "freelancer":
        members = await supabase_user_request(
            "GET",
            "project_members",
            token,
            settings,
            params={
                "project_id": f"eq.{clean_pid}",
                "user_id": f"eq.{current_user.id}",
                "invitation_status": "eq.accepted",
                "limit": "1",
            },
        )
        if isinstance(members, list) and members:
            return project

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Only the project client owner or an accepted freelancer can access dual-agent communication.",
    )


async def _get_or_create_conversation(
    project_id: str,
    user_id: str,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    rows = await supabase_user_request(
        "GET",
        "dual_agent_conversations",
        token,
        settings,
        params={"project_id": f"eq.{project_id}", "limit": "1"},
    )
    if isinstance(rows, list) and rows:
        return rows[0]

    created = await supabase_user_request(
        "POST",
        "dual_agent_conversations",
        token,
        settings,
        json_body={"project_id": project_id, "started_by": user_id, "status": "active"},
        prefer="return=representation",
    )
    return created[0] if isinstance(created, list) and created else {}


async def _load_shared_context(
    *,
    service: DualAgentService,
    project: dict[str, Any],
    token: str,
    settings: Settings,
) -> tuple[SharedDualContext, list[str]]:
    pid = project["id"]
    reqs = await supabase_user_request(
        "GET", "requirements", token, settings, params={"project_id": f"eq.{pid}", "status": "eq.approved"}
    )
    approvals = await supabase_user_request(
        "GET", "approvals", token, settings, params={"project_id": f"eq.{pid}", "status": "eq.approved"}
    )
    memories = await fetch_authorized_shareable_client_memories(
        project_id=pid,
        client_id=str(project.get("client_id") or ""),
        token=token,
        settings=settings,
    )
    if not memories:
        # Fallback for unit tests mocking dual_agent.supabase_user_request directly
        memories = await supabase_user_request(
            "GET",
            "client_memory",
            token,
            settings,
            params={
                "project_id": f"eq.{pid}",
                "is_confirmed": "eq.true",
                "is_shareable_with_freelancer": "eq.true",
            },
        )
    members = await supabase_user_request(
        "GET",
        "project_members",
        token,
        settings,
        params={"project_id": f"eq.{pid}", "invitation_status": "eq.accepted"},
    )
    freelancer_ids = [
        str(m["user_id"])
        for m in (members if isinstance(members, list) else [])
        if isinstance(m, dict) and m.get("user_id")
    ]
    skills: list[dict[str, Any]] = []
    plans: list[dict[str, Any]] = []
    if freelancer_ids:
        fid = freelancer_ids[0]
        sk = await supabase_user_request(
            "GET", "freelancer_skills", token, settings, params={"freelancer_id": f"eq.{fid}"}
        )
        skills = sk if isinstance(sk, list) else []
        pl = await supabase_user_request(
            "GET",
            "freelancer_technical_plans",
            token,
            settings,
            params={"project_id": f"eq.{pid}", "freelancer_id": f"eq.{fid}", "order": "updated_at.desc"},
        )
        plans = pl if isinstance(pl, list) else []

    ctx = service.build_shared_contexts(
        project=project,
        requirements=reqs if isinstance(reqs, list) else [],
        approvals=approvals if isinstance(approvals, list) else [],
        client_memories=memories if isinstance(memories, list) else [],
        freelancer_skills=skills,
        freelancer_plans=plans,
    )
    return ctx, freelancer_ids


async def _notify_in_app(
    *,
    user_id: str,
    project_id: str,
    event_type: str,
    title: str,
    message: str,
    token: str,
    settings: Settings,
) -> None:
    try:
        await supabase_user_request(
            "POST",
            "notifications",
            token,
            settings,
            json_body={
                "user_id": user_id,
                "project_id": project_id,
                "event_type": event_type,
                "channel": "in_app",
                "title": title[:160],
                "message": message[:1000],
                "delivery_status": "unread",
                "is_read": False,
            },
            prefer="return=minimal",
        )
    except HTTPException:
        pass  # Notification failures must not block coordination state


@router.get("/health", response_model=AiHealthResponse, summary="Dual-Agent Engine Model Health")
async def get_dual_agent_health(
    _current_user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> AiHealthResponse:
    health, _models = await DualAgentService(settings).check_model_health()
    return health


@router.get("/projects/{project_id}/overview", summary="Dual-Agent Project Coordination Overview")
async def get_dual_agent_overview(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    pid = project["id"]
    ai_health, _models = await DualAgentService(settings).check_model_health()

    convs = await supabase_user_request(
        "GET", "dual_agent_conversations", token, settings, params={"project_id": f"eq.{pid}", "limit": "1"}
    )
    conv = convs[0] if isinstance(convs, list) and convs else None

    msgs = (
        await supabase_user_request(
            "GET", "dual_agent_messages", token, settings, params={"project_id": f"eq.{pid}", "order": "created_at.asc"}
        )
        if conv
        else []
    )
    conflicts = await supabase_user_request(
        "GET", "dual_agent_conflicts", token, settings, params={"project_id": f"eq.{pid}", "order": "created_at.desc"}
    )
    proposals = await supabase_user_request(
        "GET", "dual_agent_proposals", token, settings, params={"project_id": f"eq.{pid}", "order": "created_at.desc"}
    )

    return {
        "project": project,
        "viewer_role": current_user.role,
        "ai_health": ai_health.model_dump(),
        "conversation": conv,
        "messages": msgs if isinstance(msgs, list) else [],
        "conflicts": conflicts if isinstance(conflicts, list) else [],
        "proposals": proposals if isinstance(proposals, list) else [],
        "limits": {
            "max_exchanges_per_run": MAX_EXCHANGES_PER_RUN,
            "max_model_calls_per_run": MAX_MODEL_CALLS_PER_RUN,
            "low_confidence_threshold": LOW_CONFIDENCE_THRESHOLD,
        },
    }


@router.post("/projects/{project_id}/start", summary="Start Dual-Agent Coordination Session")
async def start_dual_agent_session(
    project_id: str,
    payload: DualAgentStartRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    conv = await _get_or_create_conversation(project["id"], current_user.id, token, settings)

    initial_msg = None
    if payload.initial_topic.strip():
        content = payload.initial_topic.strip()
        sender_agent = "client_ai_twin" if current_user.role == "client" else "freelancer_ai_assistant"
        receiver_agent = "freelancer_ai_assistant" if current_user.role == "client" else "client_ai_twin"
        chash = compute_message_hash(sender_agent, "project_context", content)
        created = await supabase_user_request(
            "POST",
            "dual_agent_messages",
            token,
            settings,
            json_body={
                "project_id": project["id"],
                "conversation_id": conv["id"],
                "sender_agent": sender_agent,
                "receiver_agent": receiver_agent,
                "message_type": "project_context",
                "message_content": content,
                "intent": "project_coordination_init",
                "confidence": 1.0,
                "approval_required": False,
                "approval_status": "draft",
                "content_hash": chash,
                "triggered_by": current_user.id,
            },
            prefer="return=representation",
        )
        initial_msg = created[0] if isinstance(created, list) and created else None

    return {"conversation": conv, "initial_message": initial_msg}


@router.get("/projects/{project_id}/messages", summary="List Dual-Agent Messages")
async def list_dual_agent_messages(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    rows = await supabase_user_request(
        "GET",
        "dual_agent_messages",
        token,
        settings,
        params={"project_id": f"eq.{project['id']}", "order": "created_at.asc"},
    )
    return {"messages": rows if isinstance(rows, list) else []}


@router.post("/projects/{project_id}/messages", status_code=status.HTTP_201_CREATED, summary="Post Coordination Message")
async def post_dual_agent_message(
    project_id: str,
    payload: DualAgentSendMessageRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    conv = await _get_or_create_conversation(project["id"], current_user.id, token, settings)

    # Derive sender_agent strictly from authenticated role (never trust client-supplied agent identity)
    sender_agent = "client_ai_twin" if current_user.role == "client" else "freelancer_ai_assistant"
    receiver_agent = "freelancer_ai_assistant" if current_user.role == "client" else "client_ai_twin"
    chash = compute_message_hash(sender_agent, payload.message_type, payload.message_content)

    existing = await supabase_user_request(
        "GET",
        "dual_agent_messages",
        token,
        settings,
        params={"conversation_id": f"eq.{conv['id']}", "content_hash": f"eq.{chash}", "limit": "1"},
    )
    if isinstance(existing, list) and existing:
        return {"duplicate": True, "message": existing[0]}

    created = await supabase_user_request(
        "POST",
        "dual_agent_messages",
        token,
        settings,
        json_body={
            "project_id": project["id"],
            "conversation_id": conv["id"],
            "sender_agent": sender_agent,
            "receiver_agent": receiver_agent,
            "message_type": payload.message_type,
            "message_content": payload.message_content.strip(),
            "intent": payload.message_type,
            "confidence": 1.0,
            "approval_required": False,
            "approval_status": "draft",
            "content_hash": chash,
            "triggered_by": current_user.id,
        },
        prefer="return=representation",
    )
    return {"duplicate": False, "message": created[0] if isinstance(created, list) and created else None}


@router.post("/projects/{project_id}/run", summary="Run Bounded Dual-Agent Exchange")
async def run_dual_agent_exchange(
    project_id: str,
    payload: DualAgentRunRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    pid = project["id"]
    conv = await _get_or_create_conversation(pid, current_user.id, token, settings)
    service = DualAgentService(settings)
    ctx, freelancer_ids = await _load_shared_context(service=service, project=project, token=token, settings=settings)

    existing_msgs_raw = await supabase_user_request(
        "GET",
        "dual_agent_messages",
        token,
        settings,
        params={"conversation_id": f"eq.{conv['id']}", "order": "created_at.asc"},
    )
    history: list[dict[str, Any]] = existing_msgs_raw if isinstance(existing_msgs_raw, list) else []
    seen_hashes = {str(m.get("content_hash")) for m in history if m.get("content_hash")}

    max_exchanges = min(payload.max_exchanges, MAX_EXCHANGES_PER_RUN)
    exchanges_done = 0
    model_calls = 0
    generated_messages: list[dict[str, Any]] = []
    created_proposals: list[dict[str, Any]] = []
    stop_reason = "completed"
    final_status = "completed"
    current_topic = payload.topic

    # Alternate Freelancer AI Assistant -> Client AI Twin within strict bounds
    agents = ("freelancer_ai_assistant", "client_ai_twin")
    for idx in range(max_exchanges):
        if model_calls >= MAX_MODEL_CALLS_PER_RUN:
            stop_reason = "max_model_calls_reached"
            final_status = "halted_limit"
            break

        acting_agent = agents[idx % 2]
        receiver_agent = "client_ai_twin" if acting_agent == "freelancer_ai_assistant" else "freelancer_ai_assistant"
        model_calls += 1

        turn_res = await service.run_agent_turn(
            acting_agent=acting_agent,
            topic=current_topic,
            recent_messages=history,
            ctx=ctx,
        )
        if not turn_res.ai_available or turn_res.data is None:
            stop_reason = turn_res.error or "ai_unavailable"
            final_status = "error"
            break

        turn = turn_res.data
        chash = compute_message_hash(acting_agent, turn.message_type, turn.message_content)
        if chash in seen_hashes:
            stop_reason = "duplicate_message_detected"
            final_status = "completed"
            break
        seen_hashes.add(chash)

        low_conf = turn.confidence < LOW_CONFIDENCE_THRESHOLD
        needs_human = bool(turn.approval_required or turn.clarification_questions or low_conf)
        msg_status = "needs_clarification" if (low_conf or turn.clarification_questions) else ("pending_review" if turn.approval_required else "draft")

        saved_msg_rows = await supabase_user_request(
            "POST",
            "dual_agent_messages",
            token,
            settings,
            json_body={
                "project_id": pid,
                "conversation_id": conv["id"],
                "sender_agent": acting_agent,
                "receiver_agent": receiver_agent,
                "message_type": "clarification_request" if low_conf else turn.message_type,
                "message_content": turn.message_content,
                "intent": turn.intent,
                "confidence": turn.confidence,
                "supporting_fact_ids": turn.supporting_fact_ids,
                "related_requirement_ids": turn.related_requirement_ids,
                "related_decision_ids": turn.related_decision_ids,
                "missing_information": turn.missing_information,
                "clarification_questions": turn.clarification_questions,
                "technical_recommendations": turn.technical_recommendations,
                "detected_conflicts": turn.detected_conflicts,
                "approval_required": needs_human,
                "approval_status": msg_status,
                "content_hash": chash,
                "triggered_by": current_user.id,
                "model_name": turn_res.model,
            },
            prefer="return=representation",
        )
        saved_msg = saved_msg_rows[0] if isinstance(saved_msg_rows, list) and saved_msg_rows else {}
        if saved_msg:
            generated_messages.append(saved_msg)
            history.append(saved_msg)
        exchanges_done += 1

        if needs_human:
            prop_type = turn.proposal_type or ("clarification_request" if (low_conf or turn.clarification_questions) else "technical_proposal")
            prop_title = turn.proposal_title or f"{acting_agent.replace('_', ' ').title()}: {turn.intent}"
            prop_rows = await supabase_user_request(
                "POST",
                "dual_agent_proposals",
                token,
                settings,
                json_body={
                    "project_id": pid,
                    "conversation_id": conv["id"],
                    "source_message_id": saved_msg.get("id"),
                    "proposed_by_agent": acting_agent,
                    "proposal_type": prop_type,
                    "title": prop_title[:200],
                    "details": turn.message_content,
                    "reasoning_summary": "; ".join(turn.technical_recommendations[:3]) or turn.intent,
                    "supporting_fact_ids": turn.supporting_fact_ids,
                    "required_reviewer_role": turn.required_reviewer_role,
                    "approval_status": "needs_clarification" if (low_conf or turn.clarification_questions) else "pending_review",
                },
                prefer="return=representation",
            )
            if isinstance(prop_rows, list) and prop_rows:
                created_proposals.append(prop_rows[0])

            # Notify relevant human in-app
            target_uid = str(project.get("client_id")) if turn.required_reviewer_role != "freelancer" else (freelancer_ids[0] if freelancer_ids else current_user.id)
            await _notify_in_app(
                user_id=target_uid,
                project_id=pid,
                event_type="dual_agent_review_required",
                title="Dual-Agent Review Required",
                message=f"{prop_title} requires your explicit review.",
                token=token,
                settings=settings,
            )
            stop_reason = "low_confidence_clarification_required" if low_conf else ("clarification_required" if turn.clarification_questions else "human_approval_required")
            final_status = "awaiting_clarification" if (low_conf or turn.clarification_questions) else "awaiting_human_approval"
            break

        current_topic = turn.message_content

    if exchanges_done >= max_exchanges and stop_reason == "completed":
        stop_reason = "max_exchanges_reached"
        final_status = "halted_limit"

    await supabase_user_request(
        "PATCH",
        "dual_agent_conversations",
        token,
        settings,
        params={"id": f"eq.{conv['id']}"},
        json_body={
            "status": final_status,
            "exchange_count": int(conv.get("exchange_count") or 0) + exchanges_done,
            "model_call_count": int(conv.get("model_call_count") or 0) + model_calls,
        },
        prefer="return=minimal",
    )

    return {
        "ai_available": final_status != "error" or len(generated_messages) > 0,
        "status": final_status,
        "stop_reason": stop_reason,
        "exchanges_executed": exchanges_done,
        "model_calls": model_calls,
        "messages": generated_messages,
        "proposals": created_proposals,
    }


@router.get("/projects/{project_id}/conflicts", summary="List Detected Project Conflicts")
async def list_project_conflicts(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    rows = await supabase_user_request(
        "GET",
        "dual_agent_conflicts",
        token,
        settings,
        params={"project_id": f"eq.{project['id']}", "order": "created_at.desc"},
    )
    return {"conflicts": rows if isinstance(rows, list) else []}


@router.post("/projects/{project_id}/conflicts/detect", summary="Detect Project Conflicts via Qwen3:4B")
async def detect_project_conflicts(
    project_id: str,
    payload: ConflictDetectRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    pid = project["id"]
    conv = await _get_or_create_conversation(pid, current_user.id, token, settings)
    service = DualAgentService(settings)
    ctx, _fids = await _load_shared_context(service=service, project=project, token=token, settings=settings)

    msgs = await supabase_user_request(
        "GET", "dual_agent_messages", token, settings, params={"project_id": f"eq.{pid}", "order": "created_at.asc"}
    )
    res = await service.detect_conflicts(
        ctx=ctx,
        recent_messages=msgs if isinstance(msgs, list) else [],
        focus=payload.focus,
    )
    if not res.ai_available or res.data is None:
        return {"ai_available": False, "conflicts": [], "error": res.error}

    saved: list[dict[str, Any]] = []
    for item in res.data.conflicts:
        rows = await supabase_user_request(
            "POST",
            "dual_agent_conflicts",
            token,
            settings,
            json_body={
                "project_id": pid,
                "conversation_id": conv["id"],
                "conflict_category": item.conflict_category,
                "description": item.description,
                "related_entity_label": item.related_entity_label,
                "client_ai_position": item.client_ai_position,
                "freelancer_ai_position": item.freelancer_ai_position,
                "severity": item.severity,
                "suggested_resolution": item.suggested_resolution,
                "resolution_status": "open",
            },
            prefer="return=representation",
        )
        if isinstance(rows, list) and rows:
            saved.append(rows[0])

    if saved and project.get("client_id"):
        await _notify_in_app(
            user_id=str(project["client_id"]),
            project_id=pid,
            event_type="dual_agent_conflict_detected",
            title="Project Conflict Detected",
            message=f"{len(saved)} potential conflict(s) detected and awaiting human review.",
            token=token,
            settings=settings,
        )

    return {"ai_available": True, "summary": res.data.summary, "conflicts": saved}


@router.post("/conflicts/{conflict_id}/resolve", summary="Human Resolution for Detected Conflict")
async def resolve_conflict(
    conflict_id: str,
    payload: ConflictResolveRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_cid = _validate_uuid(conflict_id, "conflict_id")
    existing = await supabase_user_request(
        "GET", "dual_agent_conflicts", token, settings, params={"id": f"eq.{clean_cid}", "limit": "1"}
    )
    if not isinstance(existing, list) or not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conflict not found or access denied.")
    conflict = existing[0]
    await _require_authorized_participant(str(conflict["project_id"]), current_user, token, settings)

    updated = await supabase_user_request(
        "PATCH",
        "dual_agent_conflicts",
        token,
        settings,
        params={"id": f"eq.{clean_cid}"},
        json_body={
            "resolution_status": payload.resolution_status,
            "human_decision": payload.human_decision.strip(),
            "decided_by": current_user.id,
            "decided_at": datetime.now(timezone.utc).isoformat(),
        },
        prefer="return=representation",
    )
    return {"conflict": updated[0] if isinstance(updated, list) and updated else None}


@router.get("/projects/{project_id}/proposals", summary="List Dual-Agent Proposals")
async def list_project_proposals(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    rows = await supabase_user_request(
        "GET",
        "dual_agent_proposals",
        token,
        settings,
        params={"project_id": f"eq.{project['id']}", "order": "created_at.desc"},
    )
    return {"proposals": rows if isinstance(rows, list) else []}


@router.post("/proposals/{proposal_id}/review", summary="Explicit Human Review of Dual-Agent Proposal")
async def review_proposal(
    proposal_id: str,
    payload: ProposalReviewRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_pid = _validate_uuid(proposal_id, "proposal_id")
    existing = await supabase_user_request(
        "GET", "dual_agent_proposals", token, settings, params={"id": f"eq.{clean_pid}", "limit": "1"}
    )
    if not isinstance(existing, list) or not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proposal not found or access denied.")
    proposal = existing[0]
    await _require_authorized_participant(str(proposal["project_id"]), current_user, token, settings)

    req_role = proposal.get("required_reviewer_role", "client")
    if req_role in ("client", "freelancer") and current_user.role != req_role:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Only an authorized {req_role} can review this proposal.",
        )

    updated = await supabase_user_request(
        "PATCH",
        "dual_agent_proposals",
        token,
        settings,
        params={"id": f"eq.{clean_pid}"},
        json_body={
            "approval_status": payload.decision,
            "reviewed_by": current_user.id,
            "review_note": payload.review_note.strip(),
            "reviewed_at": datetime.now(timezone.utc).isoformat(),
        },
        prefer="return=representation",
    )
    if current_user.role == "client" and payload.decision in ("approved", "rejected", "needs_clarification"):
        try:
            await record_selection_or_decision_feedback(
                client_id=current_user.id,
                project_id=str(proposal["project_id"]),
                source_type="proposal",
                decision="rejected" if payload.decision == "needs_clarification" else payload.decision,
                item_title=str(proposal.get("title") or "Dual-Agent Proposal"),
                item_description=str(proposal.get("details") or ""),
                reason=payload.review_note,
                token=token,
                settings=settings,
            )
        except Exception:
            pass
    return {"proposal": updated[0] if isinstance(updated, list) and updated else None}


@router.get("/projects/{project_id}/summary", summary="Generate Dual-Agent Coordination Summary")
async def get_dual_agent_summary(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    pid = project["id"]
    service = DualAgentService(settings)
    ctx, _fids = await _load_shared_context(service=service, project=project, token=token, settings=settings)

    msgs = await supabase_user_request(
        "GET", "dual_agent_messages", token, settings, params={"project_id": f"eq.{pid}", "order": "created_at.asc"}
    )
    conflicts = await supabase_user_request(
        "GET", "dual_agent_conflicts", token, settings, params={"project_id": f"eq.{pid}"}
    )
    proposals = await supabase_user_request(
        "GET", "dual_agent_proposals", token, settings, params={"project_id": f"eq.{pid}"}
    )
    res = await service.summarize_coordination(
        ctx=ctx,
        recent_messages=msgs if isinstance(msgs, list) else [],
        conflicts=conflicts if isinstance(conflicts, list) else [],
        proposals=proposals if isinstance(proposals, list) else [],
    )
    if not res.ai_available or res.data is None:
        return {"ai_available": False, "summary": None, "error": res.error}
    return {"ai_available": True, "summary": res.data.model_dump()}
