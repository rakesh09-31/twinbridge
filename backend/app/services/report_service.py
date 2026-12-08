"""Phase 11: Project Progress & Authorized Report Assembly Service."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from app.api.routes.domain import supabase_user_request
from app.core.config import Settings
from app.schemas.phase11 import REPORT_TYPE_LABELS, ProjectProgressMetrics, ReportType


async def _safe_fetch(
    table: str,
    token: str,
    settings: Settings,
    params: dict[str, str],
) -> list[dict[str, Any]]:
    """Query Supabase safely, returning [] if an optional/unmigrated table returns an error."""
    try:
        rows = await supabase_user_request("GET", table, token, settings, params=params)
        return rows if isinstance(rows, list) else []
    except Exception:
        return []


async def compute_project_progress(
    *,
    project: dict[str, Any],
    token: str,
    settings: Settings,
) -> ProjectProgressMetrics:
    """Compute honest project progress solely from actual persisted project records."""
    pid = str(project["id"])
    milestones = await _safe_fetch(
        "project_milestones", token, settings, {"project_id": f"eq.{pid}"}
    )
    requirements = await _safe_fetch(
        "project_requirements", token, settings, {"project_id": f"eq.{pid}"}
    )
    proposals = await _safe_fetch(
        "project_proposals", token, settings, {"project_id": f"eq.{pid}"}
    )
    conflicts = await _safe_fetch(
        "dual_agent_conflicts", token, settings, {"project_id": f"eq.{pid}"}
    )
    sync_states = await _safe_fetch(
        "project_sync_states", token, settings, {"project_id": f"eq.{pid}", "limit": "1"}
    )

    total_ms = len(milestones)
    completed_ms = sum(
        1 for m in milestones if str(m.get("status") or "").lower() in {"completed", "approved", "done"}
    )
    pending_ms = max(0, total_ms - completed_ms)
    ms_pct = round((completed_ms / total_ms) * 100.0, 1) if total_ms > 0 else None

    total_req = len(requirements)
    approved_req = sum(
        1 for r in requirements if str(r.get("status") or "").lower() in {"approved", "confirmed"}
    )
    rejected_req = sum(1 for r in requirements if str(r.get("status") or "").lower() == "rejected")
    pending_req = max(0, total_req - approved_req - rejected_req)
    req_pct = round((approved_req / total_req) * 100.0, 1) if total_req > 0 else None

    pending_approvals = sum(
        1
        for p in proposals
        if str(p.get("approval_status") or "").lower() in {"pending", "changes_requested"}
    )
    approved_props = sum(
        1 for p in proposals if str(p.get("approval_status") or "").lower() == "approved"
    )
    rejected_props = sum(
        1 for p in proposals if str(p.get("approval_status") or "").lower() == "rejected"
    )
    open_conflicts = sum(
        1 for c in conflicts if str(c.get("resolution_status") or "").lower() in {"open", "pending"}
    )

    sync_row = sync_states[0] if sync_states else {}
    sync_health = str(sync_row.get("sync_status") or "not_synced")

    timestamps = [
        str(project.get("updated_at") or project.get("created_at") or ""),
        *(str(m.get("updated_at") or m.get("created_at") or "") for m in milestones),
        *(str(r.get("updated_at") or r.get("created_at") or "") for r in requirements),
        *(str(p.get("updated_at") or p.get("created_at") or "") for p in proposals),
    ]
    valid_ts = [t for t in timestamps if t]
    last_activity = max(valid_ts) if valid_ts else None

    return ProjectProgressMetrics(
        project_id=pid,
        overall_status=str(project.get("status") or "open"),
        total_milestones=total_ms,
        completed_milestones=completed_ms,
        pending_milestones=pending_ms,
        milestone_completion_pct=ms_pct,
        total_requirements=total_req,
        approved_requirements=approved_req,
        pending_requirements=pending_req,
        rejected_requirements=rejected_req,
        requirement_approval_pct=req_pct,
        pending_approvals=pending_approvals,
        approved_proposals=approved_props,
        rejected_proposals=rejected_props,
        outstanding_decisions=pending_approvals + open_conflicts,
        open_conflicts=open_conflicts,
        sync_health=sync_health,
        last_activity_at=last_activity,
    )


async def assemble_project_report(
    *,
    project: dict[str, Any],
    report_type: ReportType,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    """Assemble structured, privacy-safe project report data from authorized records only."""
    pid = str(project["id"])
    progress = await compute_project_progress(project=project, token=token, settings=settings)

    milestones = await _safe_fetch(
        "project_milestones", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.asc"}
    )
    requirements = await _safe_fetch(
        "project_requirements", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.asc"}
    )
    decisions = await _safe_fetch(
        "project_decisions", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc"}
    )
    proposals = await _safe_fetch(
        "project_proposals", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc"}
    )
    decision_versions = await _safe_fetch(
        "project_decision_versions", token, settings, {"project_id": f"eq.{pid}", "order": "version.desc"}
    )
    autonomy = await _safe_fetch(
        "project_autonomy_settings", token, settings, {"project_id": f"eq.{pid}", "limit": "1"}
    )
    sync_states = await _safe_fetch(
        "project_sync_states", token, settings, {"project_id": f"eq.{pid}", "limit": "1"}
    )
    audit_logs = await _safe_fetch(
        "ai_action_audit_logs", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc", "limit": "30"}
    )
    dual_proposals = await _safe_fetch(
        "dual_agent_proposals", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc", "limit": "30"}
    )
    conversations = await _safe_fetch(
        "conversations", token, settings, {"project_id": f"eq.{pid}"}
    )
    discovery_results = await _safe_fetch(
        "discovery_search_results", token, settings, {"project_id": f"eq.{pid}", "order": "relevance_score.desc", "limit": "20"}
    )
    discovery_recs = await _safe_fetch(
        "discovery_recommendations", token, settings, {"project_id": f"eq.{pid}", "order": "created_at.desc", "limit": "10"}
    )
    discovery_bookmarks = await _safe_fetch(
        "discovery_bookmarks", token, settings, {"project_id": f"eq.{pid}"}
    )

    generated_at = datetime.now(timezone.utc).isoformat()
    overview = {
        "project_id": pid,
        "title": project.get("title") or "Untitled Project",
        "description": project.get("description") or "",
        "status": project.get("status") or "open",
        "created_at": project.get("created_at"),
        "client_id": project.get("client_id"),
        "accepted_freelancer_id": project.get("accepted_freelancer_id"),
        "milestones_count": len(milestones),
        "progress": progress.model_dump(),
    }

    req_section = {
        "total": len(requirements),
        "confirmed": [r for r in requirements if str(r.get("status")).lower() == "confirmed"],
        "approved": [r for r in requirements if str(r.get("status")).lower() == "approved"],
        "pending": [r for r in requirements if str(r.get("status")).lower() in {"pending", "draft"}],
        "rejected": [r for r in requirements if str(r.get("status")).lower() == "rejected"],
        "version_history": decision_versions[:15],
    }

    comm_section = {
        "human_threads_count": len(conversations),
        "approved_decisions": [d for d in decisions if str(d.get("status")).lower() == "approved"],
        "pending_questions": [
            p for p in dual_proposals if str(p.get("proposal_type") or "").lower() == "clarification"
        ],
        "milestones": milestones,
        "note": "Private Client AI Twin and Freelancer AI Assistant conversations are excluded.",
    }

    ai_section = {
        "dual_agent_proposals_count": len(dual_proposals),
        "dual_agent_proposals": dual_proposals[:15],
        "audit_logs": [
            {
                "action_category": a.get("action_category"),
                "action_description": a.get("action_description"),
                "approval_status": a.get("approval_status"),
                "execution_status": a.get("execution_status"),
                "created_at": a.get("created_at"),
            }
            for a in audit_logs[:20]
        ],
        "sync_state": sync_states[0] if sync_states else {"sync_status": "not_synced"},
        "note": "Internal model chain-of-thought and private agent memory are excluded.",
    }

    discovery_section = {
        "references_count": len(discovery_results),
        "recommendations_count": len(discovery_recs),
        "bookmarked_count": len(discovery_bookmarks),
        "top_references": [
            {
                "title": r.get("title"),
                "category": r.get("category"),
                "url": r.get("url"),
                "is_live_web_verified": bool(r.get("is_live_web_verified")),
                "complexity_level": r.get("complexity_level"),
                "status": "suggestion_only",
            }
            for r in discovery_results[:12]
        ],
        "recommendations": discovery_recs[:8],
    }

    governance_section = {
        "pending_approvals": [p for p in proposals if str(p.get("approval_status")).lower() == "pending"],
        "approved_proposals": [p for p in proposals if str(p.get("approval_status")).lower() == "approved"],
        "rejected_proposals": [p for p in proposals if str(p.get("approval_status")).lower() == "rejected"],
        "changes_requested": [
            p for p in proposals if str(p.get("approval_status")).lower() == "changes_requested"
        ],
        "decision_versions": decision_versions[:15],
        "autonomy_settings": autonomy[0] if autonomy else {"autonomy_level": 1},
        "sync_state": sync_states[0] if sync_states else {"sync_status": "not_synced"},
    }

    completion_section = {
        "completed_milestones": [
            m for m in milestones if str(m.get("status") or "").lower() in {"completed", "approved", "done"}
        ],
        "remaining_milestones": [
            m for m in milestones if str(m.get("status") or "").lower() not in {"completed", "approved", "done"}
        ],
        "outstanding_questions_count": progress.outstanding_decisions,
        "final_project_status": project.get("status") or "open",
    }

    return {
        "report_type": report_type,
        "report_type_label": REPORT_TYPE_LABELS.get(report_type, "Project Report"),
        "generated_at": generated_at,
        "branding": {
            "product": "TwinBridge AI",
            "team": "Trikal",
            "leader": "Palabindela Rakesh",
            "tagline": "Two AI Assistants. One Shared Vision. Better Project Outcomes.",
        },
        "overview": overview,
        "requirements": req_section,
        "communication": comm_section,
        "ai_activity": ai_section,
        "solution_discovery": discovery_section,
        "approval_governance": governance_section,
        "completion": completion_section,
    }
