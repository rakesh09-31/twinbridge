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


def test_delete_story_enforces_ownership_and_highlights_crud() -> None:
    highlight_id = "55555555-5555-5555-5555-555555555555"
    item_id = "66666666-6666-6666-6666-666666666666"
    other_user = AuthenticatedUser(id="client-b", username="client_b", email="cb@example.com", role="client")

    async def fake_supabase(method: str, table: str, token: str, settings: Settings, **kwargs: Any):
        if method == "GET" and table == "network_stories":
            return [{"id": STORY_ID, "author_id": "client-a", "caption": "My story", "media_path": None, "media_type": "text"}]
        if method == "DELETE" and table == "network_stories":
            return []
        if method == "GET" and table == "story_highlights":
            return [{"id": highlight_id, "owner_id": "client-a", "title": "Launches", "created_at": "2026-12-06T00:00:00Z", "updated_at": "2026-12-06T00:00:00Z"}]
        if method == "GET" and table == "story_highlight_items":
            return [{"id": item_id, "highlight_id": highlight_id, "caption": "Saved", "media_type": "text", "original_created_at": "2026-12-06T00:00:00Z"}]
        if method == "POST" and table == "story_highlights":
            return [{"id": highlight_id, **kwargs["json_body"]}]
        if method == "POST" and table == "story_highlight_items":
            return [{"id": item_id, **kwargs["json_body"]}]
        return []

    try:
        # Non-owner cannot delete another user's story
        _override_user(other_user)
        app.dependency_overrides[get_settings] = lambda: Settings()
        with patch("app.api.routes.stories.supabase_user_request", side_effect=fake_supabase):
            forbidden = client.delete(f"/api/stories/{STORY_ID}")
            assert forbidden.status_code == 403

        # Owner can delete own story and manage Highlights
        _override_user(CLIENT_ALPHA)
        with patch("app.api.routes.stories.supabase_user_request", side_effect=fake_supabase):
            deleted = client.delete(f"/api/stories/{STORY_ID}")
            assert deleted.status_code == 200
            assert deleted.json()["deleted"] is True

            hl_list = client.get("/api/stories/highlights")
            assert hl_list.status_code == 200
            assert hl_list.json()["highlights"][0]["title"] == "Launches"

            hl_create = client.post("/api/stories/highlights", data={"title": "Launches", "story_id": STORY_ID})
            assert hl_create.status_code == 201

            rm_item = client.delete(f"/api/stories/highlights/{highlight_id}/items/{item_id}")
            assert rm_item.status_code == 200

            del_hl = client.delete(f"/api/stories/highlights/{highlight_id}")
            assert del_hl.status_code == 200
    finally:
        app.dependency_overrides.clear()
