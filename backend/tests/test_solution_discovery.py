"""Phase 10: Intelligent Solution Discovery Engine tests."""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.schemas.auth import AuthenticatedUser
from app.services.ollama import OllamaProvider, OllamaResult, is_model_installed
from app.services.solution_discovery_service import SolutionDiscoveryService
from app.services.web_search_service import RawSearchResult, WebSearchAdapter

client = TestClient(app)

PROJECT_ID = "11111111-1111-1111-1111-111111111111"
SESSION_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
RESULT_ID = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"

CLIENT_ALPHA = AuthenticatedUser(
    id="client-a", username="client_a", email="ca@example.com", role="client"
)
CLIENT_BETA = AuthenticatedUser(
    id="client-b", username="client_b", email="cb@example.com", role="client"
)
FREE_ALPHA = AuthenticatedUser(
    id="free-a", username="free_a", email="fa@example.com", role="freelancer"
)


def _override_user(user: AuthenticatedUser):
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_bearer_token] = lambda: "test-token"


def test_web_search_adapter_unconfigured_does_not_fabricate_results() -> None:
    import asyncio

    settings = Settings(search_provider="", tavily_api_key="", brave_search_api_key="")
    adapter = WebSearchAdapter(settings)
    assert adapter.is_configured is False
    assert adapter.active_provider == "unconfigured"

    resp = asyncio.run(adapter.search("realtime whiteboard stack"))
    assert resp.is_live_web_verified is False
    assert resp.provider == "ai_only"
    assert resp.provider_status == "unconfigured"
    assert resp.results == []


def test_web_search_adapter_deduplicates_and_handles_rate_limit_and_timeout() -> None:
    import asyncio

    deduped = WebSearchAdapter._deduplicate_results(
        [
            RawSearchResult(title="A", url="https://example.com/docs/", domain="example.com"),
            RawSearchResult(title="A dup", url="https://example.com/docs", domain="example.com"),
            RawSearchResult(title="Invalid", url="javascript:alert(1)", domain=""),
        ]
    )
    assert len(deduped) == 1
    assert deduped[0].url == "https://example.com/docs"

    settings = Settings(search_provider="tavily", tavily_api_key="tvly-test-key")
    adapter = WebSearchAdapter(settings)

    mock_429 = httpx.Response(429, json={"detail": "rate limit"})
    with patch("app.services.web_search_service.httpx.AsyncClient.post", new=AsyncMock(return_value=mock_429)):
        rate_resp = asyncio.run(adapter.search("nextjs auth"))
    assert rate_resp.provider_status == "rate_limited"
    assert rate_resp.is_live_web_verified is False

    with patch(
        "app.services.web_search_service.httpx.AsyncClient.post",
        new=AsyncMock(side_effect=httpx.TimeoutException("timeout")),
    ):
        timeout_resp = asyncio.run(adapter.search("nextjs auth"))
    assert timeout_resp.provider_status == "timeout"
    assert timeout_resp.is_live_web_verified is False


def test_discovery_health_never_exposes_api_keys() -> None:
    _override_user(CLIENT_ALPHA)
    test_settings = Settings(
        search_provider="tavily",
        tavily_api_key="secret-tavily-key-12345",
        brave_search_api_key="secret-brave-key-67890",
    )
    app.dependency_overrides[get_settings] = lambda: test_settings
    try:
        with patch.object(
            OllamaProvider,
            "check_health",
            new=AsyncMock(return_value=(True, ["qwen3:4b"], None)),
        ):
            res = client.get("/api/discovery/health")
        assert res.status_code == 200
        body = res.json()
        assert body["is_live_web_configured"] is True
        assert body["search_provider"] == "tavily"
        assert "secret-tavily-key-12345" not in res.text
        assert "secret-brave-key-67890" not in res.text
    finally:
        app.dependency_overrides.clear()


