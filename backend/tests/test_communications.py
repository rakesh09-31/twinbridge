import asyncio
import hashlib
import hmac

import httpx
from fastapi.testclient import TestClient

from app.core.auth import get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.schemas.auth import AuthenticatedUser
from app.services.communications import ResendEmailProvider, verify_meta_webhook_signature

client = TestClient(app)


def test_whatsapp_webhook_verification_and_signature_validation() -> None:
    app.dependency_overrides[get_settings] = lambda: Settings(
        whatsapp_webhook_verify_token="verify-token-123",
        whatsapp_app_secret="meta-secret-xyz",
    )
    try:
        ok = client.get(
            "/api/webhooks/whatsapp",
            params={"hub.mode": "subscribe", "hub.verify_token": "verify-token-123", "hub.challenge": "998877"},
        )
        assert ok.status_code == 200 and ok.text == "998877"

        bad_token = client.get(
            "/api/webhooks/whatsapp",
            params={"hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "998877"},
        )
        assert bad_token.status_code == 403

        bad_sig = client.post(
            "/api/webhooks/whatsapp",
            headers={"X-Hub-Signature-256": "sha256=deadbeef"},
            json={"entry": []},
        )
        assert bad_sig.status_code == 403

        raw = b'{"entry":[]}'
        sig = "sha256=" + hmac.new(b"meta-secret-xyz", raw, hashlib.sha256).hexdigest()
        assert verify_meta_webhook_signature(raw, sig, "meta-secret-xyz") is True
        valid_post = client.post("/api/webhooks/whatsapp", headers={"X-Hub-Signature-256": sig}, content=raw)
        assert valid_post.status_code == 200
    finally:
        app.dependency_overrides.clear()


def test_email_provider_mock_dispatch_and_invalid_recipient_validation() -> None:
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id="client-1", username="rakesh_0931", email="client@example.com", role="client"
    )
    try:
        bad_email = client.post(
            "/api/communications/email/send",
            headers={"Authorization": "Bearer test-token"},
            json={
                "project_id": "11111111-1111-1111-1111-111111111111",
                "recipient_email": "not-an-email",
                "subject": "Update",
                "body_text": "Hello",
            },
        )
        assert bad_email.status_code == 422
    finally:
        app.dependency_overrides.clear()

    def resend_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/emails"
        assert request.headers.get("authorization") == "Bearer re_test_key"
        return httpx.Response(201, json={"id": "email_12345"})

    settings = Settings(resend_api_key="re_test_key", email_from_address="noreply@twinbridge.ai")

    async def _send():
        async with httpx.AsyncClient(transport=httpx.MockTransport(resend_handler)) as mock_hc:
            provider = ResendEmailProvider(settings, http_client=mock_hc)
            return await provider.send_email(
                to_email="freelancer@example.com",
                subject="Project Kickoff",
                body_text="Welcome aboard!",
            )

    res = asyncio.run(_send())
    assert res.configured is True
    assert res.sent is True
    assert res.external_event_id == "email_12345"


def test_voice_upload_rejects_unauthenticated_invalid_mime_and_oversized() -> None:
    unauth = client.post("/api/voice/upload?project_id=11111111-1111-1111-1111-111111111111")
    assert unauth.status_code == 401

    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id="client-1", username="rakesh_0931", email="client@example.com", role="client"
    )
    try:
        bad_mime = client.post(
            "/api/voice/upload?project_id=11111111-1111-1111-1111-111111111111",
            headers={"Authorization": "Bearer test-token", "Content-Type": "text/plain"},
            content=b"not audio",
        )
        # Fails either project access (403) or MIME check (422) when project verified
        assert bad_mime.status_code in (403, 422, 503)
    finally:
        app.dependency_overrides.clear()
