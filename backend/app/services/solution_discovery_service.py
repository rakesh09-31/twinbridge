"""Qwen3:4B-powered Intelligent Solution Discovery Engine service (Phase 10)."""

from __future__ import annotations

import json
from typing import Any

from app.core.config import Settings
from app.schemas.solution_discovery import (
    CATEGORY_LABELS,
    AnalyzedResultItem,
    CategoryQueryItem,
    DiscoveryCategory,
    DiscoverySynthesisOutput,
    GeneratedQueriesPlan,
    ReferenceDeepAnalysisOutput,
    SynthesizedRecommendation,
)
from app.services.ai_provider import get_active_model_name, get_ai_provider
from app.services.ollama import sanitize_untrusted_text
from app.services.web_search_service import RawSearchResult, WebSearchAdapter


def _build_safe_project_brief(project: dict[str, Any]) -> str:
    """Extract only authorized, non-secret project fields for prompt context."""
    title = sanitize_untrusted_text(str(project.get("title") or "Untitled Project"), max_len=200)
    desc = sanitize_untrusted_text(str(project.get("description") or ""), max_len=800)
    category = sanitize_untrusted_text(str(project.get("category") or "general"), max_len=100)
    skills = project.get("required_skills") or []
    if isinstance(skills, list):
        skills_text = ", ".join(sanitize_untrusted_text(str(s), max_len=50) for s in skills[:12])
    else:
        skills_text = ""
    return (
        f"Project Title: {title}\n"
        f"Project Category: {category}\n"
        f"Required Skills: {skills_text or 'Not specified'}\n"
        f"Project Description: {desc or 'Not provided'}"
    )


