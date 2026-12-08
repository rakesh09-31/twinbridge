from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


FreelancerAiIntent = Literal[
    "project_understanding",
    "requirement_analysis",
    "missing_info_detection",
    "technical_explanation",
    "implementation_approach",
    "technology_recommendation",
    "task_breakdown",
    "client_question_preparation",
    "project_update_drafting",
    "conversation_summarization",
    "milestone_tracking",
    "conflict_detection",
    "technical_proposal",
]


class FreelancerSuggestedTask(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=1500)
    priority: Literal["low", "medium", "high", "critical"] = "medium"
    estimated_complexity: Literal["low", "medium", "high"] = "medium"
    dependencies: list[str] = Field(default_factory=list)
    required_skills: list[str] = Field(default_factory=list)
    expected_outcome: str = Field(default="", max_length=500)


class ExtractedFreelancerMemoryDraft(BaseModel):
    model_config = ConfigDict(extra="ignore")

    category: str = Field(default="personal_preference", max_length=80)
    title: str = Field(default="Preference", max_length=180)
    content: str = Field(min_length=2, max_length=600)
    evidence: str = Field(default="", max_length=500)
    confidence: float = Field(default=0.72, ge=0.0, le=1.0)


class FreelancerAiStructuredResponse(BaseModel):
    """Validated structured response from Qwen3:4B for the Freelancer AI Assistant."""

    model_config = ConfigDict(extra="ignore")

    response_text: str = Field(min_length=1, max_length=8000)
    intent: FreelancerAiIntent = "project_understanding"
    confidence: float = Field(default=0.5, ge=0.0, le=1.0)
    project_summary: str = Field(default="", max_length=2000)
    supporting_fact_ids: list[str] = Field(default_factory=list)
    confirmed_requirements: list[str] = Field(default_factory=list)
    recommendations: list[str] = Field(default_factory=list)
    technical_risks: list[str] = Field(default_factory=list)
    missing_information: list[str] = Field(default_factory=list)
    clarification_questions: list[str] = Field(default_factory=list)
    suggested_tasks: list[FreelancerSuggestedTask] = Field(default_factory=list)
    requires_human_action: bool = False
    action_reason: str | None = Field(default=None, max_length=1000)
    extracted_memories: list[ExtractedFreelancerMemoryDraft] = Field(default_factory=list)
    is_discovery_question: bool = False
    discovery_question: str | None = Field(default=None, max_length=1000)
    discovery_question_category: str | None = Field(default=None, max_length=80)


class FreelancerProjectAnalysisResult(BaseModel):
    """14-part structured AI project analysis clearly separating confirmed vs AI-recommended items."""

    model_config = ConfigDict(extra="forbid")

    project_summary: str = Field(min_length=1, max_length=3000)
    main_objectives: list[str] = Field(default_factory=list)
    client_confirmed_requirements: list[str] = Field(default_factory=list)
    functional_requirements: list[str] = Field(default_factory=list)
    technical_requirements: list[str] = Field(default_factory=list)
    suggested_implementation_approach: str = Field(default="", max_length=3000)
    recommended_technologies: list[str] = Field(default_factory=list)
    required_skills: list[str] = Field(default_factory=list)
    development_complexity: Literal["low", "medium", "high", "very_high"] = "medium"
    potential_technical_risks: list[str] = Field(default_factory=list)
    missing_information: list[str] = Field(default_factory=list)
    questions_to_ask_client: list[str] = Field(default_factory=list)
    suggested_milestones: list[str] = Field(default_factory=list)
    testing_recommendations: list[str] = Field(default_factory=list)
    confidence: float = Field(default=0.6, ge=0.0, le=1.0)


class FreelancerPlanPhase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    phase_number: int = Field(ge=1, le=20)
    phase_name: str = Field(min_length=1, max_length=200)
    tasks: list[FreelancerSuggestedTask] = Field(default_factory=list)


class FreelancerTechnicalPlanResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_understanding: str = Field(min_length=1, max_length=3000)
    phases: list[FreelancerPlanPhase] = Field(default_factory=list)
    estimate_disclaimer: str = Field(
        default="All complexity and phase estimates are AI-generated suggestions, not client-agreed deadlines.",
        max_length=500,
    )


class FreelancerQuestionTopicGroup(BaseModel):
    model_config = ConfigDict(extra="forbid")

    topic: str = Field(min_length=1, max_length=160)
    why_needed: str = Field(default="", max_length=600)
    questions: list[str] = Field(default_factory=list)


class FreelancerClientQuestionsResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    topic_groups: list[FreelancerQuestionTopicGroup] = Field(default_factory=list)
    draft_message: str = Field(min_length=1, max_length=4000)
    is_ai_generated_draft: bool = True


class FreelancerChatSummaryResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    summary: str = Field(min_length=1, max_length=4000)
    client_instructions: list[str] = Field(default_factory=list)
    unresolved_questions: list[str] = Field(default_factory=list)
    action_items: list[str] = Field(default_factory=list)
    is_ai_generated_draft: bool = True


class FreelancerDraftUpdateResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    summary: str = Field(min_length=1, max_length=1000)
    draft_message: str = Field(min_length=1, max_length=4000)
    is_ai_generated_draft: bool = True


# ---- Request Schemas ----


class FreelancerAiChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str | None = None
    conversation_id: str | None = None
    message: str = Field(min_length=1, max_length=4000)


class FreelancerAnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    focus: str = Field(default="", max_length=500)


class FreelancerTechnicalPlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    instructions: str = Field(default="", max_length=1000)


class FreelancerTechnicalPlanSaveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=2, max_length=200)
    project_understanding: str = Field(min_length=1, max_length=4000)
    phases: list[dict[str, Any]] = Field(default_factory=list)
    is_freelancer_approved: bool = False
    status: Literal["draft", "approved", "outdated"] = "draft"


class FreelancerQuestionsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    focus_area: str = Field(default="", max_length=500)


class FreelancerSummarizeChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    conversation_id: str | None = None


class FreelancerDraftUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    progress_notes: str = Field(default="", max_length=2000)
    tone: Literal["professional", "concise", "detailed"] = "professional"


class FreelancerMemoryCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    memory_category: Literal[
        "personal_preference",
        "project_context",
        "ai_recommendation",
        "approved_plan",
        "project_summary",
        "unresolved_question",
        "outdated",
    ]
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=1, max_length=4000)
    structured_data: dict[str, Any] = Field(default_factory=dict)
    is_freelancer_approved: bool = False
    privacy_status: Literal["private", "project_shareable"] = "private"


class FreelancerMemoryUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=200)
    content: str | None = Field(default=None, min_length=1, max_length=4000)
    is_freelancer_approved: bool | None = None
    is_outdated: bool | None = None
    privacy_status: Literal["private", "project_shareable"] | None = None
    knowledge_category: str | None = Field(default=None, max_length=80)


class FreelancerOrvynPlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task: str = Field(min_length=3, max_length=2000)


class FreelancerOrvynDelegateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str | None = None
    agent_id: Literal["planner", "coder", "researcher", "exam_prep", "all"] = "all"
    task: str = Field(min_length=3, max_length=2000)
