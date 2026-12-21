"""Phase 11: Centralized Notification Event Engine with Preference, Idempotency & Provider Delivery."""

from __future__ import annotations

from typing import Any

import httpx

from app.api.routes.domain import supabase_user_request
from app.core.auth import get_supabase_service_headers
from app.core.config import Settings
from app.schemas.phase11 import NotificationEventInput
from app.services.communications import get_email_provider, get_whatsapp_provider


async def create_in_app_notification_service(
    *,
    settings: Settings,
    recipient_user_id: str,
    event_type: str,
    category: str,
    title: str,
    message: str,
    action_url: str,
    idempotency_key: str,
    project_id: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> bool:
    """Create a single idempotent in-app notification for a recipient via server-side Supabase headers.

    Used when an action is performed by user A (e.g. message sent, post liked) that notifies user B,
    where user A's RLS token cannot insert rows owned by user B. Never exposes secrets.
    """
    if (
        not recipient_user_id
        or not settings.is_supabase_configured
        or not settings.effective_secret_key
        or "example.supabase.co" in settings.supabase_url
    ):
        return False

    base_url = settings.supabase_url.rstrip("/")
    headers = {**get_supabase_service_headers(settings), "Content-Type": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            check = await client.get(
                f"{base_url}/rest/v1/notifications",
                headers=headers,
                params={
                    "user_id": f"eq.{recipient_user_id}",
                    "idempotency_key": f"eq.{idempotency_key}",
                    "select": "id",
                    "limit": "1",
                },
            )
            if check.status_code == 200 and isinstance(check.json(), list) and check.json():
                return False

            resp = await client.post(
                f"{base_url}/rest/v1/notifications",
                headers={**headers, "Prefer": "return=minimal"},
                json={
                    "user_id": recipient_user_id,
                    "project_id": project_id,
                    "event_type": event_type,
                    "channel": "in_app",
                    "category": category,
                    "entity_type": entity_type,
                    "entity_id": entity_id,
                    "action_url": action_url,
                    "idempotency_key": idempotency_key,
                    "title": title[:160],
                    "message": message[:500],
                    "delivery_status": "unread",
                    "is_read": False,
                    "metadata": metadata or {},
                },
            )
            return resp.status_code in (200, 201, 204)
    except Exception:
        return False

CATEGORY_PREF_MAP: dict[str, str] = {
    "project": "notify_project_updates",
    "communication": "notify_incoming_messages",
    "approval": "notify_approvals",
    "ai": "notify_ai_updates",
    "report": "notify_reports",
}


async def _safe_db(
    method: str,
    table: str,
    token: str,
    settings: Settings,
    **kwargs: Any,
) -> Any:
    try:
        return await supabase_user_request(method, table, token, settings, **kwargs)
    except Exception:
        return []


async def get_user_preferences(
    user_id: str,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    rows = await _safe_db(
        "GET",
        "notification_preferences",
        token,
        settings,
        params={"user_id": f"eq.{user_id}", "limit": "1"},
    )
    if isinstance(rows, list) and rows:
        return rows[0]
    return {
        "user_id": user_id,
        "in_app_enabled": True,
        "email_enabled": True,
        "whatsapp_enabled": False,
        "notify_invitations": True,
        "notify_project_updates": True,
        "notify_incoming_messages": True,
        "notify_approvals": True,
        "notify_ai_updates": True,
        "notify_reports": True,
        "notify_milestones": True,
    }


async def emit_notification_event(
    *,
    event: NotificationEventInput,
    token: str,
    settings: Settings,
    recipient_email: str | None = None,
    recipient_whatsapp: str | None = None,
) -> dict[str, Any]:
    """Process an authorized notification event with idempotency, preference checks, and bounded retries."""
    existing = await _safe_db(
        "GET",
        "notifications",
        token,
        settings,
        params={
            "user_id": f"eq.{event.recipient_user_id}",
            "idempotency_key": f"eq.{event.idempotency_key}",
            "limit": "1",
        },
    )
    if isinstance(existing, list) and existing:
        return {"duplicate": True, "notification": existing[0], "deliveries": []}

    prefs = await get_user_preferences(event.recipient_user_id, token, settings)
    pref_key = CATEGORY_PREF_MAP.get(event.category, "notify_project_updates")
    category_allowed = bool(prefs.get(pref_key, True))

    await _safe_db(
        "POST",
        "notification_events",
        token,
        settings,
        json_body={
            "event_type": event.event_type,
            "category": event.category,
            "project_id": event.project_id,
            "recipient_user_id": event.recipient_user_id,
            "entity_type": event.entity_type,
            "entity_id": event.entity_id,
            "payload": {"title": event.title, "action_url": event.action_url},
            "idempotency_key": event.idempotency_key,
        },
    )

    notification_row: dict[str, Any] = {}
    deliveries: list[dict[str, Any]] = []

    # 1. In-app notification (always preserved when in_app_enabled, even if external providers fail)
    if prefs.get("in_app_enabled", True) and category_allowed:
        created = await _safe_db(
            "POST",
            "notifications",
            token,
            settings,
            json_body={
                "user_id": event.recipient_user_id,
                "project_id": event.project_id,
                "event_type": event.event_type,
                "channel": "in_app",
                "category": event.category,
                "entity_type": event.entity_type,
                "entity_id": event.entity_id,
                "action_url": event.action_url,
                "idempotency_key": event.idempotency_key,
                "title": event.title[:160],
                "message": event.message[:500],
                "delivery_status": "unread",
                "is_read": False,
                "metadata": event.metadata,
            },
            prefer="return=representation",
        )
        notification_row = created[0] if isinstance(created, list) and created else {}
        deliveries.append({"channel": "in_app", "status": "sent"})
    else:
        deliveries.append({"channel": "in_app", "status": "skipped_disabled"})

    # 2. Email delivery (Resend adapter)
    if not prefs.get("email_enabled", True) or not category_allowed:
        email_status, email_err = "skipped_disabled", None
    elif not settings.is_email_configured:
        email_status, email_err = "skipped_unconfigured", "Resend email credentials not configured."
    elif not recipient_email:
        email_status, email_err = "skipped_unconfigured", "No recipient email address available."
    else:
        provider = get_email_provider(settings)
        email_status, email_err = "failed", None
        max_attempts = max(1, min(settings.notification_max_retries, 3))
        for _attempt in range(max_attempts):
            res = await provider.send_email(
                to_email=recipient_email,
                subject=f"[TwinBridge AI] {event.title}",
                body_text=f"{event.message}\n\nOpen in TwinBridge AI: {event.action_url or '/app/notifications'}",
            )
            if res.sent:
                email_status, email_err = "sent", None
                break
            email_err = res.detail
    deliveries.append({"channel": "email", "status": email_status, "detail": email_err})

    # 3. WhatsApp delivery (Meta Cloud API adapter - strictly consent + config gated)
    if not prefs.get("whatsapp_enabled", False) or not category_allowed:
        wa_status, wa_err = "skipped_disabled", None
    elif not settings.is_whatsapp_configured:
        wa_status, wa_err = "skipped_unconfigured", "Meta WhatsApp Business Cloud API not configured."
    elif not recipient_whatsapp:
        wa_status, wa_err = "skipped_unconfigured", "No consented WhatsApp number on file."
    else:
        wa_provider = get_whatsapp_provider(settings)
        wa_res = await wa_provider.send_text_message(
            to_number=recipient_whatsapp,
            body_text=f"TwinBridge AI: {event.title} — {event.message}",
        )
        wa_status = "sent" if wa_res.sent else "failed"
        wa_err = None if wa_res.sent else wa_res.detail
    deliveries.append({"channel": "whatsapp", "status": wa_status, "detail": wa_err})

    for d in deliveries:
        await _safe_db(
            "POST",
            "notification_delivery_logs",
            token,
            settings,
            json_body={
                "notification_id": notification_row.get("id"),
                "recipient_user_id": event.recipient_user_id,
                "channel": d["channel"],
                "provider": (
                    "resend"
                    if d["channel"] == "email"
                    else ("meta_whatsapp" if d["channel"] == "whatsapp" else "internal")
                ),
                "delivery_status": d["status"],
                "error_message": d.get("detail"),
                "idempotency_key": event.idempotency_key,
            },
        )

    return {
        "duplicate": False,
        "notification": notification_row,
        "deliveries": deliveries,
    }
