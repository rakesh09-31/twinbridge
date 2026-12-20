"""Tests for Chat Interface Phase 1: Connected Freelancers, Client -> Freelancer AI, and Client AI Twin Memory."""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.schemas.auth import AuthenticatedUser
from app.services.ollama import OllamaProvider, OllamaResult

client = TestClient(app)

PROJECT_ID = "11111111-1111-1111-1111-111111111111"
FREELANCER_ID = "22222222-2222-2222-2222-222222222222"
FACT_ID = "33333333-3333-3333-3333-333333333333"

CLIENT_ALPHA = AuthenticatedUser(id="client-a", username="client_a", email="ca@example.com", role="client")
CLIENT_BETA = AuthenticatedUser(id="client-b", username="client_b", email="cb@example.com", role="client")
FREE_ALPHA = AuthenticatedUser(id=FREELANCER_ID, username="free_a", email="fa@example.com", role="freelancer")


def _override_user(user: AuthenticatedUser):
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_bearer_token] = lambda: "test-token"


def test_connected_freelancers_requires_client_and_returns_accepted_only() -> None:
    _override_user(FREE_ALPHA)
    res_forbidden = client.get("/api/client/connected-freelancers")
    assert res_forbidden.status_code == 403

    _override_user(CLIENT_ALPHA)
    app.dependency_overrides[get_settings] = lambda: Settings()

    async def fake_supabase(method: str, table: str, token: str, settings: Settings, **kwargs: Any):
        if table == "projects":
            return [{"id": PROJECT_ID, "title": "E-commerce Website", "client_id": "client-a", "status": "open"}]
        if table == "project_members":
            return [{"project_id": PROJECT_ID, "user_id": FREELANCER_ID, "invitation_status": "accepted"}]
        if table == "profiles":
            return [{"id": FREELANCER_ID, "full_name": "Arjun Sharma", "username": "arjun_dev", "primary_skill": "Frontend", "skills": ["React"]}]
        if table == "conversations":
            return [{"id": "conv-1", "project_id": PROJECT_ID, "updated_at": "2026-12-06T10:00:00Z"}]
        if table == "messages":
            return [{"id": "m-1", "conversation_id": "conv-1", "sender_id": FREELANCER_ID, "content": "Hello Rohan!", "is_read": False, "created_at": "2026-12-06T10:05:00Z"}]
        return []

    try:
        with patch("app.api.routes.client_workspace.supabase_user_request", side_effect=fake_supabase):
            res = client.get("/api/client/connected-freelancers")
        assert res.status_code == 200
        conns = res.json()["connections"]
        assert len(conns) == 1
        assert conns[0]["username"] == "arjun_dev"
        assert conns[0]["unread_count"] == 1
        assert conns[0]["last_message_preview"] == "Hello Rohan!"
    finally:
        app.dependency_overrides.clear()


def test_connected_freelancers_rejects_unauthenticated_and_handles_empty_missing_and_db_errors() -> None:
    app.dependency_overrides.clear()
    unauth = client.get("/api/client/connected-freelancers")
    assert unauth.status_code in (401, 403)

    _override_user(CLIENT_ALPHA)
    app.dependency_overrides[get_settings] = lambda: Settings()
    try:
        # Empty projects -> valid empty connections array
        with patch("app.api.routes.client_workspace.supabase_user_request", new=AsyncMock(return_value=[])):
            empty_res = client.get("/api/client/connected-freelancers")
        assert empty_res.status_code == 200
        assert empty_res.json() == {"connections": []}

        # Missing/deleted freelancer profile -> skipped safely without 500
        async def missing_profile(method: str, table: str, token: str, settings: Settings, **kwargs: Any):
            if table == "projects":
                return [{"id": PROJECT_ID, "title": "Orphan Project", "client_id": "client-a", "status": "open"}]
            if table == "project_members":
                return [{"project_id": PROJECT_ID, "user_id": FREELANCER_ID, "invitation_status": "accepted"}]
            return []

        with patch("app.api.routes.client_workspace.supabase_user_request", side_effect=missing_profile):
            orphan_res = client.get("/api/client/connected-freelancers")
        assert orphan_res.status_code == 200
        assert orphan_res.json() == {"connections": []}

        # Primary Supabase query error -> explicit HTTP error (not swallowed into empty list)
        from fastapi import HTTPException

        with patch(
            "app.api.routes.client_workspace.supabase_user_request",
            new=AsyncMock(side_effect=HTTPException(status_code=502, detail="Supabase unavailable")),
        ):
            err_res = client.get("/api/client/connected-freelancers")
        assert err_res.status_code == 502
        assert "Supabase unavailable" in err_res.json()["detail"]
    finally:
        app.dependency_overrides.clear()


