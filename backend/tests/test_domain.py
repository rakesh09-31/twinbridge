import httpx
from fastapi.testclient import TestClient

from app.api.routes import domain as domain_routes
from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.core.rate_limit import login_rate_limiter
from app.main import app
from app.schemas.auth import AuthenticatedUser

client = TestClient(app)


def _client_user() -> AuthenticatedUser:
    return AuthenticatedUser(
        id="11111111-1111-4111-8111-111111111111",
        username="rakesh_4821",
        email="client@example.com",
        role="client",
    )


def _freelancer_user() -> AuthenticatedUser:
    return AuthenticatedUser(
        id="22222222-2222-4222-8222-222222222222",
        username="editor_5832",
        email="freelancer@example.com",
        role="freelancer",
        primary_skill="Full-Stack Developer",
    )


def test_domain_endpoints_require_authentication() -> None:
    assert client.get("/api/projects").status_code == 401
    assert client.get("/api/client/dashboard").status_code == 401
    assert client.get("/api/client/company-profile").status_code == 401
    assert client.get("/api/freelancer/dashboard").status_code == 401
    assert client.get("/api/freelancer/projects/explore").status_code == 401
    assert client.get("/api/freelancer/skills").status_code == 401
    assert client.get("/api/freelancer/portfolio").status_code == 401
    assert client.post("/api/storage/signed-url", json={"bucket": "profile-avatars", "path": "a/b.png"}).status_code == 401
    assert client.get("/api/ai/client-twin").status_code == 401
    assert client.get("/api/ai/freelancer-assistant").status_code == 401
    assert client.get("/api/notifications").status_code == 401


def test_freelancer_cannot_access_client_only_endpoints() -> None:
    app.dependency_overrides[get_current_user] = _freelancer_user
    app.dependency_overrides[get_bearer_token] = lambda: "fake-freelancer-bearer"
    pid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    try:
        assert client.get("/api/client/dashboard").status_code == 403
        assert client.get("/api/client/company-profile").status_code == 403
        assert client.put("/api/client/company-profile", json={"company_name": "X"}).status_code == 403
        assert (
            client.post(
                "/api/projects",
                json={"project_title": "Test Project", "description": "Valid project description here."},
            ).status_code
            == 403
        )
        assert client.patch(f"/api/projects/{pid}", json={"status": "active"}).status_code == 403
        assert client.delete(f"/api/projects/{pid}").status_code == 403
        assert client.post(f"/api/projects/{pid}/invitations", json={"freelancer_username": "dev_123"}).status_code == 403
        assert client.get("/api/ai/client-twin").status_code == 403
        assert client.patch(f"/api/projects/{pid}/approvals/app-1", json={"approval_status": "approved"}).status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_client_cannot_access_freelancer_only_endpoints() -> None:
    app.dependency_overrides[get_current_user] = _client_user
    app.dependency_overrides[get_bearer_token] = lambda: "fake-client-bearer"
    pid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    try:
        assert client.get("/api/freelancer/dashboard").status_code == 403
        assert client.get("/api/freelancer/projects/explore").status_code == 403
        assert client.get("/api/freelancer/skills").status_code == 403
        assert client.post("/api/freelancer/portfolio", json={"title": "Demo Site"}).status_code == 403
        assert (
            client.patch(f"/api/projects/{pid}/invitations/respond", json={"invitation_status": "accepted"}).status_code
            == 403
        )
        assert (
            client.post(
                "/api/storage/upload",
                params={"bucket": "portfolio-media", "filename": "demo.png"},
                content=b"123",
            ).status_code
            == 403
        )
        assert client.get("/api/ai/freelancer-assistant").status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_username_availability_validates_format() -> None:
    login_rate_limiter.reset()
    bad_resp = client.get("/api/auth/username-availability", params={"username": "_bad"})
    assert bad_resp.status_code == 422


def test_project_and_storage_validation_guards() -> None:
    app.dependency_overrides[get_current_user] = _client_user
    app.dependency_overrides[get_bearer_token] = lambda: "fake-client-bearer"
    try:
        # budget_max < budget_min rejected
        bad_budget = client.post(
            "/api/projects",
            json={
                "project_title": "Valid Title",
                "description": "Valid project description text.",
                "budget_min": 5000,
                "budget_max": 1000,
            },
        )
        assert bad_budget.status_code == 422

        # Disallow voice-messages bucket in Phase 3 upload endpoint
        bad_bucket = client.post(
            "/api/storage/upload",
            params={"bucket": "voice-messages", "filename": "clip.webm"},
            content=b"audio-bytes",
        )
        assert bad_bucket.status_code == 422

        # Invalid project UUID rejected cleanly
        bad_uuid = client.get("/api/projects/not-a-uuid")
        assert bad_uuid.status_code == 422
    finally:
        app.dependency_overrides.clear()


