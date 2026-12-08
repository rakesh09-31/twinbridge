from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


AutonomyLevel = Literal[0, 1, 2, 3]

ProposalCategory = Literal[
    "project_requirement",
    "scope_change",
    "budget_change",
    "deadline_change",
    "design_proposal",
    "technical_proposal",
    "milestone_change",
    "project_deliverable",
    "ai_recommendation",
]

ProposalStatus = Literal[
    "draft",
    "pending",
    "approved",
    "rejected",
    "changes_requested",
    "cancelled",
]

RequiredApprover = Literal["client", "freelancer", "both"]


class ProposalCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=2, max_length=200)
    description: str = Field(min_length=2, max_length=4000)
    category: ProposalCategory
    supporting_info: dict[str, Any] = Field(default_factory=dict)
    previous_value: dict[str, Any] | str | None = None
    proposed_value: dict[str, Any] | str | None = None
    required_approver: RequiredApprover = "client"
    idempotency_key: str | None = Field(default=None, max_length=120)
    is_draft: bool = False


class ProposalReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["approved", "rejected", "changes_requested"]
    review_comments: str = Field(default="", max_length=2000)
    expected_version: int | None = Field(default=None, ge=1)


class AutonomyUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    autonomy_level: AutonomyLevel
    allowed_automated_actions: list[str] = Field(default_factory=list)


class SyncTriggerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    idempotency_key: str | None = Field(default=None, max_length=120)
    force: bool = False