def test_connected_freelancers_sorts_real_messages_before_no_message_projects() -> None:
    _override_user(CLIENT_ALPHA)
    app.dependency_overrides[get_settings] = lambda: Settings()

    proj_recent_msg = "11111111-1111-1111-1111-111111111101"
    proj_older_msg = "11111111-1111-1111-1111-111111111102"
    proj_no_msg_new = "11111111-1111-1111-1111-111111111103"
    f1 = "22222222-2222-2222-2222-222222222201"
    f2 = "22222222-2222-2222-2222-222222222202"
    f3 = "22222222-2222-2222-2222-222222222203"

    async def fake_supabase(method: str, table: str, token: str, settings: Settings, **kwargs: Any):
        if table == "projects":
            return [
                {"id": proj_no_msg_new, "title": "New No Chat", "client_id": "client-a", "updated_at": "2026-12-20T12:00:00Z"},
                {"id": proj_older_msg, "title": "Older Chat", "client_id": "client-a", "updated_at": "2026-12-10T10:00:00Z"},
                {"id": proj_recent_msg, "title": "Recent Chat", "client_id": "client-a", "updated_at": "2026-12-15T10:00:00Z"},
            ]
        if table == "project_members":
            return [
                {"project_id": proj_no_msg_new, "user_id": f3, "invitation_status": "accepted"},
                {"project_id": proj_older_msg, "user_id": f2, "invitation_status": "accepted"},
                {"project_id": proj_recent_msg, "user_id": f1, "invitation_status": "accepted"},
            ]
        if table == "profiles":
            return [
                {"id": f1, "full_name": "Shreya", "username": "shreya"},
                {"id": f2, "full_name": "Diya", "username": "diya"},
                {"id": f3, "full_name": "Siddharth", "username": "siddharth"},
            ]
        if table == "conversations":
            return [
                {"id": "c-1", "project_id": proj_recent_msg, "updated_at": "2026-12-19T22:05:00Z"},
                {"id": "c-2", "project_id": proj_older_msg, "updated_at": "2026-12-19T20:30:00Z"},
            ]
        if table == "messages":
            return [
                {"id": "m-1", "conversation_id": "c-1", "sender_id": f1, "content": "Latest!", "created_at": "2026-12-19T22:05:00Z", "is_read": False},
                {"id": "m-2", "conversation_id": "c-2", "sender_id": f2, "content": "Earlier", "created_at": "2026-12-19T20:30:00Z", "is_read": True},
            ]
        return []

    try:
        with patch("app.api.routes.client_workspace.supabase_user_request", side_effect=fake_supabase):
            res = client.get("/api/client/connected-freelancers")
        assert res.status_code == 200
        usernames = [c["username"] for c in res.json()["connections"]]
        assert usernames == ["shreya", "diya", "siddharth"]
        assert [c["has_messages"] for c in res.json()["connections"]] == [True, True, False]
    finally:
        app.dependency_overrides.clear()


def test_client_to_freelancer_ai_enforces_ownership_membership_and_ai_label() -> None:
    _override_user(CLIENT_BETA)
    app.dependency_overrides[get_settings] = lambda: Settings()
    try:
        with patch("app.api.routes.client_workspace.supabase_user_request", new=AsyncMock(return_value=[])):
            blocked = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJECT_ID, "freelancer_id": FREELANCER_ID, "message": "What stack do you suggest?"},
            )
        assert blocked.status_code == 403

        _override_user(CLIENT_ALPHA)

        async def fake_supabase(method: str, table: str, token: str, settings: Settings, **kwargs: Any):
            if table == "projects":
                return [{"id": PROJECT_ID, "title": "E-commerce Website", "client_id": "client-a", "status": "open"}]
            if table == "project_members":
                return [{"project_id": PROJECT_ID, "user_id": FREELANCER_ID, "invitation_status": "accepted"}]
            if table == "profiles":
                return [{"id": FREELANCER_ID, "full_name": "Arjun Sharma", "username": "arjun_dev", "primary_skill": "Frontend", "skills": ["React", "TypeScript"]}]
            return []

        with (
            patch("app.api.routes.client_workspace.supabase_user_request", side_effect=fake_supabase),
            patch.object(
                OllamaProvider,
                "chat",
                new=AsyncMock(return_value=OllamaResult(available=True, content="Recommend React + TypeScript + FastAPI.", model="qwen3:4b")),
            ),
        ):
            ok_res = client.post(
                "/api/client/freelancer-ai/chat",
                json={"project_id": PROJECT_ID, "freelancer_id": FREELANCER_ID, "message": "What stack do you suggest?"},
            )
        assert ok_res.status_code == 200
        body = ok_res.json()
        assert body["ai_generated"] is True
        assert body["sender_agent"] == "freelancer_ai_assistant"
        assert "React" in body["reply"]
    finally:
        app.dependency_overrides.clear()


def test_client_memory_confirm_and_cross_client_isolation() -> None:
    _override_user(CLIENT_BETA)
    app.dependency_overrides[get_settings] = lambda: Settings()
    try:
        with patch("app.api.routes.ai_twin.supabase_user_request", new=AsyncMock(return_value=[])):
            blocked = client.patch(f"/api/client/ai-twin/facts/{FACT_ID}", json={"is_confirmed": True})
        assert blocked.status_code == 404
    finally:
        app.dependency_overrides.clear()
