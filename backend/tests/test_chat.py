from fastapi.testclient import TestClient

from app.api.routes import chat as chat_routes
from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.schemas.auth import AuthenticatedUser

client = TestClient(app)

CLIENT_ID = "11111111-1111-4111-8111-111111111111"
FREELANCER_ID = "22222222-2222-4222-8222-222222222222"
PROJECT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
CONV_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
MSG_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
ATT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"


def _client_user() -> AuthenticatedUser:
    return AuthenticatedUser(
        id=CLIENT_ID,
        username="rakesh_4821",
        email="client@example.com",
        role="client",
        full_name="Client Alpha",
    )


def _freelancer_user() -> AuthenticatedUser:
    return AuthenticatedUser(
        id=FREELANCER_ID,
        username="editor_5832",
        email="freelancer@example.com",
        role="freelancer",
        full_name="Freelancer Alpha",
        primary_skill="Full-Stack Developer",
    )


def test_chat_endpoints_require_authentication() -> None:
    assert client.get("/api/conversations").status_code == 401
    assert client.get("/api/conversations/unread-counts").status_code == 401
    assert client.post("/api/conversations", json={"project_id": PROJECT_ID}).status_code == 401
    assert client.get(f"/api/conversations/{CONV_ID}").status_code == 401
    assert client.get(f"/api/conversations/{CONV_ID}/messages").status_code == 401
    assert client.post(f"/api/conversations/{CONV_ID}/messages", json={"content": "hello"}).status_code == 401
    assert client.patch(f"/api/conversations/{CONV_ID}/read", json={"ack_type": "read"}).status_code == 401
    assert client.post(f"/api/conversations/{CONV_ID}/attachments/upload?filename=spec.pdf", content=b"x").status_code == 401
    assert client.get(f"/api/conversations/{CONV_ID}/attachments/{ATT_ID}/url").status_code == 401


def test_send_message_validation_and_sender_spoofing_blocked(monkeypatch) -> None:
    async def fake_supabase_user_request(method, table, token, settings, params=None, json_body=None, prefer=None):
        if method == "GET" and table == "conversations":
            return [{"id": CONV_ID, "project_id": PROJECT_ID}]
        return []

    monkeypatch.setattr(chat_routes, "supabase_user_request", fake_supabase_user_request)
    app.dependency_overrides[get_current_user] = _client_user
    app.dependency_overrides[get_bearer_token] = lambda: "client-jwt"
    try:
        # Empty / whitespace content rejected
        assert client.post(f"/api/conversations/{CONV_ID}/messages", json={"content": "   "}).status_code == 422
        # Over-long message rejected
        assert client.post(f"/api/conversations/{CONV_ID}/messages", json={"content": "a" * 5001}).status_code == 422
        # Phase 4 blocks AI / voice message types
        assert (
            client.post(
                f"/api/conversations/{CONV_ID}/messages",
                json={"content": "hi", "message_type": "ai_response"},
            ).status_code
            == 422
        )
        assert (
            client.post(
                f"/api/conversations/{CONV_ID}/messages",
                json={"content": "hi", "message_type": "voice"},
            ).status_code
            == 422
        )
        # Cannot pass spoofed sender_id or is_ai_generated in payload
        assert (
            client.post(
                f"/api/conversations/{CONV_ID}/messages",
                json={"content": "hi", "sender_id": FREELANCER_ID},
            ).status_code
            == 422
        )
        # Cross-project attachment path rejected with 403
        assert (
            client.post(
                f"/api/conversations/{CONV_ID}/messages",
                json={
                    "content": "See file",
                    "attachments": [
                        {
                            "file_name": "other.pdf",
                            "file_url": "99999999-9999-4999-8999-999999999999/other.pdf",
                            "file_type": "application/pdf",
                            "file_size": 100,
                        }
                    ],
                },
            ).status_code
            == 403
        )
        # Audio upload blocked in Phase 4
        assert (
            client.post(
                f"/api/conversations/{CONV_ID}/attachments/upload?filename=clip.webm",
                headers={"Content-Type": "audio/webm"},
                content=b"audio",
            ).status_code
            == 415
        )
    finally:
        app.dependency_overrides.clear()


