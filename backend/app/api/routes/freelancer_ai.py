import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse

from app.api.routes.domain import _validate_uuid, supabase_user_request
from app.core.auth import get_bearer_token, require_role
from app.core.config import Settings, get_settings
from app.schemas.ai_twin import AiHealthResponse, DiscoveryControlRequest
from app.schemas.auth import AuthenticatedUser
from app.schemas.freelancer_ai import (
    FreelancerAiChatRequest,
    FreelancerAnalyzeRequest,
    FreelancerDraftUpdateRequest,
    FreelancerMemoryCreateRequest,
    FreelancerMemoryUpdateRequest,
    FreelancerOrvynDelegateRequest,
    FreelancerOrvynPlanRequest,
    FreelancerQuestionsRequest,
    FreelancerSummarizeChatRequest,
    FreelancerTechnicalPlanRequest,
    FreelancerTechnicalPlanSaveRequest,
)
from app.services.freelancer_ai_service import FreelancerAiService, FreelancerRagBundle
from app.services.learning_engine import (
    build_discovery_progress_summary,
    detect_discovery_command,
    extract_deterministic_signals,
    fetch_authorized_shareable_client_memories,
    get_discovery_state,
    get_personal_ai_profile,
    insert_freelancer_memory,
    map_freelancer_category,
    record_learning_event,
    safe_user_get,
    save_discovery_state,
    sync_personal_ai_profile_from_memories,
)
from app.services.orvyn_adapter import OrvynAdapter

router = APIRouter(prefix="/freelancer/ai", tags=["freelancer-ai-assistant"])


async def _require_accepted_freelancer_project(
    project_id: str,
    freelancer_id: str,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    """Verify the authenticated freelancer has accepted membership on the requested project."""
    clean_pid = _validate_uuid(project_id, "project_id")
    memberships = await supabase_user_request(
        "GET",
        "project_members",
        token,
        settings,
        params={
            "project_id": f"eq.{clean_pid}",
            "user_id": f"eq.{freelancer_id}",
            "invitation_status": "eq.accepted",
            "limit": "1",
        },
    )
    if not isinstance(memberships, list) or not memberships:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only an accepted freelancer on this project can access Freelancer AI Assistant resources.",
        )

    projects = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"id": f"eq.{clean_pid}", "limit": "1"},
    )
    if not isinstance(projects, list) or not projects:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")
    return projects[0]


async def _load_freelancer_rag_bundle(
    *,
    service: FreelancerAiService,
    freelancer: AuthenticatedUser,
    token: str,
    settings: Settings,
    project: dict[str, Any] | None,
    query: str = "",
    personal_ai_profile: dict[str, Any] | None = None,
) -> FreelancerRagBundle:
    """Load strictly authorized freelancer and project-scoped RAG data."""
    profiles = await supabase_user_request(
        "GET", "profiles", token, settings, params={"id": f"eq.{freelancer.id}", "limit": "1"}
    )
    skills = await supabase_user_request(
        "GET", "freelancer_skills", token, settings, params={"freelancer_id": f"eq.{freelancer.id}"}
    )
    portfolio = await supabase_user_request(
        "GET", "freelancer_portfolio", token, settings, params={"freelancer_id": f"eq.{freelancer.id}"}
    )

    mem_params: dict[str, str] = {
        "freelancer_id": f"eq.{freelancer.id}",
        "is_outdated": "eq.false",
        "order": "updated_at.desc",
        "limit": "100",
    }
    freelancer_memory = await supabase_user_request("GET", "freelancer_ai_memory", token, settings, params=mem_params)
    raw_mem = freelancer_memory if isinstance(freelancer_memory, list) else []
    ranked_mem = await OrvynAdapter.rank_contextual_memories(
        query=query,
        memories=raw_mem,
        settings=settings,
        use_embeddings=len(raw_mem) > 12,
        top_k=24,
    ) if query.strip() else raw_mem[:24]

    requirements: list[dict[str, Any]] = []
    approvals: list[dict[str, Any]] = []
    shared_memories: list[dict[str, Any]] = []
    authorized_messages: list[dict[str, Any]] = []
    authorized_attachments: list[dict[str, Any]] = []

    if project:
        pid = project["id"]
        reqs = await safe_user_get(
            "requirements",
            token,
            settings,
            {"project_id": f"eq.{pid}", "status": "eq.approved"},
            db_fn=supabase_user_request,
        )
        proj_reqs = await safe_user_get(
            "project_requirements",
            token,
            settings,
            {"project_id": f"eq.{pid}", "confirmation_status": "in.(approved,confirmed)"},
            db_fn=supabase_user_request,
        )
        normalized_proj_reqs = [
            {
                **r,
                "title": r.get("requirement_title") or r.get("title") or "",
                "description": r.get("requirement_description") or r.get("description") or "",
                "status": "approved",
            }
            for r in proj_reqs
            if isinstance(r, dict)
        ]
        requirements = [*reqs, *normalized_proj_reqs]

        approvals = await safe_user_get(
            "approvals",
            token,
            settings,
            {"project_id": f"eq.{pid}", "status": "eq.approved"},
            db_fn=supabase_user_request,
        )

        shared_memories = await fetch_authorized_shareable_client_memories(
            project_id=str(pid),
            client_id=str(project.get("client_id") or ""),
            token=token,
            settings=settings,
            db_fn=supabase_user_request,
        )
        if not shared_memories:
            shared_memories = await safe_user_get(
                "client_memory",
                token,
                settings,
                {
                    "project_id": f"eq.{pid}",
                    "is_confirmed": "eq.true",
                    "is_shareable_with_freelancer": "eq.true",
                },
                db_fn=supabase_user_request,
            )

        convs = await safe_user_get(
            "conversations",
            token,
            settings,
            {
                "project_id": f"eq.{pid}",
                "conversation_type": "in.(human_to_human,direct)",
            },
            db_fn=supabase_user_request,
        )
        conv_ids = [str(c["id"]) for c in convs if isinstance(c, dict) and c.get("id")]
        if conv_ids:
            joined_ids = ",".join(conv_ids[:10])
            authorized_messages = await safe_user_get(
                "messages",
                token,
                settings,
                {"conversation_id": f"in.({joined_ids})", "order": "created_at.asc", "limit": "30"},
                db_fn=supabase_user_request,
            )

    return service.build_freelancer_rag_context(
        freelancer_id=freelancer.id,
        profile=profiles[0] if isinstance(profiles, list) and profiles else {"primary_skill": freelancer.primary_skill},
        skills=skills if isinstance(skills, list) else [],
        portfolio=portfolio if isinstance(portfolio, list) else [],
        project=project,
        requirements=requirements,
        approvals=approvals,
        shared_client_memories=shared_memories,
        authorized_messages=authorized_messages,
        authorized_attachments=authorized_attachments,
        freelancer_memory=ranked_mem,
        personal_ai_profile=personal_ai_profile,
    )


