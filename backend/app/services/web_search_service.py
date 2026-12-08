"""Provider-independent web search adapter for Phase 10 Solution Discovery."""

from __future__ import annotations

from urllib.parse import urlparse

import httpx
from pydantic import BaseModel, Field

from app.core.config import Settings


class RawSearchResult(BaseModel):
    title: str
    url: str = ""
    domain: str = ""
    snippet: str = ""
    provider: str = "ai_only"
    is_live_web_verified: bool = False
    published_date: str | None = None
    raw_score: float = 0.5


class WebSearchResponse(BaseModel):
    provider: str
    provider_status: str
    is_live_web_verified: bool
    results: list[RawSearchResult] = Field(default_factory=list)
    error_message: str | None = None


def _extract_domain(url: str) -> str:
    try:
        parsed = urlparse(url)
        host = (parsed.netloc or "").lower()
        return host[4:] if host.startswith("www.") else host
    except Exception:
        return ""


def _normalize_url(url: str) -> str:
    cleaned = (url or "").strip()
    if not cleaned:
        return ""
    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return ""
    return cleaned.rstrip("/")


class WebSearchAdapter:
    """Adapter supporting Tavily, Brave Search, and honest unconfigured fallback."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    @property
    def active_provider(self) -> str:
        return self.settings.effective_search_provider

    @property
    def is_configured(self) -> bool:
        return self.settings.is_web_search_configured

    async def search(
        self,
        query: str,
        max_results: int | None = None,
    ) -> WebSearchResponse:
        """Execute a web search via the configured provider, or return unconfigured status."""
        provider = self.active_provider
        limit = max_results or self.settings.search_max_results

        if provider == "unconfigured":
            return WebSearchResponse(
                provider="ai_only",
                provider_status="unconfigured",
                is_live_web_verified=False,
                results=[],
                error_message=(
                    "No live web search provider API key is configured. "
                    "Results below are AI-generated recommendations and are not live-web verified."
                ),
            )

        try:
            if provider == "tavily":
                return await self._search_tavily(query=query, max_results=limit)
            if provider == "brave":
                return await self._search_brave(query=query, max_results=limit)
        except httpx.TimeoutException:
            return WebSearchResponse(
                provider=provider,
                provider_status="timeout",
                is_live_web_verified=False,
                results=[],
                error_message=f"{provider.title()} search request timed out after {self.settings.search_timeout}s.",
            )
        except httpx.RequestError as exc:
            return WebSearchResponse(
                provider=provider,
                provider_status="error",
                is_live_web_verified=False,
                results=[],
                error_message=f"{provider.title()} search network error: {exc}",
            )

        return WebSearchResponse(
            provider="ai_only",
            provider_status="unconfigured",
            is_live_web_verified=False,
            results=[],
            error_message="Unsupported search provider configuration.",
        )

    async def _search_tavily(self, query: str, max_results: int) -> WebSearchResponse:
        async with httpx.AsyncClient(timeout=self.settings.search_timeout) as client:
            resp = await client.post(
                "https://api.tavily.com/search",
                json={
                    "api_key": self.settings.tavily_api_key.strip(),
                    "query": query,
                    "max_results": max_results,
                    "search_depth": "basic",
                    "include_answer": False,
                },
            )
        if resp.status_code == 429:
            return WebSearchResponse(
                provider="tavily",
                provider_status="rate_limited",
                is_live_web_verified=False,
                results=[],
                error_message="Tavily search rate limit exceeded (HTTP 429).",
            )
        if resp.status_code >= 400:
            return WebSearchResponse(
                provider="tavily",
                provider_status="error",
                is_live_web_verified=False,
                results=[],
                error_message=f"Tavily search returned HTTP {resp.status_code}.",
            )

        payload = resp.json()
        raw_items = payload.get("results") or []
        results = self._deduplicate_results(
            [
                RawSearchResult(
                    title=str(item.get("title") or "Untitled Reference").strip()[:240],
                    url=_normalize_url(str(item.get("url") or "")),
                    domain=_extract_domain(str(item.get("url") or "")),
                    snippet=str(item.get("content") or item.get("snippet") or "").strip()[:800],
                    provider="tavily",
                    is_live_web_verified=True,
                    raw_score=float(item.get("score") or 0.65),
                )
                for item in raw_items
                if isinstance(item, dict)
            ]
        )
        return WebSearchResponse(
            provider="tavily",
            provider_status="ok",
            is_live_web_verified=bool(results),
            results=results[:max_results],
        )

    async def _search_brave(self, query: str, max_results: int) -> WebSearchResponse:
        async with httpx.AsyncClient(timeout=self.settings.search_timeout) as client:
            resp = await client.get(
                "https://api.search.brave.com/res/v1/web/search",
                params={"q": query, "count": min(max_results, 20)},
                headers={
                    "Accept": "application/json",
                    "X-Subscription-Token": self.settings.brave_search_api_key.strip(),
                },
            )
        if resp.status_code == 429:
            return WebSearchResponse(
                provider="brave",
                provider_status="rate_limited",
                is_live_web_verified=False,
                results=[],
                error_message="Brave Search rate limit exceeded (HTTP 429).",
            )
        if resp.status_code >= 400:
            return WebSearchResponse(
                provider="brave",
                provider_status="error",
                is_live_web_verified=False,
                results=[],
                error_message=f"Brave Search returned HTTP {resp.status_code}.",
            )

        payload = resp.json()
        web_block = payload.get("web") or {}
        raw_items = web_block.get("results") or []
        results = self._deduplicate_results(
            [
                RawSearchResult(
                    title=str(item.get("title") or "Untitled Reference").strip()[:240],
                    url=_normalize_url(str(item.get("url") or "")),
                    domain=_extract_domain(str(item.get("url") or "")),
                    snippet=str(item.get("description") or "").strip()[:800],
                    provider="brave",
                    is_live_web_verified=True,
                    raw_score=0.7,
                )
                for item in raw_items
                if isinstance(item, dict)
            ]
        )
        return WebSearchResponse(
            provider="brave",
            provider_status="ok",
            is_live_web_verified=bool(results),
            results=results[:max_results],
        )

    @staticmethod
    def _deduplicate_results(items: list[RawSearchResult]) -> list[RawSearchResult]:
        seen_urls: set[str] = set()
        deduped: list[RawSearchResult] = []
        for item in items:
            normalized = _normalize_url(item.url)
            if not normalized:
                continue
            key = normalized.lower()
            if key in seen_urls:
                continue
            seen_urls.add(key)
            if normalized != item.url:
                item = item.model_copy(update={"url": normalized})
            deduped.append(item)
        return deduped
