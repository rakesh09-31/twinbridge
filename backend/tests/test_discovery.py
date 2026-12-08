from typing import Any
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core.auth import get_current_user
from app.core.config import Settings
from app.main import app
from app.schemas.auth import AuthenticatedUser

client = TestClient(app)

CLIENT_ALPHA = AuthenticatedUser(id="client-a", username="client_a", email="ca@example.com", role="client")
FREE_ALPHA = AuthenticatedUser(id="free-a", username="free_a", email="fa@example.com", role="freelancer")


def test_freelancer_discovery_requires_authentication() -> None:
    assert client.get("/api/freelancers/discover").status_code == 401
    assert client.get("/api/freelancers/profile/free_a").status_code == 401


def test_freelancer_discovery_filters_and_privacy_preservation() -> None:
    app.dependency_overrides[get_current_user] = lambda: CLIENT_ALPHA

    async def fake_service_get(table: str, _settings: Settings, params: dict[str, str]) -> list[dict[str, Any]]:
        if table == "profiles":
            # Verify email/mobile_number are NEVER requested in select
            select_clause = params.get("select", "")
            assert "email" not in select_clause
            assert "mobile_number" not in select_clause
            if params.get("username") == "eq.client_b":
                return []  # role=eq.freelancer excludes clients
            return [
                {
                    "id": "free-a",
                    "username": "free_a",
                    "full_name": "Alice Dev",
                    "primary_skill": "Full-Stack React & FastAPI",
                    "bio": "Building AI apps.",
                    "location": "Hyderabad",
                    "skills": ["React", "FastAPI"],
                    "avatar_url": None,
                    "profile_completion": 95,
                },
                {
                    "id": "free-b",
                    "username": "free_b",
                    "full_name": "Bob Designer",
                    "primary_skill": "UI/UX Design",
                    "bio": "Figma systems.",
                    "location": "Bengaluru",
                    "skills": ["Figma"],
                    "avatar_url": None,
                    "profile_completion": 80,
                },
            ]
        if table == "freelancer_portfolio":
            return [
                {
                    "id": "port-1",
                    "freelancer_id": "free-a",
                    "title": "TwinBridge Demo",
                    "description": "AI workspace",
                    "category": "Web Development",
                    "skills_used": ["React"],
                    "project_url": "https://example.com",
                    "created_at": "2026-12-06T00:00:00Z",
                }
            ]
        if table == "freelancer_skills":
            return [{"id": "sk-1", "freelancer_id": "free-a", "skill_name": "Python", "proficiency_level": "expert"}]
        return []

    try:
        with patch("app.api.routes.domain._service_get_rows", side_effect=fake_service_get):
            # 1. Discover all freelancers
            res = client.get("/api/freelancers/discover")
            assert res.status_code == 200
            items = res.json()["freelancers"]
            assert len(items) == 2
            assert items[0]["username"] == "free_a"
            assert items[0]["portfolio_count"] == 1
            for item in items:
                assert "email" not in item
                assert "mobile_number" not in item

            # 2. Filter by skill & location
            filtered = client.get("/api/freelancers/discover?skill=FastAPI&location=Hyderabad")
            assert filtered.status_code == 200
            assert len(filtered.json()["freelancers"]) == 1
            assert filtered.json()["freelancers"][0]["username"] == "free_a"

            # 3. Public profile lookup
            prof = client.get("/api/freelancers/profile/free_a")
            assert prof.status_code == 200
            body = prof.json()
            assert body["profile"]["username"] == "free_a"
            assert "email" not in body["profile"]
            assert "mobile_number" not in body["profile"]
            assert len(body["portfolio"]) == 1

            # 4. Client account cannot be exposed as a freelancer profile
            missing = client.get("/api/freelancers/profile/client_b")
            assert missing.status_code == 404
    finally:
        app.dependency_overrides.clear()