@router.get("/health", response_model=AiHealthResponse, summary="Freelancer AI Assistant Model Health")
async def get_freelancer_ai_health(
    _current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    settings: Settings = Depends(get_settings),
) -> AiHealthResponse:
    health, _models = await FreelancerAiService(settings).check_model_health()
    return health


@router.get("/overview", summary="Freelancer AI Assistant Dashboard Overview")
async def get_freelancer_ai_overview(
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    ai_health, installed_models = await FreelancerAiService(settings).check_model_health()

    memberships = await supabase_user_request(
        "GET",
        "project_members",
        token,
        settings,
        params={"user_id": f"eq.{current_user.id}", "order": "created_at.desc"},
    )
    membership_rows = memberships if isinstance(memberships, list) else []

    projects = await supabase_user_request(
        "GET", "projects", token, settings, params={"order": "updated_at.desc"}
    )
    project_by_id = {
        str(p["id"]): p for p in (projects if isinstance(projects, list) else []) if isinstance(p, dict) and p.get("id")
    }

    active_projects: list[dict[str, Any]] = []
    pending_invitations: list[dict[str, Any]] = []
    completed_projects: list[dict[str, Any]] = []
    upcoming_deadlines: list[dict[str, Any]] = []

    for m in membership_rows:
        proj = project_by_id.get(str(m.get("project_id")))
        if not proj:
            continue
        inv_status = m.get("invitation_status")
        if inv_status == "invited":
            pending_invitations.append({**proj, "invitation_status": inv_status})
        elif inv_status == "accepted":
            if proj.get("status") == "completed":
                completed_projects.append(proj)
            else:
                active_projects.append(proj)
                if proj.get("target_deadline"):
                    upcoming_deadlines.append(
                        {
                            "project_id": proj["id"],
                            "title": proj.get("title") or proj.get("project_title") or "Untitled Project",
                            "target_deadline": proj["target_deadline"],
                            "status": proj.get("status"),
                        }
                    )

    convs = await supabase_user_request(
        "GET",
        "freelancer_ai_conversations",
        token,
        settings,
        params={"freelancer_id": f"eq.{current_user.id}", "order": "updated_at.desc", "limit": "10"},
    )
    analyses = await supabase_user_request(
        "GET",
        "freelancer_project_analyses",
        token,
        settings,
        params={"freelancer_id": f"eq.{current_user.id}", "select": "id,project_id,updated_at"},
    )
    plans = await supabase_user_request(
        "GET",
        "freelancer_technical_plans",
        token,
        settings,
        params={"freelancer_id": f"eq.{current_user.id}", "select": "id,project_id,title,status,updated_at"},
    )
    memories = await supabase_user_request(
        "GET",
        "freelancer_ai_memory",
        token,
        settings,
        params={"freelancer_id": f"eq.{current_user.id}", "memory_category": "eq.unresolved_question", "is_outdated": "eq.false"},
    )

    return {
        "assistant_name": "Freelancer AI Assistant",
        "freelancer": {
            "id": current_user.id,
            "full_name": current_user.full_name,
            "username": current_user.username,
            "primary_skill": current_user.primary_skill,
        },
        "ai_health": ai_health.model_dump(),
        "installed_models": installed_models,
        "projects": {
            "active": active_projects,
            "pending_invitations": pending_invitations,
            "completed": completed_projects,
            "upcoming_deadlines": upcoming_deadlines[:5],
            "requiring_attention": [p for p in active_projects if p.get("status") in ("clarifying", "in_review")],
        },
        "productivity": {
            "requirements_analyzed_count": len(analyses) if isinstance(analyses, list) else 0,
            "technical_plans_count": len(plans) if isinstance(plans, list) else 0,
            "pending_questions_count": len(memories) if isinstance(memories, list) else 0,
        },
        "recent_conversations": convs if isinstance(convs, list) else [],
    }


@router.get("/conversations", summary="List Private Freelancer AI Conversations")
async def list_freelancer_ai_conversations(
    project_id: str | None = None,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    params: dict[str, str] = {"freelancer_id": f"eq.{current_user.id}", "order": "updated_at.desc"}
    if project_id:
        params["project_id"] = f"eq.{_validate_uuid(project_id, 'project_id')}"
    rows = await supabase_user_request("GET", "freelancer_ai_conversations", token, settings, params=params)
    return {"conversations": rows if isinstance(rows, list) else []}


@router.get("/conversations/{conversation_id}", summary="Get Private Freelancer AI Conversation")
async def get_freelancer_ai_conversation(
    conversation_id: str,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_cid = _validate_uuid(conversation_id, "conversation_id")
    convs = await supabase_user_request(
        "GET",
        "freelancer_ai_conversations",
        token,
        settings,
        params={"id": f"eq.{clean_cid}", "freelancer_id": f"eq.{current_user.id}", "limit": "1"},
    )
    if not isinstance(convs, list) or not convs:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found or access denied.")
    msgs = await supabase_user_request(
        "GET",
        "freelancer_ai_messages",
        token,
        settings,
        params={"conversation_id": f"eq.{clean_cid}", "order": "created_at.asc"},
    )
    return {"conversation": convs[0], "messages": msgs if isinstance(msgs, list) else []}


@router.delete("/conversations/{conversation_id}", summary="Delete Private Freelancer AI Conversation")
async def delete_freelancer_ai_conversation(
    conversation_id: str,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_cid = _validate_uuid(conversation_id, "conversation_id")
    deleted = await supabase_user_request(
        "DELETE",
        "freelancer_ai_conversations",
        token,
        settings,
        params={"id": f"eq.{clean_cid}", "freelancer_id": f"eq.{current_user.id}"},
        prefer="return=representation",
    )
    if not isinstance(deleted, list) or not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found or access denied.")
    return {"deleted": True, "conversation_id": clean_cid}


@router.post("/chat", summary="Chat with Freelancer AI Assistant")
async def chat_with_freelancer_ai(
    payload: FreelancerAiChatRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project: dict[str, Any] | None = None
    if payload.project_id:
        project = await _require_accepted_freelancer_project(payload.project_id, current_user.id, token, settings)

    if payload.conversation_id:
        clean_cid = _validate_uuid(payload.conversation_id, "conversation_id")
        convs = await supabase_user_request(
            "GET",
            "freelancer_ai_conversations",
            token,
            settings,
            params={"id": f"eq.{clean_cid}", "freelancer_id": f"eq.{current_user.id}", "limit": "1"},
        )
        if not isinstance(convs, list) or not convs:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="AI conversation not found.")
        conv = convs[0]
    else:
        title_prefix = (project.get("title") or project.get("project_title") or "General") if project else "General"
        created = await supabase_user_request(
            "POST",
            "freelancer_ai_conversations",
            token,
            settings,
            json_body={
                "freelancer_id": current_user.id,
                "project_id": project["id"] if project else None,
                "title": f"{title_prefix} — Freelancer AI Assistant",
            },
            prefer="return=representation",
        )
        conv = created[0] if isinstance(created, list) and created else {}
        clean_cid = conv.get("id")

    prior_msgs = await supabase_user_request(
        "GET",
        "freelancer_ai_messages",
        token,
        settings,
        params={"conversation_id": f"eq.{clean_cid}", "order": "created_at.asc"},
    )
    history_rows = prior_msgs if isinstance(prior_msgs, list) else []

    # Preserve user message before calling AI
    user_msg_rows = await supabase_user_request(
        "POST",
        "freelancer_ai_messages",
        token,
        settings,
        json_body={
            "conversation_id": clean_cid,
            "freelancer_id": current_user.id,
            "project_id": project["id"] if project else None,
            "sender_role": "freelancer",
            "content": payload.message.strip(),
            "status": "completed",
        },
        prefer="return=representation",
    )

    service = FreelancerAiService(settings)
    personal_profile = await get_personal_ai_profile(
        user_id=current_user.id, owner_role="freelancer", token=token, settings=settings, db_fn=supabase_user_request
    )
    rag = await _load_freelancer_rag_bundle(
        service=service,
        freelancer=current_user,
        token=token,
        settings=settings,
        project=project,
        query=payload.message,
        personal_ai_profile=personal_profile,
    )
    existing_f_mems = await safe_user_get(
        "freelancer_ai_memory",
        token,
        settings,
        {"freelancer_id": f"eq.{current_user.id}", "is_outdated": "eq.false", "limit": "100"},
        db_fn=supabase_user_request,
    )
    disc_state = await get_discovery_state(
        user_id=current_user.id, owner_role="freelancer", token=token, settings=settings, db_fn=supabase_user_request
    )
    cmd = detect_discovery_command(payload.message)
    if cmd == "stop":
        disc_state["status"] = "stopped"
    elif cmd == "pause":
        disc_state["status"] = "paused"
    elif cmd == "start":
        disc_state["status"] = "active"

    ai_res = await service.chat(
        user_message=payload.message,
        rag=rag,
        conversation_history=history_rows,
        discovery_state=disc_state,
        freelancer_memories=existing_f_mems,
        personal_ai_profile=personal_profile,
    )

    if not ai_res.ai_available or ai_res.data is None:
        if cmd in ("stop", "pause", "start"):
            await save_discovery_state(
                user_id=current_user.id, owner_role="freelancer", state=disc_state, token=token, settings=settings
            )
        notice = (
            f"Freelancer AI Assistant is currently unavailable ({ai_res.model}): "
            f"{ai_res.error or 'Unable to reach AI service.'} "
            "Your message has been saved — please retry once the model is available."
        )
        ai_msg_rows = await supabase_user_request(
            "POST",
            "freelancer_ai_messages",
            token,
            settings,
            json_body={
                "conversation_id": clean_cid,
                "freelancer_id": current_user.id,
                "project_id": project["id"] if project else None,
                "sender_role": "freelancer_ai_assistant",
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

    structured = ai_res.data
    extracted_list = list(structured.extracted_memories or [])
    if not extracted_list and not cmd:
        for d in extract_deterministic_signals(payload.message, owner_role="freelancer")[:3]:
            extracted_list.append(
                type("D", (), {
                    "category": d["category"],
                    "title": d["category"].replace("_", " ").title(),
                    "content": d["content"],
                    "evidence": f"Freelancer chat statement: {payload.message.strip()[:200]}",
                    "confidence": d["confidence"],
                })()
            )

    learned_count = 0
    learned_summaries: list[str] = []
    answered = list(disc_state.get("answered_categories") or [])
    if disc_state.get("last_question_category") and not cmd:
        if extracted_list or len(payload.message.strip().split()) >= 2:
            if disc_state["last_question_category"] not in answered:
                answered.append(str(disc_state["last_question_category"]))
    for ext in extracted_list[:4]:
        row = await insert_freelancer_memory(
            freelancer_id=current_user.id,
            project_id=project["id"] if project else None,
            category=ext.category,
            title=ext.title,
            content=ext.content,
            source_type="freelancer_ai_chat",
            evidence=ext.evidence or "Shared in Freelancer AI chat",
            confidence=ext.confidence,
            is_approved=False,
            source_conversation_id=str(clean_cid) if clean_cid else None,
            existing_memories=existing_f_mems,
            token=token,
            settings=settings,
            db_fn=supabase_user_request,
        )
        if row:
            existing_f_mems.insert(0, row)
            learned_count += 1
            learned_summaries.append(str(row.get("content") or ext.content)[:120])
        cat, _ = map_freelancer_category(ext.category)
        if cat not in answered:
            answered.append(cat)

    asked = list(disc_state.get("asked_questions") or [])
    if disc_state.get("status") == "active" and structured.is_discovery_question and structured.discovery_question:
        q_txt = structured.discovery_question.strip()
        if q_txt and q_txt not in asked:
            asked.append(q_txt)
        disc_state["last_question_category"] = structured.discovery_question_category or "personal_preference"
        disc_state["last_question_text"] = q_txt
    elif disc_state.get("status") != "active":
        disc_state["last_question_category"] = None
        disc_state["last_question_text"] = None
    disc_state["answered_categories"] = answered
    disc_state["asked_questions"] = asked[-30:]
    saved_disc = await save_discovery_state(
        user_id=current_user.id,
        owner_role="freelancer",
        state=disc_state,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    if learned_count > 0:
        await sync_personal_ai_profile_from_memories(
            user_id=current_user.id,
            owner_role="freelancer",
            memories=existing_f_mems,
            token=token,
            settings=settings,
            db_fn=supabase_user_request,
        )

    ai_msg_rows = await supabase_user_request(
        "POST",
        "freelancer_ai_messages",
        token,
        settings,
        json_body={
            "conversation_id": clean_cid,
            "freelancer_id": current_user.id,
            "project_id": project["id"] if project else None,
            "sender_role": "freelancer_ai_assistant",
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
        "learned_memories_count": learned_count,
        "learned_memories": learned_summaries,
        "orvyn": ai_res.orvyn_metadata,
        "discovery": {"status": saved_disc.get("status", "active")},
    }


@router.get("/orvyn/agents", summary="List ORVYN Specialist Personas for Freelancer AI")
async def get_freelancer_orvyn_agents(
    _current_user: AuthenticatedUser = Depends(require_role("freelancer")),
) -> dict[str, Any]:
    return {
        "agents": OrvynAdapter.get_agent_catalog(),
        "orvyn_status": OrvynAdapter.submodule_status(),
    }


@router.post("/projects/{project_id}/orvyn-plan", summary="Generate ORVYN Technical Plan for Accepted Project")
async def generate_freelancer_orvyn_plan(
    project_id: str,
    payload: FreelancerOrvynPlanRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_accepted_freelancer_project(project_id, current_user.id, token, settings)
    personal_profile = await get_personal_ai_profile(
        user_id=current_user.id, owner_role="freelancer", token=token, settings=settings, db_fn=supabase_user_request
    )
    rag = await _load_freelancer_rag_bundle(
        service=FreelancerAiService(settings),
        freelancer=current_user,
        token=token,
        settings=settings,
        project=project,
        query=payload.task,
        personal_ai_profile=personal_profile,
    )
    res = await OrvynAdapter.run_reasoning_plan(
        task=payload.task,
        authorized_context=rag.context_text,
        owner_role="freelancer",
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


@router.post("/delegate", summary="Delegate Technical or Planning Task via ORVYN Multi-Agent Engine")
async def delegate_freelancer_orvyn_task(
    payload: FreelancerOrvynDelegateRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project: dict[str, Any] | None = None
    if payload.project_id:
        project = await _require_accepted_freelancer_project(payload.project_id, current_user.id, token, settings)
    personal_profile = await get_personal_ai_profile(
        user_id=current_user.id, owner_role="freelancer", token=token, settings=settings, db_fn=supabase_user_request
    )
    rag = await _load_freelancer_rag_bundle(
        service=FreelancerAiService(settings),
        freelancer=current_user,
        token=token,
        settings=settings,
        project=project,
        query=payload.task,
        personal_ai_profile=personal_profile,
    )
    res = await OrvynAdapter.run_multi_agent_delegation(
        agent_id=payload.agent_id,
        task=payload.task,
        authorized_context=rag.context_text,
        owner_role="freelancer",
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


@router.post("/chat/stream", summary="Stream Freelancer AI Assistant Response as NDJSON via ORVYN")
async def stream_chat_with_freelancer_ai(
    payload: FreelancerAiChatRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    project: dict[str, Any] | None = None
    if payload.project_id:
        project = await _require_accepted_freelancer_project(payload.project_id, current_user.id, token, settings)

    if payload.conversation_id:
        clean_cid = _validate_uuid(payload.conversation_id, "conversation_id")
        convs = await supabase_user_request(
            "GET",
            "freelancer_ai_conversations",
            token,
            settings,
            params={"id": f"eq.{clean_cid}", "freelancer_id": f"eq.{current_user.id}", "limit": "1"},
        )
        if not isinstance(convs, list) or not convs:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="AI conversation not found.")
        conv = convs[0]
    else:
        title_prefix = (project.get("title") or project.get("project_title") or "General") if project else "General"
        created = await supabase_user_request(
            "POST",
            "freelancer_ai_conversations",
            token,
            settings,
            json_body={
                "freelancer_id": current_user.id,
                "project_id": project["id"] if project else None,
                "title": f"{title_prefix} — Freelancer AI Assistant",
            },
            prefer="return=representation",
        )
        conv = created[0] if isinstance(created, list) and created else {}
        clean_cid = conv.get("id")

    prior_msgs = await supabase_user_request(
        "GET",
        "freelancer_ai_messages",
        token,
        settings,
        params={"conversation_id": f"eq.{clean_cid}", "order": "created_at.asc"},
    )
    history_rows = prior_msgs if isinstance(prior_msgs, list) else []

    user_msg_rows = await supabase_user_request(
        "POST",
        "freelancer_ai_messages",
        token,
        settings,
        json_body={
            "conversation_id": clean_cid,
            "freelancer_id": current_user.id,
            "project_id": project["id"] if project else None,
            "sender_role": "freelancer",
            "content": payload.message.strip(),
            "status": "completed",
        },
        prefer="return=representation",
    )

    personal_profile = await get_personal_ai_profile(
        user_id=current_user.id, owner_role="freelancer", token=token, settings=settings, db_fn=supabase_user_request
    )
    rag = await _load_freelancer_rag_bundle(
        service=FreelancerAiService(settings),
        freelancer=current_user,
        token=token,
        settings=settings,
        project=project,
        query=payload.message,
        personal_ai_profile=personal_profile,
    )
    existing_f_mems = await safe_user_get(
        "freelancer_ai_memory",
        token,
        settings,
        {"freelancer_id": f"eq.{current_user.id}", "is_outdated": "eq.false", "limit": "100"},
        db_fn=supabase_user_request,
    )
    disc_state = await get_discovery_state(
        user_id=current_user.id, owner_role="freelancer", token=token, settings=settings, db_fn=supabase_user_request
    )
    cmd = detect_discovery_command(payload.message)
    if cmd == "stop":
        disc_state["status"] = "stopped"
    elif cmd == "pause":
        disc_state["status"] = "paused"
    elif cmd == "start":
        disc_state["status"] = "active"

    routing = OrvynAdapter.classify_intent(payload.message, role="freelancer")
    disc_progress = build_discovery_progress_summary(
        memories=existing_f_mems, discovery_state=disc_state, owner_role="freelancer"
    )
    f_asked_qs = [str(q) for q in (disc_state.get("asked_questions") or [])[-8:]]
    f_next_cat = (disc_progress["missing_categories"] or ["working_habits"])[0]
    disc_hint = (
        f"Personal discovery is ACTIVE (next focus category: {f_next_cat}). "
        f"Previous question: {disc_state.get('last_question_text') or 'None'}. "
        f"Already asked questions (DO NOT repeat): {'; '.join(f_asked_qs) or 'None'}. "
        "First answer directly. If the freelancer shared a tech stack, coding habit, or preference, briefly note 'I'll remember that...' "
        "and end with ONE concise adaptive question about an unlearned area."
        if disc_state.get("status") == "active"
        else f"Personal discovery is {str(disc_state.get('status') or 'stopped').upper()}. Do NOT ask discovery questions."
    )
    system_prompt = (
        "You are Freelancer AI Assistant on TwinBridge AI.\n"
        f"{routing.mode_guidance}\n"
        f"{disc_hint}\n"
        "Never reveal <think> tags, never accept invitations, approve client budgets/requirements, "
        "or impersonate a human.\n\n"
        f"AUTHORIZED CONTEXT:\n{rag.context_text}"
    )

    hist_lines: list[str] = []
    for m in history_rows[-10:]:
        if isinstance(m, dict) and m.get("status") != "ai_unavailable" and m.get("content"):
            who = "Freelancer" if m.get("sender_role") == "freelancer" else "Freelancer AI Assistant"
            hist_lines.append(f"{who}: {str(m['content'])[:900]}")
    composed_prompt = (
        f"CONVERSATION_HISTORY:\n{chr(10).join(hist_lines) if hist_lines else '(New conversation)'}\n\n"
        f"LATEST_MESSAGE:\n{payload.message.strip()}"
    )

    async def _ndjson_stream():
        final_text = ""
        ai_available = False
        err_msg: str | None = None
        async for evt in OrvynAdapter.stream_chat(
            user_message=payload.message,
            user_prompt=composed_prompt,
            system_prompt=system_prompt,
            twinbridge_role="freelancer",
            settings=settings,
        ):
            if not evt.get("done"):
                yield json.dumps(evt, ensure_ascii=False) + "\n"
            else:
                ai_available = bool(evt.get("ai_available"))
                final_text = str(evt.get("full_text") or "")
                err_msg = evt.get("error")

                learned_count = 0
                answered = list(disc_state.get("answered_categories") or [])
                saved_disc = disc_state
                ai_msg_rows: list[dict[str, Any]] = []
                if ai_available and final_text and not cmd:
                    if disc_state.get("last_question_category") and len(payload.message.strip().split()) >= 2:
                        lcat = str(disc_state["last_question_category"])
                        if lcat not in answered:
                            answered.append(lcat)
                    try:
                        for sig in extract_deterministic_signals(payload.message, owner_role="freelancer")[:3]:
                            row = await insert_freelancer_memory(
                                freelancer_id=current_user.id,
                                project_id=project["id"] if project else None,
                                category=sig["category"],
                                title=sig["category"].replace("_", " ").title(),
                                content=sig["content"],
                                source_type="freelancer_ai_chat",
                                evidence=f"Freelancer streaming chat: {payload.message.strip()[:200]}",
                                confidence=sig["confidence"],
                                is_approved=False,
                                source_conversation_id=str(clean_cid) if clean_cid else None,
                                existing_memories=existing_f_mems,
                                token=token,
                                settings=settings,
                                db_fn=supabase_user_request,
                            )
                            if row:
                                existing_f_mems.insert(0, row)
                                learned_count += 1
                            cat, _ = map_freelancer_category(sig["category"])
                            if cat not in answered:
                                answered.append(cat)
                    except Exception:
                        pass

                asked = list(disc_state.get("asked_questions") or [])
                if disc_state.get("status") == "active" and "?" in final_text:
                    q_candidate = final_text.rsplit("?", 1)[0].split("\n")[-1].split(".")[-1].strip()
                    if len(q_candidate) >= 6:
                        q_full = f"{q_candidate}?"
                        if q_full not in asked:
                            asked.append(q_full)
                        disc_state["last_question_category"] = f_next_cat
                        disc_state["last_question_text"] = q_full
                elif disc_state.get("status") != "active":
                    disc_state["last_question_category"] = None
                    disc_state["last_question_text"] = None
                disc_state["answered_categories"] = answered
                disc_state["asked_questions"] = asked[-30:]
                try:
                    saved_disc = await save_discovery_state(
                        user_id=current_user.id,
                        owner_role="freelancer",
                        state=disc_state,
                        token=token,
                        settings=settings,
                        db_fn=supabase_user_request,
                    )
                except Exception:
                    saved_disc = disc_state

                saved_content = (
                    final_text
                    if (ai_available and final_text)
                    else f"Freelancer AI Assistant is currently unavailable: {err_msg or 'Unable to reach AI service.'}"
                )
                code_check = OrvynAdapter.validate_python_code(saved_content)
                try:
                    ai_msg_rows = await supabase_user_request(
                        "POST",
                        "freelancer_ai_messages",
                        token,
                        settings,
                        json_body={
                            "conversation_id": clean_cid,
                            "freelancer_id": current_user.id,
                            "project_id": project["id"] if project else None,
                            "sender_role": "freelancer_ai_assistant",
                            "content": saved_content,
                            "model_name": evt.get("model"),
                            "status": "completed" if (ai_available and final_text) else "ai_unavailable",
                            "metadata": {"orvyn_intent": routing.intent, "streamed": True, "code_validation": code_check},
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
                    "learned_memories_count": learned_count,
                    "code_validation": code_check,
                    "discovery": {"status": saved_disc.get("status", "active")},
                }
                yield json.dumps(terminal, ensure_ascii=False) + "\n"

    return StreamingResponse(
        _ndjson_stream(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/projects/{project_id}/analysis", summary="Get Saved Project Analysis")
async def get_project_analysis(
    project_id: str,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_accepted_freelancer_project(project_id, current_user.id, token, settings)
    rows = await supabase_user_request(
        "GET",
        "freelancer_project_analyses",
        token,
        settings,
        params={"project_id": f"eq.{project['id']}", "freelancer_id": f"eq.{current_user.id}", "limit": "1"},
    )
    return {
        "project": project,
        "analysis": rows[0] if isinstance(rows, list) and rows else None,
    }


@router.post("/projects/{project_id}/analyze", summary="Run 14-Part AI Project Analysis")
async def analyze_project(
    project_id: str,
    payload: FreelancerAnalyzeRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_accepted_freelancer_project(project_id, current_user.id, token, settings)
    service = FreelancerAiService(settings)
    rag = await _load_freelancer_rag_bundle(
        service=service, freelancer=current_user, token=token, settings=settings, project=project
    )
    ai_res = await service.analyze_project(rag=rag, focus=payload.focus)
    if not ai_res.ai_available or ai_res.data is None:
        return {"ai_available": False, "analysis": None, "error": ai_res.error}

    analysis_dict = ai_res.data.model_dump()
    saved = await supabase_user_request(
        "POST",
        "freelancer_project_analyses",
        token,
        settings,
        json_body={
            "freelancer_id": current_user.id,
            "project_id": project["id"],
            "analysis": analysis_dict,
            "model_name": ai_res.model,
        },
        prefer="resolution=merge-duplicates,return=representation",
    )
    return {
        "ai_available": True,
        "analysis": saved[0] if isinstance(saved, list) and saved else {"analysis": analysis_dict},
    }


@router.get("/projects/{project_id}/technical-plan", summary="List Saved Technical Plans for Project")
async def list_technical_plans(
    project_id: str,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_accepted_freelancer_project(project_id, current_user.id, token, settings)
    rows = await supabase_user_request(
        "GET",
        "freelancer_technical_plans",
        token,
        settings,
        params={"project_id": f"eq.{project['id']}", "freelancer_id": f"eq.{current_user.id}", "order": "updated_at.desc"},
    )
    return {"plans": rows if isinstance(rows, list) else []}


@router.post("/projects/{project_id}/technical-plan", summary="Generate 7-Phase Technical Plan")
async def generate_technical_plan(
    project_id: str,
    payload: FreelancerTechnicalPlanRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_accepted_freelancer_project(project_id, current_user.id, token, settings)
    service = FreelancerAiService(settings)
    rag = await _load_freelancer_rag_bundle(
        service=service, freelancer=current_user, token=token, settings=settings, project=project
    )
    ai_res = await service.generate_technical_plan(rag=rag, instructions=payload.instructions)
    if not ai_res.ai_available or ai_res.data is None:
        return {"ai_available": False, "plan": None, "error": ai_res.error}

    plan_data = ai_res.data.model_dump()
    saved = await supabase_user_request(
        "POST",
        "freelancer_technical_plans",
        token,
        settings,
        json_body={
            "freelancer_id": current_user.id,
            "project_id": project["id"],
            "title": f"{project.get('title') or 'Project'} — Technical Plan",
            "project_understanding": plan_data["project_understanding"],
            "phases": plan_data["phases"],
            "is_freelancer_approved": False,
            "status": "draft",
            "model_name": ai_res.model,
        },
        prefer="return=representation",
    )
    return {
        "ai_available": True,
        "plan": saved[0] if isinstance(saved, list) and saved else plan_data,
        "estimate_disclaimer": plan_data["estimate_disclaimer"],
    }


@router.put("/projects/{project_id}/technical-plan/{plan_id}", summary="Edit and Save Technical Plan")
async def save_technical_plan(
    project_id: str,
    plan_id: str,
    payload: FreelancerTechnicalPlanSaveRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_accepted_freelancer_project(project_id, current_user.id, token, settings)
    clean_plan_id = _validate_uuid(plan_id, "plan_id")
    updated = await supabase_user_request(
        "PATCH",
        "freelancer_technical_plans",
        token,
        settings,
        params={"id": f"eq.{clean_plan_id}", "project_id": f"eq.{project['id']}", "freelancer_id": f"eq.{current_user.id}"},
        json_body={
            "title": payload.title.strip(),
            "project_understanding": payload.project_understanding.strip(),
            "phases": payload.phases,
            "is_freelancer_approved": payload.is_freelancer_approved,
            "status": payload.status,
        },
        prefer="return=representation",
    )
    if not isinstance(updated, list) or not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Technical plan not found or access denied.")
    # Ongoing development learning: observe approved/edited technical plan patterns as project-specific observations
    if payload.is_freelancer_approved or payload.project_understanding.strip():
        try:
            existing_f = await safe_user_get(
                "freelancer_ai_memory", token, settings, {"freelancer_id": f"eq.{current_user.id}", "limit": "60"}
            )
            await insert_freelancer_memory(
                freelancer_id=current_user.id,
                project_id=str(project["id"]),
                category="design_and_dev_choices",
                title=f"Technical plan choice: {payload.title.strip()[:60]}",
                content=f"Organized technical plan for '{payload.title.strip()[:80]}': {payload.project_understanding.strip()[:260]}",
                source_type="technical_plan",
                evidence=f"Freelancer {'approved' if payload.is_freelancer_approved else 'edited'} 7-phase technical plan",
                confidence=0.76 if payload.is_freelancer_approved else 0.65,
                is_approved=False,
                memory_scope="project_design",
                existing_memories=existing_f,
                token=token,
                settings=settings,
                db_fn=supabase_user_request,
            )
        except Exception:
            pass
    return {"plan": updated[0]}


@router.post("/projects/{project_id}/questions", summary="Prepare Grouped Client Questions Draft")
async def prepare_client_questions(
    project_id: str,
    payload: FreelancerQuestionsRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_accepted_freelancer_project(project_id, current_user.id, token, settings)
    service = FreelancerAiService(settings)
    rag = await _load_freelancer_rag_bundle(
        service=service, freelancer=current_user, token=token, settings=settings, project=project
    )
    ai_res = await service.prepare_client_questions(rag=rag, focus_area=payload.focus_area)
    if not ai_res.ai_available or ai_res.data is None:
        return {"ai_available": False, "questions": None, "error": ai_res.error}
    return {"ai_available": True, "questions": ai_res.data.model_dump()}


@router.post("/projects/{project_id}/summarize-chat", summary="Summarize Authorized Project Conversations")
async def summarize_project_chat(
    project_id: str,
    payload: FreelancerSummarizeChatRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = payload
    project = await _require_accepted_freelancer_project(project_id, current_user.id, token, settings)
    service = FreelancerAiService(settings)
    rag = await _load_freelancer_rag_bundle(
        service=service, freelancer=current_user, token=token, settings=settings, project=project
    )
    ai_res = await service.summarize_authorized_chat(rag=rag)
    if not ai_res.ai_available or ai_res.data is None:
        return {"ai_available": False, "summary": None, "error": ai_res.error}
    return {"ai_available": True, "summary": ai_res.data.model_dump()}


@router.post("/projects/{project_id}/draft-update", summary="Draft Professional Project Update")
async def draft_project_update(
    project_id: str,
    payload: FreelancerDraftUpdateRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_accepted_freelancer_project(project_id, current_user.id, token, settings)
    service = FreelancerAiService(settings)
    rag = await _load_freelancer_rag_bundle(
        service=service, freelancer=current_user, token=token, settings=settings, project=project
    )
    ai_res = await service.draft_project_update(rag=rag, progress_notes=payload.progress_notes, tone=payload.tone)
    if not ai_res.ai_available or ai_res.data is None:
        return {"ai_available": False, "draft": None, "error": ai_res.error}
    return {"ai_available": True, "draft": ai_res.data.model_dump()}


@router.get("/projects/{project_id}/memory", summary="Get Freelancer Project Memory")
async def get_freelancer_project_memory(
    project_id: str,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_accepted_freelancer_project(project_id, current_user.id, token, settings)
    rows = await supabase_user_request(
        "GET",
        "freelancer_ai_memory",
        token,
        settings,
        params={"project_id": f"eq.{project['id']}", "freelancer_id": f"eq.{current_user.id}", "order": "updated_at.desc"},
    )
    return {"memories": rows if isinstance(rows, list) else []}


@router.post("/projects/{project_id}/memory", status_code=status.HTTP_201_CREATED, summary="Save Freelancer Memory")
async def create_freelancer_project_memory(
    project_id: str,
    payload: FreelancerMemoryCreateRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _require_accepted_freelancer_project(project_id, current_user.id, token, settings)
    rows = await supabase_user_request(
        "POST",
        "freelancer_ai_memory",
        token,
        settings,
        json_body={
            "freelancer_id": current_user.id,
            "project_id": project["id"],
            "memory_category": payload.memory_category,
            "title": payload.title.strip(),
            "content": payload.content.strip(),
            "structured_data": payload.structured_data,
            "is_freelancer_approved": payload.is_freelancer_approved,
            "is_outdated": payload.memory_category == "outdated",
        },
        prefer="return=representation",
    )
    return {"memory": rows[0] if isinstance(rows, list) and rows else None}


@router.patch("/memory/{memory_id}", summary="Update Freelancer Memory")
async def update_freelancer_memory(
    memory_id: str,
    payload: FreelancerMemoryUpdateRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_mid = _validate_uuid(memory_id, "memory_id")
    existing_rows = await supabase_user_request(
        "GET",
        "freelancer_ai_memory",
        token,
        settings,
        params={"id": f"eq.{clean_mid}", "freelancer_id": f"eq.{current_user.id}", "limit": "1"},
    )
    if not isinstance(existing_rows, list) or not existing_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory record not found or access denied.")
    existing = existing_rows[0]

    raw_patch = {k: v for k, v in payload.model_dump(exclude_none=True).items()}
    if not raw_patch:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="No fields provided to update.")

    sd = dict(existing.get("structured_data") or {}) if isinstance(existing.get("structured_data"), dict) else {}
    effective_approved = raw_patch.get("is_freelancer_approved", bool(existing.get("is_freelancer_approved")))
    effective_privacy = raw_patch.get("privacy_status") or sd.get("privacy_status") or existing.get("privacy_status") or "private"
    if not effective_approved:
        effective_privacy = "private"
    if "privacy_status" in raw_patch or "is_freelancer_approved" in raw_patch:
        sd["privacy_status"] = effective_privacy
    if "knowledge_category" in raw_patch:
        sd["knowledge_category"] = raw_patch["knowledge_category"]

    patch_body: dict[str, Any] = {
        k: v for k, v in raw_patch.items() if k not in ("privacy_status",)
    }
    patch_body["structured_data"] = sd
    extended_patch = {
        **patch_body,
        "privacy_status": effective_privacy,
        "confirmation_status": "confirmed" if effective_approved else "unconfirmed",
    }

    try:
        rows = await supabase_user_request(
            "PATCH",
            "freelancer_ai_memory",
            token,
            settings,
            params={"id": f"eq.{clean_mid}", "freelancer_id": f"eq.{current_user.id}"},
            json_body=extended_patch,
            prefer="return=representation",
        )
    except HTTPException:
        rows = await supabase_user_request(
            "PATCH",
            "freelancer_ai_memory",
            token,
            settings,
            params={"id": f"eq.{clean_mid}", "freelancer_id": f"eq.{current_user.id}"},
            json_body=patch_body,
            prefer="return=representation",
        )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory record not found or access denied.")

    updated_row = rows[0]
    if "content" in raw_patch or "is_freelancer_approved" in raw_patch:
        await record_learning_event(
            owner_user_id=current_user.id,
            owner_role="freelancer",
            project_id=str(existing["project_id"]) if existing.get("project_id") else None,
            source_type="owner_correction" if "content" in raw_patch else "owner_confirmation",
            evidence=f"Updated to: {str(updated_row.get('content') or '')[:200]}",
            extracted_category=str(updated_row.get("knowledge_category") or updated_row.get("memory_category") or "personal_preference"),
            signal_polarity="positive",
            confidence=0.95 if effective_approved else 0.75,
            memory_id=clean_mid,
            token=token,
            settings=settings,
            db_fn=supabase_user_request,
        )
    all_mems = await safe_user_get(
        "freelancer_ai_memory", token, settings, {"freelancer_id": f"eq.{current_user.id}", "is_outdated": "eq.false", "limit": "60"}
    )
    await sync_personal_ai_profile_from_memories(
        user_id=current_user.id,
        owner_role="freelancer",
        memories=all_mems,
        token=token,
        settings=settings,
        db_fn=supabase_user_request,
    )
    return {"memory": updated_row}


@router.delete("/memory/{memory_id}", summary="Delete Freelancer Memory")
async def delete_freelancer_memory(
    memory_id: str,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_mid = _validate_uuid(memory_id, "memory_id")
    await supabase_user_request(
        "DELETE",
        "freelancer_ai_memory",
        token,
        settings,
        params={"id": f"eq.{clean_mid}", "freelancer_id": f"eq.{current_user.id}"},
    )
    return {"deleted": True, "memory_id": clean_mid}


@router.get("/discovery", summary="Get Freelancer Discovery Status & Learned Profile")
async def get_freelancer_discovery_status(
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    memories = await safe_user_get(
        "freelancer_ai_memory",
        token,
        settings,
        {"freelancer_id": f"eq.{current_user.id}", "is_outdated": "eq.false", "order": "updated_at.desc", "limit": "100"},
    )
    disc_state = await get_discovery_state(
        user_id=current_user.id, owner_role="freelancer", token=token, settings=settings
    )
    summary = build_discovery_progress_summary(
        memories=memories, discovery_state=disc_state, owner_role="freelancer"
    )
    return {
        "discovery": {
            "status": summary["status"],
            "progress_percent": summary["progress_percent"],
            "completed_categories_count": summary["completed_categories_count"],
            "total_categories": summary["total_categories"],
            "answered_categories": summary["answered_categories"],
            "missing_categories": summary["missing_categories"],
        },
        "memories": memories,
        "learned_by_category": summary["grouped_memories"],
    }


@router.post("/discovery", summary="Control Freelancer Personal Discovery Mode")
async def control_freelancer_discovery(
    payload: DiscoveryControlRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    disc_state = await get_discovery_state(
        user_id=current_user.id, owner_role="freelancer", token=token, settings=settings
    )
    status_map = {"start": "active", "resume": "active", "pause": "paused", "stop": "stopped"}
    disc_state["status"] = status_map[payload.action]
    saved = await save_discovery_state(
        user_id=current_user.id, owner_role="freelancer", state=disc_state, token=token, settings=settings
    )
    return {"action": payload.action, "discovery": {"status": saved.get("status", "active")}}
