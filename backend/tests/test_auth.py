import asyncio
import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.core.auth import (
    authenticate_with_identifier,
    get_current_user,
    register_user_with_supabase,
    verify_supabase_token,
)
from app.core.config import Settings, get_settings
from app.core.rate_limit import login_rate_limiter
from app.main import app
from app.schemas.auth import AuthenticatedUser, RegisterRequest

client = TestClient(app)


@pytest.fixture(autouse=True)
def _reset_rate_limiter() -> None:
    login_rate_limiter.reset()


def test_auth_status_endpoint() -> None:
    response = client.get("/api/auth/status")
    assert response.status_code == 200
    data = response.json()
    assert "supabase_configured" in data
    assert data["auth_provider"] == "supabase"


def test_auth_me_requires_bearer_token() -> None:
    response = client.get("/api/auth/me")
    assert response.status_code == 401
    assert response.headers.get("www-authenticate") == "Bearer"


def test_auth_me_rejects_non_bearer_scheme() -> None:
    response = client.get("/api/auth/me", headers={"Authorization": "Basic dXNlcjpwYXNz"})
    assert response.status_code == 401


def test_auth_me_returns_503_when_supabase_unconfigured() -> None:
    app.dependency_overrides[get_settings] = lambda: Settings(
        supabase_url="",
        supabase_publishable_key="",
    )
    try:
        response = client.get("/api/auth/me", headers={"Authorization": "Bearer fake-token"})
        assert response.status_code == 503
    finally:
        app.dependency_overrides.clear()


def test_auth_rejects_undefined_and_null_bearer_tokens() -> None:
    for bad in ("undefined", "null", ""):
        response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {bad}"})
        assert response.status_code == 401


def test_verify_supabase_token_valid_client_profile() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("apikey") == "sb_publishable_test"
        if request.url.path == "/auth/v1/user":
            assert request.headers.get("authorization") == "Bearer valid-jwt-token"
            return httpx.Response(
                200,
                json={
                    "id": "user-uuid-123",
                    "email": "client@example.com",
                    "email_confirmed_at": "2026-12-05T00:00:00Z",
                    "user_metadata": {"full_name": "Rakesh Client", "role": "client", "username": "rakesh_4821"},
                },
            )
        if request.url.path == "/rest/v1/profiles":
            return httpx.Response(
                200,
                json=[
                    {
                        "username": "rakesh_4821",
                        "full_name": "Palabindela Rakesh",
                        "email": "client@example.com",
                        "mobile_number": "+919876543210",
                        "role": "client",
                        "primary_skill": None,
                        "email_verified": True,
                        "phone_verified": False,
                        "avatar_url": None,
                        "bio": "Founder",
                        "skills": [],
                    }
                ],
            )
        return httpx.Response(404)

    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
    )

    async def _run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as mock_client:
            return await verify_supabase_token("valid-jwt-token", settings, http_client=mock_client)

    user = asyncio.run(_run())
    assert user.id == "user-uuid-123"
    assert user.username == "rakesh_4821"
    assert user.role == "client"
    assert user.email_verified is True
    assert user.profile_completion == 100


def test_username_login_resolves_email_and_authenticates() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/rest/v1/profiles" and "username=eq.rakesh_4821" in str(request.url):
            assert request.headers.get("apikey") == "sb_secret_test"
            return httpx.Response(200, json=[{"email": "client@example.com"}])
        if request.url.path == "/rest/v1/profiles" and "id=eq.user-uuid-123" in str(request.url):
            assert request.headers.get("apikey") == "sb_publishable_test"
            assert request.headers.get("authorization") == "Bearer jwt-access-123"
            return httpx.Response(
                200,
                json=[
                    {
                        "username": "rakesh_4821",
                        "full_name": "Rakesh",
                        "email": "client@example.com",
                        "role": "client",
                    }
                ],
            )
        if request.url.path == "/auth/v1/token":
            return httpx.Response(
                200,
                json={
                    "access_token": "jwt-access-123",
                    "refresh_token": "jwt-refresh-123",
                    "token_type": "bearer",
                    "expires_in": 3600,
                },
            )
        if request.url.path == "/auth/v1/user":
            return httpx.Response(
                200,
                json={
                    "id": "user-uuid-123",
                    "email": "client@example.com",
                    "email_confirmed_at": "2026-12-05T00:00:00Z",
                    "user_metadata": {"full_name": "Rakesh", "role": "client", "username": "rakesh_4821"},
                },
            )
        return httpx.Response(404)

    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_secret_key="sb_secret_test",
    )

    async def _run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as mock_client:
            return await authenticate_with_identifier("Rakesh_4821", "Secret123!", settings, http_client=mock_client)

    login_res = asyncio.run(_run())
    assert login_res.access_token == "jwt-access-123"
    assert login_res.user.username == "rakesh_4821"
    assert login_res.user.role == "client"