def test_discovery_search_ai_only_fallback_and_cross_client_isolation() -> None:
    _override_user(CLIENT_ALPHA)
    test_settings = Settings(search_provider="", tavily_api_key="", brave_search_api_key="")
    app.dependency_overrides[get_settings] = lambda: test_settings

    async def fake_supabase(method: str, table: str, token: str, settings: Settings, **kwargs: Any):
        if method == "GET" and table == "projects":
            return [
                {
                    "id": PROJECT_ID,
                    "title": "Realtime Collaboration Board",
                    "description": "Canvas + WebSockets",
                    "category": "web",
                    "client_id": "client-a",
                    "accepted_freelancer_id": "free-a",
                    "required_skills": ["React", "FastAPI"],
                }
            ]
        if method == "POST" and table == "discovery_sessions":
            body = kwargs["json_body"]
            return [{"id": SESSION_ID, "created_at": "2026-12-06T00:00:00Z", **body}]
        if method == "POST" and table == "discovery_search_results":
            rows = kwargs["json_body"]
            return [
                {**r, "id": f"00000000-0000-0000-0000-00000000000{i+1}", "created_at": "2026-12-06T00:00:00Z"}
                for i, r in enumerate(rows)
            ]
        if method == "POST" and table == "discovery_recommendations":
            rows = kwargs["json_body"]
            return [
                {**r, "id": f"10000000-0000-0000-0000-00000000000{i+1}", "created_at": "2026-12-06T00:00:00Z"}
                for i, r in enumerate(rows)
            ]
        return []

    query_json = '{"problem_summary":"Realtime board","queries":[{"category":"similar_websites","query":"collaborative whiteboard apps"}]}'
    synth_json = (
        '{"summary":"AI-only synthesis","recommendations":[{"category":"frontend_backend_tech",'
        '"title":"Yjs + FastAPI WebSockets","summary":"CRDT sync with FastAPI",'
        '"recommended_stack":["React","Yjs","FastAPI"],"tradeoffs":"Requires WebSocket scaling","confidence":0.82}],'
        '"analyzed_items":[{"title":"Excalidraw Pattern","category":"similar_websites","url":"",'
        '"snippet":"Canvas-based collaborative drawing architecture","why_relevant":"Matches canvas requirement",'
        '"pros":["Clean UX"],"cons":["Needs CRDT state"],"complexity_level":"medium","estimated_effort":"2 weeks",'
        '"dependencies":["yjs"],"relevance_score":0.88}]}'
    )

    try:
        with (
            patch("app.api.routes.dual_agent.supabase_user_request", side_effect=fake_supabase),
            patch("app.api.routes.solution_discovery.supabase_user_request", side_effect=fake_supabase),
            patch("app.api.routes.phase9.supabase_user_request", side_effect=fake_supabase),
            patch.object(
                OllamaProvider,
                "chat",
                new=AsyncMock(
                    side_effect=[
                        OllamaResult(available=True, content=query_json, model="qwen3:4b"),
                        OllamaResult(available=True, content=synth_json, model="qwen3:4b"),
                    ]
                ),
            ),
        ):
            res = client.post(
                f"/api/discovery/projects/{PROJECT_ID}/search",
                json={
                    "problem_statement": "Build a collaborative whiteboard with real-time sync",
                    "categories": ["similar_websites"],
                },
            )
        assert res.status_code == 200
        data = res.json()
        assert data["session"]["is_live_web_verified"] is False
        assert data["session"]["search_provider"] == "ai_only"
        assert "not verified by live web search" in data["notice"].lower()
        assert len(data["results"]) == 1
        assert data["results"][0]["is_live_web_verified"] is False
        assert data["results"][0]["url"] == ""

        # Cross-client isolation: CLIENT_BETA cannot access CLIENT_ALPHA's project
        _override_user(CLIENT_BETA)
        with patch("app.api.routes.dual_agent.supabase_user_request", new=AsyncMock(return_value=[])):
            blocked = client.get(f"/api/discovery/projects/{PROJECT_ID}/sessions")
        assert blocked.status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_bookmark_share_and_phase9_proposal_creation() -> None:
    _override_user(FREE_ALPHA)
    test_settings = Settings()
    app.dependency_overrides[get_settings] = lambda: test_settings

    async def fake_supabase(method: str, table: str, token: str, settings: Settings, **kwargs: Any):
        if method == "GET" and table == "discovery_search_results":
            return [
                {
                    "id": RESULT_ID,
                    "session_id": SESSION_ID,
                    "project_id": PROJECT_ID,
                    "category": "apis_integrations",
                    "title": "Liveblocks Presence API",
                    "url": "https://liveblocks.io",
                    "domain": "liveblocks.io",
                    "snippet": "Managed realtime presence & rooms",
                    "source_provider": "tavily",
                    "is_live_web_verified": True,
                    "why_relevant": "Fastest path to multiplayer cursors",
                    "complexity_level": "low",
                    "estimated_effort": "3 days",
                    "dependencies": ["@liveblocks/client"],
                }
            ]
        if method == "GET" and table == "projects":
            return [
                {
                    "id": PROJECT_ID,
                    "title": "Realtime Collaboration Board",
                    "client_id": "client-a",
                    "accepted_freelancer_id": "free-a",
                }
            ]
        if method == "GET" and table == "project_members":
            return [{"project_id": PROJECT_ID, "user_id": "free-a", "invitation_status": "accepted"}]
        if method == "GET" and table == "discovery_bookmarks":
            return []
        if method == "POST" and table == "discovery_bookmarks":
            return [{"id": "bm-1", **kwargs["json_body"]}]
        if method == "POST" and table == "discovery_shared_references":
            return [{"id": "sh-1", **kwargs["json_body"]}]
        if method == "POST" and table == "project_proposals":
            return [{"id": "prop-101", **kwargs["json_body"]}]
        return []

    try:
        with (
            patch("app.api.routes.dual_agent.supabase_user_request", side_effect=fake_supabase),
            patch("app.api.routes.solution_discovery.supabase_user_request", side_effect=fake_supabase),
            patch("app.api.routes.phase9.supabase_user_request", side_effect=fake_supabase),
        ):
            bm = client.post(f"/api/discovery/results/{RESULT_ID}/bookmark", json={"note": "Good option"})
            assert bm.status_code == 200
            assert bm.json()["bookmarked"] is True

            sh = client.post(
                f"/api/discovery/results/{RESULT_ID}/share",
                json={"target_channel": "dual_agent", "note": "Review together"},
            )
            assert sh.status_code == 200
            assert sh.json()["auto_approved"] is False

            prop = client.post(
                f"/api/discovery/results/{RESULT_ID}/proposal",
                json={"rationale": "Adopt Liveblocks for multiplayer presence"},
            )
            assert prop.status_code == 200
            assert prop.json()["requires_human_approval"] is True
            assert prop.json()["proposal"]["approval_status"] == "pending"
    finally:
        app.dependency_overrides.clear()


def test_live_qwen3_discovery_query_generation_if_ollama_running() -> None:
    """Live integration test against local Ollama qwen3:4b when available."""
    import asyncio

    settings = Settings()
    ollama = OllamaProvider(settings)
    reachable, models, _err = asyncio.run(ollama.check_health())
    if not reachable or not is_model_installed(models, settings.ollama_model):
        pytest.skip("Local Ollama qwen3:4b is not running")

    service = SolutionDiscoveryService(settings)
    plan = asyncio.run(
        service.generate_search_queries(
            problem_statement="Build a SaaS analytics dashboard with Stripe billing",
            categories=["frontend_backend_tech", "apis_integrations"],
            project={"title": "SaaS Analytics", "description": "Multi-tenant metrics app", "category": "web"},
        )
    )
    assert len(plan.queries) >= 1
    assert all(q.query.strip() for q in plan.queries)
