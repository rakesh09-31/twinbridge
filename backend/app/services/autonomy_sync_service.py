from dataclasses import dataclass
from typing import Any

# Actions that AI agents are NEVER allowed to execute autonomously at ANY autonomy level.
PERMANENTLY_FORBIDDEN_AI_ACTIONS = frozenset(
    {
        "approve_budget",
        "change_deadline",
        "change_scope",
        "accept_contract",
        "reject_contract",
        "legal_commitment",
        "send_external_message",
        "publish_deliverable",
        "mark_work_completed",
        "approve_own_proposal",
        "approve_requirement",
    }
)

REVERSIBLE_LEVEL2_ACTIONS = frozenset(
    {
        "sync_context",
        "stage_summary",
        "flag_conflict",
        "refresh_analysis",
    }
)


@dataclass
class AutonomyDecision:
    allowed: bool
    execution_status: str
    reason: str


def evaluate_autonomy_action(
    *,
    autonomy_level: int,
    action_category: str,
    allowed_automated_actions: list[str] | None = None,
) -> AutonomyDecision:
    """Enforce controlled AI autonomy levels (0-3) and permanent safety boundaries."""
    action = action_category.strip().lower()
    if action in PERMANENTLY_FORBIDDEN_AI_ACTIONS:
        return AutonomyDecision(
            allowed=False,
            execution_status="blocked",
            reason=f"Action '{action}' is permanently restricted and requires explicit human approval.",
        )

    if autonomy_level == 3:
        if action == "respond_on_request":
            return AutonomyDecision(allowed=True, execution_status="executed", reason="Allowed on explicit request (Level 3).")
        return AutonomyDecision(
            allowed=False,
            execution_status="blocked",
            reason="Level 3 (Restricted): AI cannot initiate actions.",
        )

    if autonomy_level == 0:
        if action in ("analyze", "recommend"):
            return AutonomyDecision(allowed=True, execution_status="executed", reason="Advisory action allowed (Level 0).")
        return AutonomyDecision(
            allowed=False,
            execution_status="blocked",
            reason="Level 0 (Advisory): AI can analyze and recommend only; no changes applied.",
        )

    if autonomy_level == 1:
        if action in ("analyze", "recommend", "draft_proposal", "draft_message", "respond_on_request"):
            return AutonomyDecision(allowed=True, execution_status="executed", reason="Draft/advisory action allowed (Level 1).")
        return AutonomyDecision(
            allowed=False,
            execution_status="pending_approval",
            reason="Level 1 (Draft): Human review is mandatory before applying or synchronizing changes.",
        )

    if autonomy_level == 2:
        configured = {str(a).strip().lower() for a in (allowed_automated_actions or [])}
        if action in ("analyze", "recommend", "draft_proposal", "draft_message", "respond_on_request"):
            return AutonomyDecision(allowed=True, execution_status="executed", reason="Allowed under Level 2.")
        if action in REVERSIBLE_LEVEL2_ACTIONS and action in configured:
            return AutonomyDecision(
                allowed=True,
                execution_status="executed",
                reason="Explicitly authorized reversible automation (Level 2).",
            )
        return AutonomyDecision(
            allowed=False,
            execution_status="pending_approval",
            reason="Action is not in the human-configured reversible automation list.",
        )

    return AutonomyDecision(allowed=False, execution_status="blocked", reason="Invalid autonomy level.")


def build_sync_snapshot(
    *,
    requirements: list[dict[str, Any]],
    decisions: list[dict[str, Any]],
    proposals: list[dict[str, Any]],
    suggestions: list[dict[str, Any]],
    conflicts: list[dict[str, Any]],
    technical_plans: list[dict[str, Any]],
    unresolved_memories: list[dict[str, Any]],
    outdated_history: list[dict[str, Any]],
) -> dict[str, Any]:
    """Build the 9-category synchronized project state shared across agents and humans."""
    confirmed_requirements = [
        {"id": r.get("id"), "title": r.get("title"), "description": r.get("description"), "priority": r.get("priority")}
        for r in requirements
        if r.get("status") == "approved"
    ]
    approved_decisions = [
        {
            "id": d.get("id"),
            "entity_type": d.get("entity_type"),
            "version_number": d.get("version_number"),
            "final_approved_value": d.get("final_approved_value"),
            "approved_by": d.get("approved_by"),
            "created_at": d.get("created_at"),
        }
        for d in decisions
    ]
    pending_proposals = [
        {"id": p.get("id"), "title": p.get("title"), "category": p.get("category"), "approval_status": p.get("approval_status")}
        for p in proposals
        if p.get("approval_status") in ("pending", "changes_requested")
    ]
    rejected_proposals = [
        {"id": p.get("id"), "title": p.get("title"), "category": p.get("category"), "review_comments": p.get("review_comments")}
        for p in proposals
        if p.get("approval_status") == "rejected"
    ]
    technical_recommendations = [
        {"id": s.get("id"), "title": s.get("title"), "status": s.get("status")}
        for s in suggestions
    ] + [
        {"id": tp.get("id"), "title": tp.get("title"), "status": tp.get("status")}
        for tp in technical_plans
    ]
    project_milestones = [
        {"id": p.get("id"), "title": p.get("title"), "proposed_value": p.get("proposed_value")}
        for p in proposals
        if p.get("category") == "milestone_change" and p.get("approval_status") == "approved"
    ]
    approved_scope_changes = [
        {"id": p.get("id"), "title": p.get("title"), "proposed_value": p.get("proposed_value")}
        for p in proposals
        if p.get("category") == "scope_change" and p.get("approval_status") == "approved"
    ]
    unresolved_questions = [
        {"id": m.get("id"), "title": m.get("title") or m.get("content")}
        for m in unresolved_memories
    ] + [
        {"id": c.get("id"), "title": c.get("description"), "severity": c.get("severity")}
        for c in conflicts
        if c.get("resolution_status") not in ("resolved", "rejected")
    ]
    outdated_information = [
        {"id": h.get("id"), "category": h.get("fact_category"), "previous_value": h.get("previous_value")}
        for h in outdated_history
    ]

    return {
        "confirmed_requirements": confirmed_requirements,
        "approved_decisions": approved_decisions,
        "pending_proposals": pending_proposals,
        "rejected_proposals": rejected_proposals,
        "technical_recommendations": technical_recommendations,
        "project_milestones": project_milestones,
        "approved_scope_changes": approved_scope_changes,
        "unresolved_questions": unresolved_questions,
        "outdated_information": outdated_information,
    }
