import asyncio

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.core.supabase import check_supabase_connection
from app.main import app

client = TestClient(app)


def test_root_endpoint() -> None:
    response = client.get("/")
    assert response.status_code == 200
    data = response.json()
    assert data["name"] == "TwinBridge AI"
    assert data["health_endpoint"] == "/api/health"


def test_health_endpoint() -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "healthy"
    assert data["service"] == "TwinBridge AI Backend"
    assert data["version"] == "0.1.0"
    assert "timestamp" in data


def test_cors_allows_frontend_origin() -> None:
    response = client.options(
        "/api/health",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_supabase_health_unconfigured() -> None:
    app.dependency_overrides[get_settings] = lambda: Settings(
        supabase_url="",
        supabase_publishable_key="",
    )
    try:
        response = client.get("/api/health/supabase")
        assert response.status_code == 200
        data = response.json()
        assert data["connected"] is False
        assert data["configured"] is False
        assert data["status"] == "unconfigured"
    finally:
        app.dependency_overrides.clear()


def test_supabase_health_rejects_secret_key_in_publishable_slot() -> None:
    app.dependency_overrides[get_settings] = lambda: Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_secret_should_never_be_used_here",
    )
    try:
        response = client.get("/api/health/supabase")
        assert response.status_code == 200
        data = response.json()
        assert data["connected"] is False
        assert data["status"] == "invalid_config"
        assert "sb_secret_" not in data["message"]
    finally:
        app.dependency_overrides.clear()


def test_check_supabase_connection_success_and_no_secret_leak() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/auth/v1/health":
            return httpx.Response(200, json={"name": "GoTrue", "version": "v2.199.0"})
        if request.url.path == "/auth/v1/settings":
            assert request.headers.get("apikey") == "sb_publishable_test"
            return httpx.Response(200, json={"external": {}})
        return httpx.Response(404)

    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
    )

    async def _run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as mock_client:
            return await check_supabase_connection(settings, http_client=mock_client)

    result = asyncio.run(_run())
    assert result.connected is True
    assert result.configured is True
    assert result.status == "connected"
    assert result.project_host == "example.supabase.co"
    assert result.auth_service == "GoTrue"
    assert "sb_publishable_test" not in result.model_dump_json()


def test_check_supabase_connection_invalid_key() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/auth/v1/health":
            return httpx.Response(200, json={"name": "GoTrue", "version": "v2.199.0"})
        if request.url.path == "/auth/v1/settings":
            return httpx.Response(401, json={"message": "Invalid API key"})
        return httpx.Response(404)

    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_bad",
    )

    async def _run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as mock_client:
            return await check_supabase_connection(settings, http_client=mock_client)

    result = asyncio.run(_run())
    assert result.connected is False
    assert result.status == "auth_error"
