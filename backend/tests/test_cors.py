"""Comprehensive tests for production & development CORS configuration and safe diagnostics."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.core.auth import AuthenticatedUser, get_current_user
from app.core.config import Settings, get_settings, validate_runtime_settings
from app.main import create_app

PROD_FRONTEND = "https://frontend-c1w8aestu-rakeshpalabindela09-4379s-projects.vercel.app"
OTHER_TRUSTED = "https://twinbridge.example.com"
UNTRUSTED = "https://evil.example.com"


def _build_app(monkeypatch, **env_overrides: str):
    defaults = {
        "ENVIRONMENT": "production",
        "AI_PROVIDER": "gemini",
        "GEMINI_API_KEY": "test-secret-never-returned",
        "GEMINI_MODEL": "gemini-2.5-flash",
        "SUPABASE_URL": "https://prod.supabase.co",
        "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_test",
        "SUPABASE_SECRET_KEY": "sb_secret_never_returned",
        "CORS_ORIGINS": PROD_FRONTEND,
        "CORS_ORIGIN_REGEX": "",
    }
    defaults.update(env_overrides)
    for k, v in defaults.items():
        monkeypatch.setenv(k, v)
    get_settings.cache_clear()
    app = create_app()
    return app


def test_cors_origins_parsing_strips_quotes_trailing_slashes_and_deduplicates() -> None:
    s = Settings(
        cors_origins=f' "{PROD_FRONTEND}/" , {OTHER_TRUSTED}/; {PROD_FRONTEND} \n http://localhost:5173/ ',
        cors_origin_regex='"^https://frontend-[a-z0-9-]+\\.vercel\\.app$"',
    )
    assert s.cors_origins_list == [
        PROD_FRONTEND,
        OTHER_TRUSTED,
        "http://localhost:5173",
    ]
    assert s.effective_cors_origin_regex == r"^https://frontend-[a-z0-9-]+\.vercel\.app$"


def test_preflight_allows_production_origin_with_auth_and_content_type(monkeypatch) -> None:
    app = _build_app(monkeypatch)
    with TestClient(app) as client:
        resp = client.options(
            "/api/client/connected-freelancers",
            headers={
                "Origin": PROD_FRONTEND,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )
    assert resp.status_code == 200
    assert resp.headers.get("access-control-allow-origin") == PROD_FRONTEND
    assert resp.headers.get("access-control-allow-credentials") == "true"
    allowed_headers = (resp.headers.get("access-control-allow-headers") or "").lower()
    assert "authorization" in allowed_headers
    assert "content-type" in allowed_headers
    get_settings.cache_clear()


def test_preflight_rejects_untrusted_origin(monkeypatch) -> None:
    app = _build_app(monkeypatch)
    with TestClient(app) as client:
        resp = client.options(
            "/api/client/connected-freelancers",
            headers={
                "Origin": UNTRUSTED,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )
    assert resp.status_code == 400
    assert "access-control-allow-origin" not in {k.lower() for k in resp.headers.keys()}
    get_settings.cache_clear()


def test_multiple_configured_origins_and_regex_support(monkeypatch) -> None:
    app = _build_app(
        monkeypatch,
        CORS_ORIGINS=f"{PROD_FRONTEND},{OTHER_TRUSTED}",
        CORS_ORIGIN_REGEX=r"^https://frontend-[a-z0-9-]+-rakeshpalabindela09-4379s-projects\.vercel\.app$",
    )
    with TestClient(app) as client:
        for origin in (
            PROD_FRONTEND,
            OTHER_TRUSTED,
            "https://frontend-abc123def-rakeshpalabindela09-4379s-projects.vercel.app",
        ):
            resp = client.options(
                "/api/health",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "GET",
                },
            )
            assert resp.status_code == 200
            assert resp.headers.get("access-control-allow-origin") == origin
    get_settings.cache_clear()


def test_local_development_cors_preserves_localhost(monkeypatch) -> None:
    app = _build_app(
        monkeypatch,
        ENVIRONMENT="development",
        CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173",
    )
    with TestClient(app) as client:
        resp = client.options(
            "/api/client/connected-freelancers",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )
    assert resp.status_code == 200
    assert resp.headers.get("access-control-allow-origin") == "http://localhost:5173"
    get_settings.cache_clear()


def test_production_rejects_wildcard_cors() -> None:
    s = Settings(
        environment="production",
        ai_provider="gemini",
        gemini_api_key="k",
        gemini_model="gemini-2.5-flash",
        supabase_url="https://prod.supabase.co",
        supabase_publishable_key="sb_pub",
        supabase_secret_key="sb_sec",
        cors_origins="*",
    )
    errors = validate_runtime_settings(s)
    assert any("CORS_ORIGINS" in e for e in errors)


def test_diagnostics_requires_auth_and_never_leaks_secrets(monkeypatch) -> None:
    app = _build_app(monkeypatch)
    with TestClient(app) as client:
        unauth = client.get("/api/health/diagnostics")
        assert unauth.status_code in (401, 403)

    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id="user-1",
        email="owner@example.com",
        role="client",
    )
    with TestClient(app) as client:
        resp = client.get("/api/health/diagnostics")
    assert resp.status_code == 200
    body = resp.json()
    raw = resp.text
    assert body["environment"] == "production"
    assert body["ai_provider"] == "gemini"
    assert body["supabase_configured"] is True
    assert body["gemini_configured"] is True
    assert body["cors_origins"] == [PROD_FRONTEND]
    assert body["cors_origin_regex_configured"] is False
    assert "test-secret-never-returned" not in raw
    assert "sb_secret_never_returned" not in raw
    get_settings.cache_clear()
