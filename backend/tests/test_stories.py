"""Tests for Migration 017 Network Stories API."""

from __future__ import annotations

from typing import Any
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.schemas.auth import AuthenticatedUser

client = TestClient(app)

STORY_ID = "44444444-4444-4444-4444-444444444444"
CLIENT_ALPHA = AuthenticatedUser(id="client-a", username="client_a", email="ca@example.com", role="client")


def _override_user(user: AuthenticatedUser):
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_bearer_token] = lambda: "test-token"


def test_network_stories_list_create_and_view() -> None:
    _override_user(CLIENT_ALPHA)
    app.dependency_overrides[get_settings] = lambda: Settings()

    async def fake_supabase(method: str, table: str, token: str, settings: Settings, **kwargs: Any):
        if method == "GET" and table == "network_stories":
            return [
                {
                    "id": STORY_ID,
                    "author_id": "client-a",
                    "caption": "Launching our e-commerce sprint!",
                    "media_path": None,
                    "media_type": "text",
                    "expires_at": "2099-01-01T00:00:00Z",
                    "created_at": "2026-12-06T00:00:00Z",
                }
            ]
        if method == "GET" and table == "network_story_views":
            return []
        if method == "POST" and table == "network_stories":
            return [{"id": STORY_ID, **kwargs["json_body"]}]
        return []

    try:
        with patch("app.api.routes.stories.supabase_user_request", side_effect=fake_supabase):
            list_res = client.get("/api/stories/network")
            assert list_res.status_code == 200
            assert len(list_res.json()["stories"]) == 1
            assert list_res.json()["stories"][0]["viewed_by_me"] is False

            create_res = client.post("/api/stories", data={"caption": "Sprint update"})
            assert create_res.status_code == 201

            empty_res = client.post("/api/stories", data={"caption": ""})
            assert empty_res.status_code == 400

            view_res = client.post(f"/api/stories/{STORY_ID}/view")
            assert view_res.status_code == 200
            assert view_res.json()["viewed"] is True
    finally:
        app.dependency_overrides.clear()
