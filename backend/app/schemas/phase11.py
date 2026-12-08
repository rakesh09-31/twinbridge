"""Pydantic schemas for Phase 11: Reports, Progress Tracking & Notification Engine."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

ReportType = Literal[
    "complete_project",
    "project_progress",
    "requirements",
    "communication_summary",
    "ai_activity",
    "approval_decision",
    "project_completion",
]

REPORT_TYPE_LABELS: dict[str, str] = {
    "complete_project": "Complete Project Report",
    "project_progress": "Project Progress Report",
    "requirements": "Requirements Report",
    "communication_summary": "Communication Summary Report",
    "ai_activity": "AI Activity Report",
    "approval_decision": "Approval & Decision Report",
    "project_completion": "Project Completion Report",
}

NotificationCategory = Literal["project", "communication", "approval", "ai", "report"]


class GenerateReportRequest(BaseModel):
    report_type: ReportType = "complete_project"
    title: str | None = Field(default=None, max_length=200)


class ProjectProgressMetrics(BaseModel):
    project_id: str
    overall_status: str
    total_milestones: int = 0
    completed_milestones: int = 0
    pending_milestones: int = 0
    milestone_completion_pct: float | None = None
    total_requirements: int = 0
    approved_requirements: int = 0
    pending_requirements: int = 0
    rejected_requirements: int = 0
    requirement_approval_pct: float | None = None
    pending_approvals: int = 0
    approved_proposals: int = 0
    rejected_proposals: int = 0
    outstanding_decisions: int = 0
    open_conflicts: int = 0
    sync_health: str = "unknown"
    last_activity_at: str | None = None


class NotificationPreferencesPayload(BaseModel):
    in_app_enabled: bool = True
    email_enabled: bool = True
    whatsapp_enabled: bool = False
    notify_invitations: bool = True
    notify_project_updates: bool = True
    notify_incoming_messages: bool = True
    notify_approvals: bool = True
    notify_ai_updates: bool = True
    notify_reports: bool = True
    notify_milestones: bool = True


class NotificationEventInput(BaseModel):
    event_type: str
    category: NotificationCategory = "project"
    project_id: str | None = None
    recipient_user_id: str
    entity_type: str | None = None
    entity_id: str | None = None
    title: str
    message: str
    action_url: str = ""
    idempotency_key: str
    metadata: dict[str, Any] = Field(default_factory=dict)
