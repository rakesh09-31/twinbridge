"""Tests for Migration 022 Social Network API (Follows, Experience, Posts, Videos)."""

from __future__ import annotations

from typing import Any
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.schemas.auth import AuthenticatedUser

client = TestClient(app)

USER_A_ID = "11111111-1111-1111-1111-111111111111"
USER_B_ID = "22222222-2222-2222-2222-222222222222"
POST_ID = "33333333-3333-3333-3333-333333333333"
EXP_ID = "44444444-4444-4444-4444-444444444444"
VIDEO_ID = "55555555-5555-5555-5555-555555555555"

USER_A = AuthenticatedUser(id=USER_A_ID, username="client_a", email="a@example.com", role="client")
USER_B = AuthenticatedUser(id=USER_B_ID, username="shreya_28", email="b@example.com", role="freelancer")


def _override_user(user: AuthenticatedUser):
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_bearer_token] = lambda: "test-token"
    app.dependency_overrides[get_settings] = lambda: Settings()


def test_social_follow_prevents_self_follow_and_returns_counts() -> None:
    _override_user(USER_A)

    async def fake_supabase(method: str, table: str, token: str, settings: Settings, **kwargs: Any):
        if method == "GET" and table == "user_follows":
            return [{"follower_id": USER_A_ID, "following_id": USER_B_ID, "id": "f-1"}]
        return []

    try:
        with patch("app.api.routes.social.supabase_user_request", side_effect=fake_supabase):
            self_follow = client.post(f"/api/social/follow/{USER_A_ID}")
            assert self_follow.status_code == 400

            follow_res = client.post(f"/api/social/follow/{USER_B_ID}")
            assert follow_res.status_code == 200
            assert follow_res.json()["following"] is True

            unfollow_res = client.delete(f"/api/social/follow/{USER_B_ID}")
            assert unfollow_res.status_code == 200
            assert unfollow_res.json()["following"] is False

            stats_res = client.get(f"/api/social/profiles/{USER_B_ID}/stats")
            assert stats_res.status_code == 200
            assert stats_res.json()["followers_count"] == 1
            assert stats_res.json()["is_following"] is True
    finally:
        app.dependency_overrides.clear()


def test_social_posts_ownership_and_experience_and_videos() -> None:
    async def fake_supabase(method: str, table: str, token: str, settings: Settings, **kwargs: Any):
        if method == "GET" and table == "freelancer_posts":
            return [{"id": POST_ID, "author_id": USER_B_ID, "post_type": "update", "title": "Launch", "content": "Shipped v1", "media_type": "text", "created_at": "2026-12-20T00:00:00Z"}]
        if method == "POST" and table == "freelancer_posts":
            return [{"id": POST_ID, **kwargs["json_body"]}]
        if method == "POST" and table == "freelancer_post_likes":
            return []
        if method == "POST" and table == "freelancer_post_comments":
            return [{"id": "c-1", **kwargs["json_body"], "created_at": "2026-12-20T01:00:00Z"}]
        if method == "POST" and table == "freelancer_work_experience":
            return [{"id": EXP_ID, **kwargs["json_body"], "created_at": "2026-12-20T01:00:00Z"}]
        if method == "POST" and table == "freelancer_videos":
            return [{"id": VIDEO_ID, **kwargs["json_body"], "created_at": "2026-12-20T01:00:00Z"}]
        return []

    try:
        # Non-owner cannot delete USER_B's post
        _override_user(USER_A)
        with patch("app.api.routes.social.supabase_user_request", side_effect=fake_supabase):
            forbidden = client.delete(f"/api/social/posts/{POST_ID}")
            assert forbidden.status_code == 403

            like_res = client.post(f"/api/social/posts/{POST_ID}/like")
            assert like_res.status_code == 200
            assert like_res.json()["liked"] is True

            comment_res = client.post(f"/api/social/posts/{POST_ID}/comments", json={"content": "Great work!"})
            assert comment_res.status_code == 201

            bad_video = client.post("/api/social/videos", json={"title": "Demo", "video_url": "javascript:alert(1)"})
            assert bad_video.status_code == 400

        # Owner can manage own posts, experience, and videos
        _override_user(USER_B)
        with patch("app.api.routes.social.supabase_user_request", side_effect=fake_supabase):
            created_post = client.post("/api/social/posts", json={"post_type": "update", "content": "Shipped v1"})
            assert created_post.status_code == 201

            deleted_post = client.delete(f"/api/social/posts/{POST_ID}")
            assert deleted_post.status_code == 200

            exp_res = client.post("/api/social/experience", json={"company": "TwinBridge", "role_title": "Data Analyst"})
            assert exp_res.status_code == 201

            vid_res = client.post(
                "/api/social/videos",
                json={"title": "Dashboard Walkthrough", "video_url": "https://cdn.example.com/demo.mp4"},
            )
            assert vid_res.status_code == 201
    finally:
        app.dependency_overrides.clear()