def test_freelancer_portfolio_rejects_foreign_media_path() -> None:
    app.dependency_overrides[get_current_user] = _freelancer_user
    app.dependency_overrides[get_bearer_token] = lambda: "fake-freelancer-bearer"
    try:
        resp = client.post(
            "/api/freelancer/portfolio",
            json={
                "title": "Cross-user Media Test",
                "media_path": "99999999-9999-4999-8999-999999999999/hijack.png",
            },
        )
        assert resp.status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_client_dashboard_and_project_creation_with_requirements(monkeypatch) -> None:
    recorded_calls: list[tuple[str, str, dict | list | None]] = []

    async def fake_supabase_user_request(method, table, token, settings, params=None, json_body=None, prefer=None):
        assert token == "client-jwt"
        recorded_calls.append((method, table, json_body))
        if method == "GET" and table == "projects":
            return [
                {"id": "p1", "status": "active", "project_title": "Alpha", "description": "Desc 1"},
                {"id": "p2", "status": "completed", "project_title": "Beta", "description": "Desc 2"},
                {"id": "p3", "status": "draft", "project_title": "Gamma", "description": "Desc 3"},
            ]
        if method == "GET" and table == "project_members":
            return [{"id": "m1"}, {"id": "m2"}]
        if method == "GET" and table == "activity_logs":
            return [{"id": "a1", "activity_description": "Created Alpha", "created_at": "2026-12-05T00:00:00Z"}]
        if method == "POST" and table == "projects":
            assert json_body["client_id"] == "11111111-1111-4111-8111-111111111111"
            return [{"id": "new-proj-uuid", **json_body}]
        return []

    monkeypatch.setattr(domain_routes, "supabase_user_request", fake_supabase_user_request)
    app.dependency_overrides[get_current_user] = _client_user
    app.dependency_overrides[get_bearer_token] = lambda: "client-jwt"
    app.dependency_overrides[get_settings] = lambda: Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
    )
    try:
        dash = client.get("/api/client/dashboard")
        assert dash.status_code == 200
        data = dash.json()
        assert data["total_projects"] == 3
        assert data["active_projects"] == 1
        assert data["completed_projects"] == 1
        assert data["draft_projects"] == 1
        assert data["pending_invitations_count"] == 2

        created = client.post(
            "/api/projects",
            json={
                "project_title": "Portal Launch",
                "description": "Build complete SaaS portals with RLS.",
                "category": "Web Development",
                "budget_min": 1000,
                "budget_max": 2500,
                "currency": "usd",
                "visibility": "public",
                "initial_requirements": [
                    {
                        "requirement_title": "Auth Routing",
                        "requirement_description": "Redirect users by role.",
                        "priority": "high",
                    }
                ],
            },
        )
        assert created.status_code == 201
        tables_hit = [t for _, t, _ in recorded_calls]
        assert "project_requirements" in tables_hit
        assert "activity_logs" in tables_hit
    finally:
        app.dependency_overrides.clear()


def test_freelancer_explore_filters_and_upload_sanitization(monkeypatch) -> None:
    async def fake_supabase_user_request(method, table, token, settings, params=None, json_body=None, prefer=None):
        assert token == "freelancer-jwt"
        if method == "GET" and table == "projects":
            return [
                {
                    "id": "p-pub",
                    "project_title": "AI Analytics UI",
                    "description": "Build dashboard charts",
                    "category": "Web Development",
                    "visibility": "public",
                },
                {
                    "id": "p-inv",
                    "project_title": "Mobile Video App",
                    "description": "Edit clips",
                    "category": "Mobile App",
                    "visibility": "invited",
                },
            ]
        if method == "GET" and table == "project_members":
            return [{"project_id": "p-inv", "invitation_status": "invited", "member_role": "freelancer", "joined_at": None}]
        return []

    captured_paths: list[str] = []

    async def fake_storage_req(method, path, token, settings, **kwargs):
        captured_paths.append(path)
        if path.startswith("object/sign/"):
            return {"signedURL": "/object/sign/portfolio-media/signed?token=abc"}
        return {"Key": path}

    monkeypatch.setattr(domain_routes, "supabase_user_request", fake_supabase_user_request)
    monkeypatch.setattr(domain_routes, "supabase_storage_request", fake_storage_req)
    app.dependency_overrides[get_current_user] = _freelancer_user
    app.dependency_overrides[get_bearer_token] = lambda: "freelancer-jwt"
    app.dependency_overrides[get_settings] = lambda: Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
    )
    try:
        res = client.get("/api/freelancer/projects/explore", params={"search": "Analytics"})
        assert res.status_code == 200
        items = res.json()
        assert len(items) == 1
        assert items[0]["id"] == "p-pub"

        work = client.get("/api/freelancer/projects/explore", params={"my_work_only": "true"})
        assert work.status_code == 200
        work_items = work.json()
        assert len(work_items) == 1
        assert work_items[0]["invitation_status"] == "invited"

        up = client.post(
            "/api/storage/upload",
            params={"bucket": "portfolio-media", "filename": "../../evil demo.png"},
            headers={"Content-Type": "image/png"},
            content=b"\x89PNG\r\n\x1a\n",
        )
        assert up.status_code == 201
        body = up.json()
        assert body["path"].startswith("22222222-2222-4222-8222-222222222222/")
        assert ".." not in body["path"]
        assert body["path"].endswith("evil_demo.png")
    finally:
        app.dependency_overrides.clear()
