"""Pydantic schemas for Phase 10: Intelligent Solution Discovery Engine."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

DiscoveryCategory = Literal[
    "similar_websites",
    "ui_ux_design",
    "dev_tools_platforms",
    "frontend_backend_tech",
    "ai_models_tools",
    "apis_integrations",
    "open_source",
    "implementation_architecture",
    "competitors_market",
]

ALL_DISCOVERY_CATEGORIES: list[DiscoveryCategory] = [
    "similar_websites",
    "ui_ux_design",
    "dev_tools_platforms",
    "frontend_backend_tech",
    "ai_models_tools",
    "apis_integrations",
    "open_source",
    "implementation_architecture",
    "competitors_market",
]

CATEGORY_LABELS: dict[str, str] = {
    "similar_websites": "Similar Websites & Apps",
    "ui_ux_design": "UI/UX & Design References",
    "dev_tools_platforms": "Dev Tools & Platforms",
    "frontend_backend_tech": "Frontend & Backend Tech",
    "ai_models_tools": "AI Models & AI Tools",
    "apis_integrations": "APIs & Integrations",
    "open_source": "Open-Source Projects & Libraries",
    "implementation_architecture": "Implementation & Architecture",
    "competitors_market": "Competitor & Market References",
}

ComplexityLevel = Literal["low", "medium", "high"]
ShareTargetChannel = Literal["project_chat", "dual_agent", "proposal"]


class DiscoveryHealthResponse(BaseModel):
    status: str
    search_provider: str
    is_live_web_configured: bool
    ollama_available: bool
    ollama_model: str
    message: str


class DiscoverySearchRequest(BaseModel):
    problem_statement: str = Field(..., min_length=3, max_length=2000)
    categories: list[DiscoveryCategory] = Field(
        default_factory=lambda: [
            "similar_websites",
            "frontend_backend_tech",
            "apis_integrations",
            "open_source",
        ]
    )
    max_results_per_category: int = Field(default=3, ge=1, le=8)
    include_ai_only_fallback: bool = True


class DiscoveryResultItem(BaseModel):
    id: str
    session_id: str
    project_id: str
    category: DiscoveryCategory
    title: str
    url: str = ""
    domain: str = ""
    snippet: str = ""
    source_provider: str = "ai_only"
    is_live_web_verified: bool = False
    relevance_score: float = 0.5
    why_relevant: str = ""
    pros: list[str] = Field(default_factory=list)
    cons: list[str] = Field(default_factory=list)
    complexity_level: ComplexityLevel = "medium"
    estimated_effort: str = ""
    dependencies: list[str] = Field(default_factory=list)
    ai_analysis: dict[str, Any] = Field(default_factory=dict)
    metadata: dict[str, Any] = Field(default_factory=dict)
    is_bookmarked: bool = False
    created_at: str = ""


class DiscoveryRecommendationItem(BaseModel):
    id: str
    session_id: str
    project_id: str
    category: str
    title: str
    summary: str
    recommended_stack: list[str] = Field(default_factory=list)
    tradeoffs: str = ""
    is_live_web_verified: bool = False
    confidence: float = 0.7
    created_at: str = ""


class DiscoverySessionSummary(BaseModel):
    id: str
    project_id: str
    initiated_by: str
    initiated_by_role: str
    problem_statement: str
    selected_categories: list[str] = Field(default_factory=list)
    generated_queries: list[dict[str, str]] = Field(default_factory=list)
    search_provider: str = "ai_only"
    is_live_web_verified: bool = False
    provider_status: str = "unconfigured"
    summary: str = ""
    status: str = "completed"
    created_at: str = ""


class DiscoverySearchResponse(BaseModel):
    session: DiscoverySessionSummary
    results: list[DiscoveryResultItem] = Field(default_factory=list)
    recommendations: list[DiscoveryRecommendationItem] = Field(default_factory=list)
    notice: str = ""


class BookmarkRequest(BaseModel):
    note: str = Field(default="", max_length=1000)


class ShareReferenceRequest(BaseModel):
    target_channel: ShareTargetChannel = "dual_agent"
    note: str = Field(default="", max_length=1000)


class AnalyzeReferenceRequest(BaseModel):
    focus_question: str = Field(default="", max_length=1000)


class CreateProposalFromResultRequest(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    rationale: str = Field(default="", max_length=1500)
    expected_impact: str = Field(default="", max_length=1000)


# --- Structured Qwen3:4B LLM output models ---


class CategoryQueryItem(BaseModel):
    category: DiscoveryCategory
    query: str = Field(..., min_length=2, max_length=250)


class GeneratedQueriesPlan(BaseModel):
    problem_summary: str = ""
    queries: list[CategoryQueryItem] = Field(default_factory=list)


class AnalyzedResultItem(BaseModel):
    title: str
    category: DiscoveryCategory
    url: str = ""
    snippet: str = ""
    why_relevant: str = ""
    pros: list[str] = Field(default_factory=list)
    cons: list[str] = Field(default_factory=list)
    complexity_level: ComplexityLevel = "medium"
    estimated_effort: str = ""
    dependencies: list[str] = Field(default_factory=list)
    relevance_score: float = Field(default=0.7, ge=0.0, le=1.0)


class SynthesizedRecommendation(BaseModel):
    category: str
    title: str
    summary: str
    recommended_stack: list[str] = Field(default_factory=list)
    tradeoffs: str = ""
    confidence: float = Field(default=0.7, ge=0.0, le=1.0)


class DiscoverySynthesisOutput(BaseModel):
    summary: str = ""
    recommendations: list[SynthesizedRecommendation] = Field(default_factory=list)
    analyzed_items: list[AnalyzedResultItem] = Field(default_factory=list)


class ReferenceDeepAnalysisOutput(BaseModel):
    summary: str
    fit_score: float = Field(default=0.75, ge=0.0, le=1.0)
    strengths: list[str] = Field(default_factory=list)
    risks_and_limitations: list[str] = Field(default_factory=list)
    integration_steps: list[str] = Field(default_factory=list)
    complexity_level: ComplexityLevel = "medium"
    estimated_effort: str = ""
    dependencies: list[str] = Field(default_factory=list)