def test_unknown_username_and_wrong_password_return_identical_generic_401() -> None:
    def unknown_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/rest/v1/profiles":
            return httpx.Response(200, json=[])
        return httpx.Response(404)

    def wrong_pw_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/auth/v1/token":
            return httpx.Response(400, json={"error": "invalid_grant", "error_description": "Invalid login credentials"})
        return httpx.Response(404)

    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_secret_key="sb_secret_test",
    )

    async def _run(handler):
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as mock_client:
            await authenticate_with_identifier("nobody_9999", "WrongPass", settings, http_client=mock_client)

    with pytest.raises(HTTPException) as exc1:
        asyncio.run(_run(unknown_handler))

    async def _run_email():
        async with httpx.AsyncClient(transport=httpx.MockTransport(wrong_pw_handler)) as mock_client:
            await authenticate_with_identifier("user@example.com", "WrongPass", settings, http_client=mock_client)

    with pytest.raises(HTTPException) as exc2:
        asyncio.run(_run_email())

    assert exc1.value.status_code == 401
    assert exc2.value.status_code == 401
    assert exc1.value.detail == exc2.value.detail == "Invalid username/email or password."


def test_login_rate_limiting_blocks_excessive_attempts() -> None:
    app.dependency_overrides[get_settings] = lambda: Settings(
        supabase_url="",
        supabase_publishable_key="",
    )
    try:
        for _ in range(10):
            resp = client.post("/api/auth/login", json={"identifier": "tester@example.com", "password": "pw"})
            assert resp.status_code == 503

        limited = client.post("/api/auth/login", json={"identifier": "tester@example.com", "password": "pw"})
        assert limited.status_code == 429
        assert "Retry-After" in limited.headers
    finally:
        app.dependency_overrides.clear()


def test_verify_supabase_token_rejects_expired_token() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"message": "JWT expired"})

    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
    )

    async def _run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as mock_client:
            await verify_supabase_token("expired-jwt", settings, http_client=mock_client)

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(_run())
    assert exc_info.value.status_code == 401


def test_role_enforcement_client_vs_freelancer() -> None:
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id="client-1",
        username="rakesh_4821",
        email="c@example.com",
        role="client",
    )
    try:
        assert client.get("/api/auth/client-only").status_code == 200
        assert client.get("/api/auth/freelancer-only").status_code == 403
    finally:
        app.dependency_overrides.clear()

    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id="free-1",
        username="editor_5832",
        email="f@example.com",
        role="freelancer",
    )
    try:
        assert client.get("/api/auth/freelancer-only").status_code == 200
        assert client.get("/api/auth/client-only").status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_profile_update_forbids_role_or_username_override() -> None:
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id="client-1",
        username="rakesh_4821",
        email="c@example.com",
        role="client",
    )
    try:
        resp = client.patch(
            "/api/auth/profile",
            headers={"Authorization": "Bearer test"},
            json={"role": "freelancer", "username": "hacked_user"},
        )
        assert resp.status_code == 422
    finally:
        app.dependency_overrides.clear()


@pytest.mark.parametrize("bad_username", ["", "   ", "ab", "_starts_underscore", "has-dash", "has space", "a" * 31])
def test_register_api_rejects_empty_or_invalid_username(bad_username: str) -> None:
    resp = client.post(
        "/api/auth/register",
        json={
            "full_name": "Rakesh Test",
            "username": bad_username,
            "email": "rakesh@example.com",
            "password": "Password123",
            "mobile_number": "+919876543210",
            "role": "client",
        },
    )
    assert resp.status_code == 422


def test_register_api_rejects_missing_username_and_freelancer_missing_skill() -> None:
    missing_username = client.post(
        "/api/auth/register",
        json={
            "full_name": "Rakesh Test",
            "email": "rakesh@example.com",
            "password": "Password123",
            "mobile_number": "+919876543210",
            "role": "client",
        },
    )
    assert missing_username.status_code == 422

    missing_skill = client.post(
        "/api/auth/register",
        json={
            "full_name": "Editor Test",
            "username": "editor_5832",
            "email": "editor@example.com",
            "password": "Password123",
            "mobile_number": "+919876543210",
            "role": "freelancer",
        },
    )
    assert missing_skill.status_code == 422


def test_register_normalizes_username_and_rejects_duplicate() -> None:
    payload = RegisterRequest(
        full_name="Rakesh Test",
        username="  Rakesh_4821 ",
        email="Rakesh@Example.com",
        password="Password123",
        mobile_number="+919876543210",
        role="client",
    )
    assert payload.username == "rakesh_4821"
    assert payload.email == "rakesh@example.com"

    def duplicate_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/rest/v1/profiles":
            return httpx.Response(200, json=[{"id": "existing-uuid"}])
        return httpx.Response(404)

    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_secret_key="sb_secret_test",
    )

    async def _run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(duplicate_handler)) as mock_client:
            await register_user_with_supabase(payload, settings, http_client=mock_client)

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(_run())
    assert exc_info.value.status_code == 409
    assert exc_info.value.detail == "Username already exists. Please choose another username."


