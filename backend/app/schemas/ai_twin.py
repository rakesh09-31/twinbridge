from typing import Any, Literal, get_args

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ClientAiChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str | None = None
    conversation_id: str | None = None
    message: str = Field(min_length=1, max_length=4000)


class ClientFactCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    memory_type: Literal[
        "original_statement",
        "confirmed_preference",
        "approved_requirement",
        "inferred_information",
        "pending_question",
        "design_preference",
    ]
    content: str = Field(min_length=2, max_length=2000)
    source_type: Literal[
        "text_message",
        "voice_transcript",
        "design_reference",
        "external_enquiry",
        "approval",
    ] = "text_message"
    is_shareable_with_freelancer: bool = False


class RequirementDraftCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=2, max_length=160)
    description: str = Field(min_length=4, max_length=2000)
    category: Literal["functional", "non_functional", "design", "budget", "timeline", "other"] = "functional"
    priority: Literal["low", "medium", "high", "critical"] = "medium"


class DesignSuggestionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=2, max_length=160)
    problem_addressed: str = Field(min_length=2, max_length=1000)
    recommended_solution: str = Field(min_length=4, max_length=2000)
    advantages: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    estimated_complexity: Literal["low", "medium", "high"] = "medium"


class DesignSuggestionDecisionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["approved", "rejected", "superseded"]


class ApprovalCreatePayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    approval_type: Literal["requirement", "design", "deadline", "budget", "scope_change"]
    summary: str = Field(min_length=3, max_length=1000)
    entity_type: str = Field(default="requirement", max_length=60)
    entity_id: str | None = None


class ApprovalRespondPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["approved", "rejected", "changes_requested"]
    decision_note: str = Field(default="", max_length=1000)


class FreelancerQuestionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=2, max_length=1000)


AiTwinIntent = Literal[
    "general_conversation",
    "requirement_understanding",
    "requirement_classification",
    "missing_information_detection",
    "conflict_detection",
    "project_summarization",
    "freelancer_question_answering",
    "design_recommendation",
    "fact_extraction",
    "approval_preparation",
]


_VALID_INTENTS = set(get_args(AiTwinIntent))

KNOWLEDGE_CATEGORIES = {
    "likes_and_dislikes": "Likes & Dislikes",
    "personal_interests": "Personal Interests",
    "hobbies": "Hobbies",
    "design_preferences": "Design Preferences",
    "favourite_colours_and_styles": "Favourite Colours & Styles",
    "communication_preferences": "Communication Preferences",
    "working_habits": "Working Habits",
    "professional_interests": "Professional Interests",
    "technical_preferences": "Technical Preferences",
    "business_goals": "Business Goals",
    "project_requirements": "Project Requirements",
    "budget_preferences": "Budget Preferences",
    "preferred_working_methods": "Preferred Working Methods",
    "general": "General Preference",
}


class ExtractedMemoryDraft(BaseModel):
    """Candidate client preference/knowledge extracted from chat (saved as unconfirmed)."""

    model_config = ConfigDict(extra="ignore")

    category: str = Field(default="general", max_length=80)
    content: str = Field(min_length=2, max_length=500)
    evidence: str = Field(default="", max_length=500)
    confidence: float = Field(default=0.72, ge=0.0, le=1.0)


class UpdatedMemoryDraft(BaseModel):
    """Candidate correction to an existing client memory entry."""

    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=100)
    content: str = Field(min_length=2, max_length=500)


class DiscoveryControlRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["start", "pause", "resume", "stop"]


class DesignFeedbackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    design_title: str = Field(min_length=2, max_length=200)
    design_description: str = Field(default="", max_length=1500)
    style_tags: list[str] = Field(default_factory=list, max_length=12)
    decision: Literal["selected", "rejected", "shortlisted"]
    reason: str = Field(default="", max_length=1000)
    reference_id: str | None = None


