from dataclasses import dataclass
import hashlib
import hmac
from typing import Any, Protocol

import httpx

from app.core.config import Settings


@dataclass
class ProviderSendResult:
    """Result of an outbound WhatsApp or Email provider dispatch."""

    configured: bool
    sent: bool
    provider: str
    delivery_status: str
    external_event_id: str | None = None
    detail: str = ""


class WhatsAppProvider(Protocol):
    async def send_text_message(self, *, to_number: str, body_text: str) -> ProviderSendResult: ...


class EmailProvider(Protocol):
    async def send_email(
        self,
        *,
        to_email: str,
        subject: str,
        body_text: str,
        reply_to: str | None = None,
    ) -> ProviderSendResult: ...


class MetaWhatsAppCloudProvider:
    """Official Meta WhatsApp Business Cloud API adapter."""

    def __init__(self, settings: Settings, http_client: httpx.AsyncClient | None = None) -> None:
        self.settings = settings
        self.http_client = http_client

    async def send_text_message(self, *, to_number: str, body_text: str) -> ProviderSendResult:
        if not self.settings.is_whatsapp_configured:
            return ProviderSendResult(
                configured=False,
                sent=False,
                provider="meta_whatsapp_cloud",
                delivery_status="not_configured",
                detail="NOT CONFIGURED: Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in backend/.env.",
            )

        url = f"https://graph.facebook.com/v21.0/{self.settings.whatsapp_phone_number_id.strip()}/messages"
        headers = {
            "Authorization": f"Bearer {self.settings.whatsapp_access_token.strip()}",
            "Content-Type": "application/json",
        }
        payload = {
            "messaging_product": "whatsapp",
            "to": to_number.lstrip("+"),
            "type": "text",
            "text": {"body": body_text},
        }

        async def _post(client: httpx.AsyncClient) -> httpx.Response:
            return await client.post(url, headers=headers, json=payload)

        if self.http_client is not None:
            resp = await _post(self.http_client)
        else:
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await _post(client)

        if resp.status_code not in (200, 201):
            return ProviderSendResult(
                configured=True,
                sent=False,
                provider="meta_whatsapp_cloud",
                delivery_status="failed",
                detail=f"Meta WhatsApp API returned HTTP {resp.status_code}.",
            )

        data = resp.json() if resp.content else {}
        messages = data.get("messages") or []
        ext_id = str(messages[0].get("id")) if messages and isinstance(messages[0], dict) else None
        return ProviderSendResult(
            configured=True,
            sent=True,
            provider="meta_whatsapp_cloud",
            delivery_status="sent",
            external_event_id=ext_id,
            detail="Dispatched via Meta WhatsApp Business Cloud API.",
        )


class ResendEmailProvider:
    """Resend transactional email adapter."""

    def __init__(self, settings: Settings, http_client: httpx.AsyncClient | None = None) -> None:
        self.settings = settings
        self.http_client = http_client

    async def send_email(
        self,
        *,
        to_email: str,
        subject: str,
        body_text: str,
        reply_to: str | None = None,
    ) -> ProviderSendResult:
        if not self.settings.is_email_configured:
            return ProviderSendResult(
                configured=False,
                sent=False,
                provider="resend",
                delivery_status="not_configured",
                detail="NOT CONFIGURED: Set RESEND_API_KEY and EMAIL_FROM_ADDRESS in backend/.env.",
            )

        headers = {
            "Authorization": f"Bearer {self.settings.resend_api_key.strip()}",
            "Content-Type": "application/json",
        }
        payload: dict[str, Any] = {
            "from": self.settings.email_from_address.strip(),
            "to": [to_email],
            "subject": subject,
            "text": body_text,
        }
        if reply_to:
            payload["reply_to"] = reply_to

        async def _post(client: httpx.AsyncClient) -> httpx.Response:
            return await client.post("https://api.resend.com/emails", headers=headers, json=payload)

        if self.http_client is not None:
            resp = await _post(self.http_client)
        else:
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await _post(client)

        if resp.status_code not in (200, 201):
            return ProviderSendResult(
                configured=True,
                sent=False,
                provider="resend",
                delivery_status="failed",
                detail=f"Resend API returned HTTP {resp.status_code}.",
            )

        data = resp.json() if resp.content else {}
        return ProviderSendResult(
            configured=True,
            sent=True,
            provider="resend",
            delivery_status="sent",
            external_event_id=str(data.get("id")) if data.get("id") else None,
            detail="Dispatched via Resend.",
        )


def verify_meta_webhook_signature(raw_body: bytes, signature_header: str | None, app_secret: str) -> bool:
    """Verify Meta X-Hub-Signature-256 HMAC-SHA256 signature."""
    secret = app_secret.strip()
    if not secret:
        return False
    if not signature_header or not signature_header.startswith("sha256="):
        return False
    expected = "sha256=" + hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature_header.strip())


def verify_email_webhook_signature(raw_body: bytes, signature_header: str | None, webhook_secret: str) -> bool:
    """Verify HMAC-SHA256 webhook signature for email delivery events."""
    secret = webhook_secret.strip()
    if not secret:
        return False
    if not signature_header:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    provided = signature_header.strip().removeprefix("sha256=")
    return hmac.compare_digest(expected, provided)


def get_whatsapp_provider(settings: Settings) -> WhatsAppProvider:
    return MetaWhatsAppCloudProvider(settings)


def get_email_provider(settings: Settings) -> EmailProvider:
    return ResendEmailProvider(settings)