class SolutionDiscoveryService:
    """Coordinates query planning, web search execution, and Qwen3:4B synthesis."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.provider = get_ai_provider(settings)
        self.ollama = self.provider  # Backward-compatible attribute alias
        self.search_adapter = WebSearchAdapter(settings)

    async def generate_search_queries(
        self,
        problem_statement: str,
        categories: list[DiscoveryCategory],
        project: dict[str, Any],
    ) -> GeneratedQueriesPlan:
        """Use Qwen3:4B to turn a problem statement into focused search queries per category."""
        safe_problem = sanitize_untrusted_text(problem_statement, max_len=1500)
        safe_project = _build_safe_project_brief(project)
        cat_desc = ", ".join(f"{c} ({CATEGORY_LABELS.get(c, c)})" for c in categories)

        system_prompt = (
            "You are TwinBridge AI's Solution Discovery Planner. "
            "Generate concise, high-signal web search queries for each requested category. "
            "Never include private credentials, tokens, emails, or personal data. "
            "Return valid JSON matching the schema."
        )
        messages = [
            {
                "role": "user",
                "content": (
                    f"{safe_project}\n\n"
                    f"Problem / Discovery Goal:\n{safe_problem}\n\n"
                    f"Requested Categories: {cat_desc}\n"
                    "Produce one focused search query per requested category."
                ),
            },
        ]

        res = await self.ollama.chat(
            system_prompt=system_prompt,
            messages=messages,
            response_format=GeneratedQueriesPlan.model_json_schema(),
            think=False,
        )
        if res.available and res.content:
            try:
                parsed = GeneratedQueriesPlan.model_validate_json(res.content)
                if parsed.queries:
                    return parsed
            except Exception:
                pass

        # Deterministic fallback query plan if Ollama is offline or returned malformed JSON
        fallback_queries = [
            CategoryQueryItem(
                category=cat,
                query=f"{safe_problem[:120]} {CATEGORY_LABELS.get(cat, cat)}".strip()[:240],
            )
            for cat in categories
        ]
        return GeneratedQueriesPlan(
            problem_summary=safe_problem[:300],
            queries=fallback_queries,
        )

    async def discover(
        self,
        problem_statement: str,
        categories: list[DiscoveryCategory],
        project: dict[str, Any],
        max_results_per_category: int = 3,
        include_ai_only_fallback: bool = True,
    ) -> dict[str, Any]:
        """Run full discovery pipeline: plan queries -> live search (or honest fallback) -> Qwen3:4B analysis."""
        plan = await self.generate_search_queries(problem_statement, categories, project)
        query_map = {q.category: q.query for q in plan.queries}
        generated_queries = [
            {"category": cat, "query": query_map.get(cat, f"{problem_statement[:120]} {cat}")}
            for cat in categories
        ]

        raw_by_category: dict[str, list[RawSearchResult]] = {}
        provider_used = "ai_only"
        provider_status = "unconfigured"
        is_live_web_verified = False
        notices: list[str] = []

        if self.search_adapter.is_configured:
            for item in generated_queries:
                cat = item["category"]
                search_resp = await self.search_adapter.search(
                    query=item["query"],
                    max_results=max_results_per_category,
                )
                provider_used = search_resp.provider
                provider_status = search_resp.provider_status
                if search_resp.is_live_web_verified and search_resp.results:
                    is_live_web_verified = True
                    raw_by_category[cat] = search_resp.results
                else:
                    raw_by_category[cat] = []
                    if search_resp.error_message and search_resp.error_message not in notices:
                        notices.append(search_resp.error_message)
        else:
            active_model = get_active_model_name(self.settings)
            notices.append(
                "No live web search provider API key is configured on the backend. "
                f"Showing AI-only recommendations from {active_model} (not verified by live web search)."
            )

        flat_raw: list[dict[str, Any]] = []
        seen_urls: set[str] = set()
        for cat, items in raw_by_category.items():
            for raw in items:
                url_key = raw.url.lower()
                if url_key and url_key in seen_urls:
                    continue
                if url_key:
                    seen_urls.add(url_key)
                flat_raw.append(
                    {
                        "category": cat,
                        "title": raw.title,
                        "url": raw.url,
                        "domain": raw.domain,
                        "snippet": raw.snippet,
                        "provider": raw.provider,
                        "raw_score": raw.raw_score,
                    }
                )

        if not flat_raw and not include_ai_only_fallback:
            return {
                "generated_queries": generated_queries,
                "search_provider": provider_used,
                "provider_status": provider_status,
                "is_live_web_verified": False,
                "summary": "No live search results were returned and AI-only fallback was disabled.",
                "results": [],
                "recommendations": [],
                "notice": " ".join(notices),
            }

        synthesis = await self._synthesize_with_qwen(
            problem_statement=problem_statement,
            categories=categories,
            project=project,
            raw_results=flat_raw,
            is_live_web=bool(flat_raw),
        )

        # Merge raw live metadata with AI analysis
        raw_lookup = {r["url"].lower(): r for r in flat_raw if r.get("url")}
        final_results: list[dict[str, Any]] = []
        for idx, item in enumerate(synthesis.analyzed_items):
            matched_raw = raw_lookup.get((item.url or "").strip().lower())
            is_item_live = bool(matched_raw)
            final_url = matched_raw["url"] if matched_raw else ""
            final_domain = matched_raw["domain"] if matched_raw else ""
            final_provider = matched_raw["provider"] if matched_raw else "ai_only"

            final_results.append(
                {
                    "category": item.category,
                    "title": item.title[:240],
                    "url": final_url,
                    "domain": final_domain,
                    "snippet": (matched_raw["snippet"] if matched_raw else item.snippet)[:800],
                    "source_provider": final_provider,
                    "is_live_web_verified": is_item_live,
                    "relevance_score": round(min(max(item.relevance_score, 0.0), 1.0), 3),
                    "why_relevant": item.why_relevant[:800],
                    "pros": item.pros[:6],
                    "cons": item.cons[:6],
                    "complexity_level": item.complexity_level,
                    "estimated_effort": item.estimated_effort[:120],
                    "dependencies": item.dependencies[:8],
                    "ai_analysis": {
                        "model": get_active_model_name(self.settings),
                        "verified_mode": "live_web" if is_item_live else "ai_only_unverified",
                        "rank": idx + 1,
                    },
                    "metadata": {"query": query_map.get(item.category, "")},
                }
            )

        # Ensure any live results omitted by the LLM are still surfaced
        included_urls = {r["url"].lower() for r in final_results if r["url"]}
        for raw in flat_raw:
            if raw["url"].lower() not in included_urls:
                final_results.append(
                    {
                        "category": raw["category"],
                        "title": raw["title"][:240],
                        "url": raw["url"],
                        "domain": raw["domain"],
                        "snippet": raw["snippet"][:800],
                        "source_provider": raw["provider"],
                        "is_live_web_verified": True,
                        "relevance_score": round(float(raw.get("raw_score") or 0.6), 3),
                        "why_relevant": "Matched live web search query for this category.",
                        "pros": ["Live web-verified reference"],
                        "cons": ["Requires manual review for project fit"],
                        "complexity_level": "medium",
                        "estimated_effort": "TBD",
                        "dependencies": [],
                        "ai_analysis": {"model": get_active_model_name(self.settings), "verified_mode": "live_web"},
                        "metadata": {"query": query_map.get(raw["category"], "")},
                    }
                )

        recommendations = [
            {
                "category": rec.category,
                "title": rec.title[:240],
                "summary": rec.summary[:1200],
                "recommended_stack": rec.recommended_stack[:10],
                "tradeoffs": rec.tradeoffs[:800],
                "is_live_web_verified": is_live_web_verified,
                "confidence": round(min(max(rec.confidence, 0.0), 1.0), 3),
            }
            for rec in synthesis.recommendations[:6]
        ]

        return {
            "generated_queries": generated_queries,
            "search_provider": provider_used if is_live_web_verified else "ai_only",
            "provider_status": provider_status,
            "is_live_web_verified": is_live_web_verified,
            "summary": synthesis.summary or plan.problem_summary,
            "results": final_results,
            "recommendations": recommendations,
            "notice": " ".join(notices).strip(),
        }

    async def _synthesize_with_qwen(
        self,
        problem_statement: str,
        categories: list[DiscoveryCategory],
        project: dict[str, Any],
        raw_results: list[dict[str, Any]],
        is_live_web: bool,
    ) -> DiscoverySynthesisOutput:
        safe_problem = sanitize_untrusted_text(problem_statement, max_len=1500)
        safe_project = _build_safe_project_brief(project)

        if is_live_web:
            context_block = (
                "Live web search results (analyze, score, and summarize ONLY these URLs—do NOT invent URLs):\n"
                + json.dumps(raw_results[:20], ensure_ascii=False)
            )
        else:
            context_block = (
                "Live web search is NOT available. Generate clearly labeled AI-only solution & technology "
                "recommendations for the requested categories. Leave url empty ('') so no fake live URLs are fabricated."
            )

        system_prompt = (
            "You are TwinBridge AI's Solution Discovery Analyst. "
            "Evaluate solutions, technologies, UI/UX patterns, APIs, and architectures for the project. "
            "Be honest about limitations, complexity, effort, and dependencies. "
            "Never fabricate live web verification or invent URLs when live search is unavailable. "
            "Return valid JSON matching the schema."
        )
        messages = [
            {
                "role": "user",
                "content": (
                    f"{safe_project}\n\n"
                    f"Problem Statement:\n{safe_problem}\n\n"
                    f"Categories: {', '.join(categories)}\n\n"
                    f"{context_block}"
                ),
            },
        ]

        res = await self.ollama.chat(
            system_prompt=system_prompt,
            messages=messages,
            response_format=DiscoverySynthesisOutput.model_json_schema(),
            think=False,
        )
        if res.available and res.content:
            try:
                return DiscoverySynthesisOutput.model_validate_json(res.content)
            except Exception:
                pass

        # Safe deterministic fallback when AI provider is unavailable
        if raw_results:
            analyzed = [
                AnalyzedResultItem(
                    title=r["title"],
                    category=r["category"],
                    url=r["url"],
                    snippet=r["snippet"],
                    why_relevant="Returned by live web search for the project discovery query.",
                    pros=["Live web reference available"],
                    cons=["AI deep analysis unavailable (AI provider offline)"],
                    complexity_level="medium",
                    estimated_effort="Requires team review",
                    dependencies=[],
                    relevance_score=float(r.get("raw_score") or 0.6),
                )
                for r in raw_results
            ]
            return DiscoverySynthesisOutput(
                summary=f"Live web search found {len(analyzed)} references. AI synthesis was unavailable.",
                recommendations=[],
                analyzed_items=analyzed,
            )

        fallback_items = [
            AnalyzedResultItem(
                title=f"AI-Only Recommendation: {CATEGORY_LABELS.get(cat, cat)}",
                category=cat,
                url="",
                snippet=f"Structured fallback guidance for {safe_problem[:160]} in {CATEGORY_LABELS.get(cat, cat)}.",
                why_relevant="Generated as an offline fallback while both live search and the AI provider are unavailable.",
                pros=["Safe unverified starting point for scoping"],
                cons=["Not verified by live web search or AI inference"],
                complexity_level="medium",
                estimated_effort="TBD",
                dependencies=[],
                relevance_score=0.45,
            )
            for cat in categories[:4]
        ]
        return DiscoverySynthesisOutput(
            summary="Both live web search and the AI provider are currently unavailable; showing minimal fallback placeholders.",
            recommendations=[
                SynthesizedRecommendation(
                    category=categories[0],
                    title="Enable AI Provider or Live Search",
                    summary="Configure your AI provider (AI_PROVIDER=gemini with GEMINI_API_KEY, or local Ollama) and optionally TAVILY_API_KEY / BRAVE_SEARCH_API_KEY for full discovery.",
                    recommended_stack=[],
                    tradeoffs="Offline fallback provides structural placeholders only.",
                    confidence=0.3,
                )
            ],
            analyzed_items=fallback_items,
        )

    async def analyze_single_reference(
        self,
        result_row: dict[str, Any],
        project: dict[str, Any],
        focus_question: str = "",
    ) -> ReferenceDeepAnalysisOutput:
        """Use Qwen3:4B to deeply evaluate a single reference against the project."""
        safe_project = _build_safe_project_brief(project)
        safe_question = sanitize_untrusted_text(focus_question, max_len=600)
        safe_title = sanitize_untrusted_text(str(result_row.get("title") or ""), max_len=240)
        safe_snippet = sanitize_untrusted_text(str(result_row.get("snippet") or ""), max_len=800)

        system_prompt = (
            "You are TwinBridge AI's Technical Reference Evaluator. "
            "Evaluate how well the given reference fits the project, including strengths, "
            "risks, integration steps, complexity, effort, and dependencies. Return valid JSON."
        )
        messages = [
            {
                "role": "user",
                "content": (
                    f"{safe_project}\n\n"
                    f"Reference Title: {safe_title}\n"
                    f"Category: {result_row.get('category', '')}\n"
                    f"URL: {result_row.get('url', 'N/A (AI-only)')}\n"
                    f"Summary/Snippet: {safe_snippet}\n"
                    f"Focus Question: {safe_question or 'Assess overall suitability, complexity, and integration path.'}"
                ),
            },
        ]

        res = await self.ollama.chat(
            system_prompt=system_prompt,
            messages=messages,
            response_format=ReferenceDeepAnalysisOutput.model_json_schema(),
            think=False,
        )
        if res.available and res.content:
            try:
                return ReferenceDeepAnalysisOutput.model_validate_json(res.content)
            except Exception:
                pass

        return ReferenceDeepAnalysisOutput(
            summary=f"Evaluation for {safe_title}: AI provider is currently unavailable; review snippet and dependencies manually.",
            fit_score=0.5,
            strengths=list(result_row.get("pros") or ["Relevant to requested category"]),
            risks_and_limitations=list(result_row.get("cons") or ["Detailed AI evaluation unavailable"]),
            integration_steps=["Review documentation or reference details", "Validate compatibility with project stack"],
            complexity_level="medium",
            estimated_effort=str(result_row.get("estimated_effort") or "TBD"),
            dependencies=list(result_row.get("dependencies") or []),
        )