def test_unrelated_freelancer_cannot_create_conversation_on_public_project(monkeypatch) -> None:
    async def fake_supabase_user_request(method, table, token, settings, params=None, json_body=None, prefer=None):
        if method == "GET" and table == "projects":
            return [{"id": PROJECT_ID, "client_id": CLIENT_ID, "project_title": "Public", "visibility": "public"}]
        if method == "GET" and table == "project_members":
            return []
        return []

    monkeypatch.setattr(chat_routes, "supabase_user_request", fake_supabase_user_request)
    app.dependency_overrides[get_current_user] = _freelancer_user
    app.dependency_overrides[get_bearer_token] = lambda: "freelancer-jwt"
    try:
        resp = client.post("/api/conversations", json={"project_id": PROJECT_ID})
        assert resp.status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_create_message_pagination_read_receipts_and_unread_counts(monkeypatch) -> None:
    async def fake_supabase_user_request(method, table, token, settings, params=None, json_body=None, prefer=None):
        if method == "GET" and table == "projects":
            return [{"id": PROJECT_ID, "client_id": CLIENT_ID, "project_title": "Alpha", "status": "active", "visibility": "invited"}]
        if method == "GET" and table == "conversations":
            return [
                {
                    "id": CONV_ID,
                    "project_id": PROJECT_ID,
                    "title": "Alpha — Direct Chat",
                    "conversation_type": "human_to_human",
                    "visibility_scope": "shared_project",
                    "status": "active",
                    "created_at": "2026-12-05T10:00:00Z",
                    "updated_at": "2026-12-05T10:02:00Z",
                }
            ]
        if method == "GET" and table == "messages":
            # Returned desc from DB: newer then older
            if params and params.get("limit") == "2":
                return [{"id": MSG_ID, "conversation_id": CONV_ID}]
            return [
                {
                    "id": "m2",
                    "conversation_id": CONV_ID,
                    "project_id": PROJECT_ID,
                    "sender_id": FREELANCER_ID,
                    "sender_type": "freelancer",
                    "is_ai_generated": False,
                    "message_type": "text",
                    "content": "Ready to start!",
                    "created_at": "2026-12-05T10:02:00Z",
                },
                {
                    "id": "m1",
                    "conversation_id": CONV_ID,
                    "project_id": PROJECT_ID,
                    "sender_id": CLIENT_ID,
                    "sender_type": "client",
                    "is_ai_generated": False,
                    "message_type": "text",
                    "content": "Hello Freelancer",
                    "created_at": "2026-12-05T10:01:00Z",
                },
            ]
        if method == "GET" and table == "conversation_read_states":
            return [
                {
                    "conversation_id": CONV_ID,
                    "user_id": FREELANCER_ID,
                    "last_delivered_at": "2026-12-05T10:01:30Z",
                    "last_read_at": "2026-12-05T10:01:30Z",
                },
                {
                    "conversation_id": CONV_ID,
                    "user_id": CLIENT_ID,
                    "last_delivered_at": "2026-12-05T10:01:10Z",
                    "last_read_at": "2026-12-05T10:01:10Z",
                },
            ]
        if method == "GET" and table == "message_attachments":
            return []
        if method == "POST" and table == "messages":
            assert json_body["sender_id"] == CLIENT_ID
            assert json_body["sender_type"] == "client"
            assert json_body["is_ai_generated"] is False
            return [{"id": "m3", **json_body, "created_at": "2026-12-05T10:03:00Z"}]
        if method == "POST" and table == "conversation_read_states":
            return [json_body]
        return []

    monkeypatch.setattr(chat_routes, "supabase_user_request", fake_supabase_user_request)
    app.dependency_overrides[get_current_user] = _client_user
    app.dependency_overrides[get_bearer_token] = lambda: "client-jwt"
    app.dependency_overrides[get_settings] = lambda: Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
    )
    try:
        # Existing conversation returned without duplicate insert
        conv_res = client.post("/api/conversations", json={"project_id": PROJECT_ID})
        assert conv_res.status_code == 201
        assert conv_res.json()["created"] is False

        # Unread count sees 1 unread freelancer message after client's last_read_at
        unread = client.get("/api/conversations/unread-counts")
        assert unread.status_code == 200
        assert unread.json()["total_unread"] == 1
        assert unread.json()["by_conversation"][CONV_ID] == 1

        # Messages returned in chronological ascending order with read receipt on client's m1
        msgs = client.get(f"/api/conversations/{CONV_ID}/messages")
        assert msgs.status_code == 200
        body = msgs.json()
        assert [m["id"] for m in body["messages"]] == ["m1", "m2"]
        assert body["messages"][0]["delivery_status"] == "read"

        # Send message derives sender_id & sender_type cleanly
        sent = client.post(f"/api/conversations/{CONV_ID}/messages", json={"content": "Great, let us begin."})
        assert sent.status_code == 201
        assert sent.json()["sender_id"] == CLIENT_ID
        assert sent.json()["sender_type"] == "client"
        assert sent.json()["is_ai_generated"] is False
    finally:
        app.dependency_overrides.clear()
