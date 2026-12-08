from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


DualAgentSender = Literal["client_ai_twin", "freelancer_ai_assistant", "system"]
DualAgentReceiver = Literal[
    "client_ai_twin",
    "freelancer_ai_assistant",
    "human_client",
    "human_freelancer",
    "both",
]
DualAgentMessageType = Literal[
    "project_context",
    "requirement_clarification",
    "technical_question",
    "technical_proposal",
    "requirement_response",
    "feasibility_analysis",
    "risk_alert",
    "missing_information",
    "conflict_detection",
    "progress_summary",
    "clarification_request",
    "agent_summary",
]
ApprovalStatus = Literal[
    "draft",
    "pending_review",
    "approved",
    "rejected",
    "needs_clarification",
    "superseded",
]
ConflictCategory = Literal[
    "technical_infeasibility",
    "deadline_mismatch",
    "tech_constraint_mismatch",
    "requirement_contradiction",
    "missing_assets_or_info",
    "scope_conflict",
]
ConflictSeverity = Literal["low", "medium", "high", "critical"]
ConflictResolutionStatus = Literal[
    "open",
    "awaiting_client",
    "awaiting_freelancer",
    "resolved",
    "rejected",
    "escalated",
]


class StructuredAgentMessage(BaseModel):
    """Canonical structured message exchanged in the Dual-Agent Communication Engine."""

    model_config = ConfigDict(extra="forbid")

    message_id: str
    project_id: str
    conversation_id: str
    sender_agent: DualAgentSender
    receiver_agent: DualAgentReceiver
    message_type: DualAgentMessageType
    message_content: str = Field(min_length=1, max_length=6000)
    intent: str = Field(min_length=1, max_length=120)
    confidence: float = Field(ge=0.0, le=1.0)
    supporting_fact_ids: list[str] = Field(default_factory=list)
    related_requirement_ids: list[str] = Field(default_factory=list)
    related_decision_ids: list[str] = Field(default_factory=list)
    missing_information: list[str] = Field(default_factory=list)
    clarification_questions: list[str] = Field(default_factory=list)
    technical_recommendations: list[str] = Field(default_factory=list)
    detected_conflicts: list[str] = Field(default_factory=list)
    approval_required: bool = False
    approval_status: ApprovalStatus = "draft"
    created_at: str


class AgentTurnOutput(BaseModel):
    """Schema enforced on Qwen3:4B output for a single Client AI Twin or Freelancer AI turn."""

    model_config = ConfigDict(extra="forbid")

    message_type: DualAgentMessageType = "requirement_response"
    message_content: str = Field(min_length=1, max_length=5000)
    intent: str = Field(default="coordination", min_length=1, max_length=120)
    confidence: float = Field(default=0.7, ge=0.0, le=1.0)
    supporting_fact_ids: list[str] = Field(default_factory=list)
    related_requirement_ids: list[str] = Field(default_factory=list)
    related_decision_ids: list[str] = Field(default_factory=list)
    missing_information: list[str] = Field(default_factory=list)
    clarification_questions: list[str] = Field(default_factory=list)
    technical_recommendations: list[str] = Field(default_factory=list)
    detected_conflicts: list[str] = Field(default_factory=list)
    approval_required: bool = False
    proposal_title: str | None = Field(default=None, max_length=200)
    proposal_type: Literal[
        "technical_proposal",
        "clarification_request",
        "requirement_update",
        "timeline_adjustment",
        "architecture_recommendation",
        "conflict_resolution",
    ] | None = None
    required_reviewer_role: Literal["client", "freelancer", "both"] = "client"


class DetectedConflictItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    conflict_category: ConflictCategory
    description: str = Field(min_length=3, max_length=2000)
    related_entity_label: str = Field(default="", max_length=200)
    client_ai_position: str = Field(default="", max_length=1500)
    freelancer_ai_position: str = Field(default="", max_length=1500)
    severity: ConflictSeverity = "medium"
    suggested_resolution: str = Field(default="", max_length=1500)


class ConflictDetectionOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    conflicts: list[DetectedConflictItem] = Field(default_factory=list)
    summary: str = Field(default="", max_length=2000)


class DualAgentSummaryOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    summary: str = Field(min_length=1, max_length=4000)
    key_agreements: list[str] = Field(default_factory=list)
    open_clarifications: list[str] = Field(default_factory=list)
    detected_conflicts: list[str] = Field(default_factory=list)
    next_human_actions: list[str] = Field(default_factory=list)


# ---- Request Payloads ----


class DualAgentStartRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    initial_topic: str = Field(default="", max_length=1500)


class DualAgentSendMessageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message_type: DualAgentMessageType = "technical_question"
    message_content: str = Field(min_length=2, max_length=3000)
    # Note: sender_agent is NEVER trusted from client input; backend derives it from authenticated user role.


class DualAgentRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    topic: str = Field(min_length=2, max_length=2000)
    max_exchanges: int = Field(default=4, ge=1, le=4)


class ConflictDetectRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    focus: str = Field(default="", max_length=800)


class ConflictResolveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    resolution_status: Literal["resolved", "rejected", "escalated", "awaiting_client", "awaiting_freelancer"]
    human_decision: str = Field(min_length=2, max_length=2000)


class ProposalReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["approved", "rejected", "needs_clarification"]
    review_note: str = Field(default="", max_length=1500)
    # Optional metadata for downstream context updates only when human approves
    metadata: dict[str, Any] = Field(default_factory=dict)
