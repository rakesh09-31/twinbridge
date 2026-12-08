from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.auth import USERNAME_PATTERN


class RequirementCreateRequest(BaseModel):
    requirement_title: str = Field(min_length=2, max_length=200)
    requirement_description: str = Field(min_length=1, max_length=5000)
    priority: Literal["low", "medium", "high", "critical"] = "medium"


class ProjectCreateRequest(BaseModel):
    project_title: str = Field(min_length=3, max_length=200)
    description: str = Field(min_length=10, max_length=5000)
    category: str = Field(default="general", min_length=2, max_length=80)
    budget_min: float | None = Field(default=None, ge=0)
    budget_max: float | None = Field(default=None, ge=0)
    currency: str = Field(default="USD", min_length=3, max_length=3)
    deadline: str | None = None
    visibility: Literal["private", "invited", "public"] = "private"
    initial_requirements: list[RequirementCreateRequest] = Field(default_factory=list, max_length=20)

    @field_validator("currency", mode="before")
    @classmethod
    def normalize_currency(cls, value: str) -> str:
        if not isinstance(value, str) or len(value.strip()) != 3:
            raise ValueError("Currency must be a 3-letter ISO code (e.g., USD, INR, EUR).")
        return value.strip().upper()

    @field_validator("deadline", mode="before")
    @classmethod
    def clean_deadline(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @model_validator(mode="after")
    def validate_budget_range(self) -> "ProjectCreateRequest":
        if self.budget_min is not None and self.budget_max is not None and self.budget_max < self.budget_min:
            raise ValueError("Maximum budget must be greater than or equal to minimum budget.")
        return self


class ProjectUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_title: str | None = Field(default=None, min_length=3, max_length=200)
    description: str | None = Field(default=None, min_length=10, max_length=5000)
    category: str | None = Field(default=None, min_length=2, max_length=80)
    budget_min: float | None = Field(default=None, ge=0)
    budget_max: float | None = Field(default=None, ge=0)
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    deadline: str | None = None
    visibility: Literal["private", "invited", "public"] | None = None
    status: Literal["draft", "clarifying", "in_review", "active", "completed", "archived"] | None = None

    @field_validator("currency", mode="before")
    @classmethod
    def normalize_currency(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().upper()
        if len(cleaned) != 3:
            raise ValueError("Currency must be a 3-letter ISO code.")
        return cleaned

    @model_validator(mode="after")
    def validate_budget_range(self) -> "ProjectUpdateRequest":
        if self.budget_min is not None and self.budget_max is not None and self.budget_max < self.budget_min:
            raise ValueError("Maximum budget must be greater than or equal to minimum budget.")
        return self


class ClientProfileUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    company_name: str = Field(default="", max_length=160)
    company_description: str = Field(default="", max_length=2000)
    website: str | None = Field(default=None, max_length=300)
    industry: str = Field(default="", max_length=120)

    @field_validator("website", mode="before")
    @classmethod
    def clean_website(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not (cleaned.startswith("http://") or cleaned.startswith("https://")):
            raise ValueError("Website URL must start with http:// or https://.")
        return cleaned


class ProjectMemberCreateRequest(BaseModel):
    user_id: str
    member_role: Literal["client", "freelancer", "reviewer"] = "freelancer"


class ProjectInvitationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    freelancer_username: str = Field(min_length=3, max_length=30)
    member_role: Literal["freelancer", "reviewer"] = "freelancer"

    @field_validator("freelancer_username", mode="before")
    @classmethod
    def validate_username(cls, value: str) -> str:
        if not isinstance(value, str):
            raise ValueError("Freelancer username is required.")
        normalized = value.strip().lstrip("@").lower()
        if not USERNAME_PATTERN.match(normalized):
            raise ValueError("Enter a valid lowercase TwinBridge username (3–30 characters).")
        return normalized


class ProjectInvitationRespondRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    invitation_status: Literal["accepted", "declined"]


class FreelancerSkillCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    skill_name: str = Field(min_length=1, max_length=80)
    skill_level: Literal["beginner", "intermediate", "advanced", "expert"] = "intermediate"

    @field_validator("skill_name", mode="before")
    @classmethod
    def clean_skill_name(cls, value: str) -> str:
        if not isinstance(value, str) or not value.strip():
            raise ValueError("Skill name is required.")
        return value.strip()


class FreelancerSkillUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    skill_level: Literal["beginner", "intermediate", "advanced", "expert"]


class PortfolioItemCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=2, max_length=160)
    description: str = Field(default="", max_length=2000)
    category: str = Field(default="general", min_length=1, max_length=80)
    project_url: str | None = Field(default=None, max_length=400)
    skills_used: list[str] = Field(default_factory=list, max_length=20)
    media_path: str | None = Field(default=None, max_length=400)
    media_mime_type: str | None = Field(default=None, max_length=120)

    @field_validator("title", mode="before")
    @classmethod
    def clean_title(cls, value: str) -> str:
        if not isinstance(value, str) or len(value.strip()) < 2:
            raise ValueError("Portfolio title must be at least 2 characters.")
        return value.strip()

    @field_validator("project_url", mode="before")
    @classmethod
    def clean_project_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not (cleaned.startswith("http://") or cleaned.startswith("https://")):
            raise ValueError("Project URL must start with http:// or https://.")
        return cleaned


class PortfolioItemUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    category: str | None = Field(default=None, min_length=1, max_length=80)
    project_url: str | None = Field(default=None, max_length=400)
    skills_used: list[str] | None = Field(default=None, max_length=20)
    media_path: str | None = Field(default=None, max_length=400)
    media_mime_type: str | None = Field(default=None, max_length=120)

    @field_validator("project_url", mode="before")
    @classmethod
    def clean_project_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not (cleaned.startswith("http://") or cleaned.startswith("https://")):
            raise ValueError("Project URL must start with http:// or https://.")
        return cleaned


class SignedUrlRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bucket: Literal["profile-avatars", "project-attachments", "portfolio-media"]
    path: str = Field(min_length=3, max_length=500)
    expires_in: int = Field(default=3600, ge=60, le=86400)


class StorageDeleteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bucket: Literal["profile-avatars", "project-attachments", "portfolio-media"]
    path: str = Field(min_length=3, max_length=500)


class ConversationCreateRequest(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    conversation_type: Literal[
        "human_to_human",
        "client_to_client_ai",
        "client_to_freelancer_ai",
        "freelancer_to_client_ai",
        "freelancer_to_freelancer_ai",
        "ai_to_ai",
        "external_enquiry",
    ]
    visibility_scope: Literal["shared_project", "client_private", "freelancer_private"] = "shared_project"


class MessageCreateRequest(BaseModel):
    content: str = Field(min_length=1, max_length=10000)
    message_type: Literal["text", "file", "voice", "ai_response", "system"] = "text"
    attachment_url: str | None = None


class AttachmentMetadataRequest(BaseModel):
    message_id: str
    file_name: str = Field(min_length=1, max_length=255)
    file_url: str = Field(min_length=1)
    file_type: str = Field(min_length=1, max_length=120)
    file_size: int = Field(ge=0)


class VoiceMessageMetadataRequest(BaseModel):
    conversation_id: str | None = None
    audio_url: str = Field(min_length=1)
    transcription: str | None = None


class ClientAiTwinUpsertRequest(BaseModel):
    ai_name: str = Field(default="Client AI Twin", min_length=2, max_length=100)
    ai_preferences: dict[str, Any] = Field(default_factory=dict)
    communication_style: str = Field(default="professional", max_length=80)
    approved_context: dict[str, Any] = Field(default_factory=dict)


class FreelancerAiAssistantUpsertRequest(BaseModel):
    assistant_name: str = Field(default="Freelancer AI Assistant", min_length=2, max_length=100)
    skills_context: dict[str, Any] = Field(default_factory=dict)
    working_preferences: dict[str, Any] = Field(default_factory=dict)
    technical_capabilities: dict[str, Any] = Field(default_factory=dict)


class SuggestionCreateRequest(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    suggestion_type: str = Field(default="technical", max_length=80)
    suggestion_content: str = Field(min_length=1, max_length=5000)
    recommended_solution: str = Field(min_length=1, max_length=5000)


class ApprovalCreateRequest(BaseModel):
    approval_type: Literal[
        "new_feature",
        "scope_change",
        "budget_change",
        "deadline_change",
        "legal_commitment",
        "requirement_approval",
        "design_approval",
        "final_project_approval",
    ]
    approval_notes: str | None = Field(default=None, max_length=2000)


class ApprovalDecisionRequest(BaseModel):
    approval_status: Literal["approved", "rejected", "modification_requested"]
    approval_notes: str | None = Field(default=None, max_length=2000)