class AiTwinStructuredResponse(BaseModel):
    """Validated structured response from Qwen3:4B for the Client AI Twin.

    Note: ``confidence`` is a model-estimated score in [0.0, 1.0], not proof of correctness.
    """

    model_config = ConfigDict(extra="ignore")

    response_text: str = Field(min_length=1, max_length=8000)
    intent: AiTwinIntent = "general_conversation"
    confidence: float = Field(default=0.5, ge=0.0, le=1.0)
    supporting_fact_ids: list[str] = Field(default_factory=list)
    missing_information: list[str] = Field(default_factory=list)
    suggestions: list[str] = Field(default_factory=list)
    requires_client_approval: bool = False
    approval_reason: str | None = Field(default=None, max_length=1000)
    extracted_memories: list[ExtractedMemoryDraft] = Field(default_factory=list)
    confirm_memory_ids: list[str] = Field(default_factory=list)
    confirm_latest_unconfirmed: bool = False
    reject_memory_ids: list[str] = Field(default_factory=list)
    delete_memory_ids: list[str] = Field(default_factory=list)
    updated_memories: list[UpdatedMemoryDraft] = Field(default_factory=list)
    is_discovery_question: bool = False
    discovery_question: str | None = Field(default=None, max_length=1000)
    discovery_question_category: str | None = Field(default=None, max_length=80)
    discovery_control_action: Literal["none", "start", "pause", "resume", "stop"] = "none"

    @field_validator("intent", mode="before")
    @classmethod
    def _coerce_intent(cls, value: Any) -> str:
        if isinstance(value, str) and value in _VALID_INTENTS:
            return value
        return "general_conversation"

    @field_validator("confidence", mode="before")
    @classmethod
    def _coerce_confidence(cls, value: Any) -> float:
        try:
            num = float(value)
        except (TypeError, ValueError):
            return 0.5
        return max(0.0, min(1.0, num))

    @field_validator(
        "supporting_fact_ids",
        "missing_information",
        "suggestions",
        "confirm_memory_ids",
        "reject_memory_ids",
        "delete_memory_ids",
        mode="before",
    )
    @classmethod
    def _coerce_str_list(cls, value: Any) -> list[str]:
        if not isinstance(value, list):
            return []
        return [str(v).strip() for v in value if v is not None and str(v).strip()]

    @field_validator("extracted_memories", mode="before")
    @classmethod
    def _coerce_extracted_memories(cls, value: Any) -> list[dict[str, Any]]:
        if not isinstance(value, list):
            return []
        cleaned: list[dict[str, Any]] = []
        for item in value:
            if isinstance(item, ExtractedMemoryDraft):
                cleaned.append(item.model_dump())
            elif isinstance(item, dict):
                content = str(item.get("content") or "").strip()
                if len(content) >= 2:
                    try:
                        conf = float(item.get("confidence", 0.72))
                    except (TypeError, ValueError):
                        conf = 0.72
                    cleaned.append(
                        {
                            "category": str(item.get("category") or "general").strip()[:80],
                            "content": content[:500],
                            "evidence": str(item.get("evidence") or "").strip()[:500],
                            "confidence": max(0.0, min(1.0, conf)),
                        }
                    )
        return cleaned

    @field_validator("updated_memories", mode="before")
    @classmethod
    def _coerce_updated_memories(cls, value: Any) -> list[dict[str, str]]:
        if not isinstance(value, list):
            return []
        cleaned: list[dict[str, str]] = []
        for item in value:
            if isinstance(item, UpdatedMemoryDraft):
                cleaned.append({"id": item.id, "content": item.content})
            elif isinstance(item, dict):
                mid = str(item.get("id") or "").strip()
                content = str(item.get("content") or "").strip()
                if mid and len(content) >= 2:
                    cleaned.append({"id": mid[:100], "content": content[:500]})
        return cleaned

    @field_validator("discovery_control_action", mode="before")
    @classmethod
    def _coerce_discovery_action(cls, value: Any) -> str:
        if isinstance(value, str) and value.strip().lower() in ("none", "start", "pause", "resume", "stop"):
            return value.strip().lower()
        return "none"

    @field_validator("requires_client_approval", "confirm_latest_unconfirmed", "is_discovery_question", mode="before")
    @classmethod
    def _coerce_bool(cls, value: Any) -> bool:
        if isinstance(value, bool):
            return value
        if isinstance(value, str):
            return value.strip().lower() in ("true", "1", "yes")
        return False


class AiHealthResponse(BaseModel):
    """Public model health status without exposing internal secrets or infrastructure."""

    model_config = ConfigDict(extra="forbid")

    provider: str = "ollama"
    configured_model: str
    ollama_status: Literal["reachable", "unavailable"]
    model_available: bool
    error_message: str | None = None


class OrvynPlanRequest(BaseModel):
    """Request body for ORVYN-powered reasoning & project planning."""

    model_config = ConfigDict(extra="forbid")

    task: str = Field(min_length=3, max_length=2000)


class OrvynDelegateRequest(BaseModel):
    """Request body for ORVYN multi-agent task delegation."""

    model_config = ConfigDict(extra="forbid")

    agent_id: Literal["planner", "coder", "researcher", "exam_prep", "all"] = "all"
    task: str = Field(min_length=3, max_length=2000)