def test_legacy_service_role_key_sets_bearer_while_sb_secret_uses_apikey_only() -> None:
    from app.core.auth import get_supabase_service_headers

    modern = Settings(supabase_secret_key="sb_secret_example_key")
    modern_headers = get_supabase_service_headers(modern)
    assert modern_headers == {"apikey": "sb_secret_example_key"}

    legacy = Settings(
        supabase_secret_key="",
        supabase_service_role_key="eyJhbGciOiJIUzI1NiJ9.legacy.sig",
    )
    legacy_headers = get_supabase_service_headers(legacy)
    assert legacy_headers == {
        "apikey": "eyJhbGciOiJIUzI1NiJ9.legacy.sig",
        "Authorization": "Bearer eyJhbGciOiJIUzI1NiJ9.legacy.sig",
    }


def test_register_creates_confirmed_client_and_freelancer_without_email_verification() -> None:
    captured_bodies: list[dict] = []

    def admin_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/rest/v1/profiles":
            return httpx.Response(200, json=[])
        if request.url.path == "/auth/v1/admin/users":
            assert request.headers.get("apikey") == "sb_secret_test"
            import json as _json

            body = _json.loads(request.content.decode("utf-8"))
            captured_bodies.append(body)
            return httpx.Response(
                201,
                json={
                    "id": f"user-{body['user_metadata']['role']}",
                    "email": body["email"],
                    "email_confirmed_at": "2026-12-05T10:00:00Z",
                    "user_metadata": body["user_metadata"],
                },
            )
        return httpx.Response(404)

    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_secret_key="sb_secret_test",
    )

    client_payload = RegisterRequest(
        full_name="Client Ready",
        username="Client_Ready1",
        email="client.ready@example.com",
        password="Password123!",
        mobile_number="+919876543210",
        role="client",
    )
    freelancer_payload = RegisterRequest(
        full_name="Freelancer Ready",
        username="Free_Ready2",
        email="freelancer.ready@example.com",
        password="Password123!",
        mobile_number="+919876543211",
        role="freelancer",
        primary_skill="Full-Stack Developer",
    )

    async def _run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(admin_handler)) as mock_client:
            r_client = await register_user_with_supabase(client_payload, settings, http_client=mock_client)
            r_free = await register_user_with_supabase(freelancer_payload, settings, http_client=mock_client)
            return r_client, r_free

    res_client, res_free = asyncio.run(_run())
    assert len(captured_bodies) == 2
    assert captured_bodies[0]["email_confirm"] is True
    assert captured_bodies[0]["user_metadata"]["username"] == "client_ready1"
    assert captured_bodies[1]["email_confirm"] is True
    assert captured_bodies[1]["user_metadata"]["primary_skill"] == "Full-Stack Developer"
    assert res_client.needs_email_verification is False
    assert res_free.needs_email_verification is False
    assert "verify your email" not in res_client.message.lower()
    assert "verify your email" not in res_free.message.lower()


def test_register_requires_secret_key_for_no_email_verification() -> None:
    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_secret_key="",
        supabase_service_role_key="",
    )
    payload = RegisterRequest(
        full_name="Client Test",
        username="client_test9",
        email="ct@example.com",
        password="Password123!",
        mobile_number="+919876543210",
        role="client",
    )

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(register_user_with_supabase(payload, settings))
    assert exc_info.value.status_code == 503


def test_register_detects_duplicate_email_and_mobile() -> None:
    payload = RegisterRequest(
        full_name="Duplicate Test",
        username="fresh_user_99",
        email="taken@example.com",
        password="Password123!",
        mobile_number="+919876543299",
        role="client",
    )
    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_secret_key="sb_secret_test",
    )

    def email_dup(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=[{"id": "u1", "username": "other_user", "email": "taken@example.com", "mobile_number": "+919000000001"}])

    with pytest.raises(HTTPException) as exc_email:
        async def _run1():
            async with httpx.AsyncClient(transport=httpx.MockTransport(email_dup)) as mc:
                await register_user_with_supabase(payload, settings, http_client=mc)
        asyncio.run(_run1())
    assert exc_email.value.status_code == 409
    assert "email" in exc_email.value.detail.lower()

    def mobile_dup(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=[{"id": "u2", "username": "other_user2", "email": "other@example.com", "mobile_number": "+919876543299"}])

    with pytest.raises(HTTPException) as exc_mob:
        async def _run2():
            async with httpx.AsyncClient(transport=httpx.MockTransport(mobile_dup)) as mc:
                await register_user_with_supabase(payload, settings, http_client=mc)
        asyncio.run(_run2())
    assert exc_mob.value.status_code == 409
    assert "mobile" in exc_mob.value.detail.lower()
