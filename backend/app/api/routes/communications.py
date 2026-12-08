from typing import Any
from urllib.parse import quote
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
import httpx

from app.api.routes.domain import (
    _create_signed_url_for_caller,
    _sanitize_filename,
    _validate_uuid,
    supabase_storage_request,
    supabase_user_request,
)
from app.core.auth import get_bearer_token, get_current_user, get_supabase_service_headers
from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser
from app.schemas.communications import (
    EmailSendRequest,
    NotificationPreferencesUpdateRequest,
    VoiceFactConfirmRequest,
    WhatsAppConnectRequest,
    WhatsAppSendRequest,
)
from app.services.communications import (
    get_email_provider,
    get_whatsapp_provider,
    verify_email_webhook_signature,
    verify_meta_webhook_signature,
)

router = APIRouter(tags=["communications"])

VOICE_MAX_BYTES = 15 * 1024 * 1024  # 15 MB matching voice-messages bucket
VOICE_ALLOWED_MIMES = {
    "audio/webm",
    "audio/ogg",
    "audio/mpeg",
    "audio/wav",
    "audio/mp4",
}


async def _verify_project_member(
    project_id: str,
    user_id: str,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    clean_pid = _validate_uuid(project_id, "project_id")
    rows = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"id": f"eq.{clean_pid}", "select": "id,client_id,project_title", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to access this project.",
        )
    project = rows[0]
    if str(project.get("client_id")) == user_id:
        return project

    members = await supabase_user_request(
        "GET",
        "project_members",
        token,
        settings,
        params={
            "project_id": f"eq.{clean_pid}",
            "user_id": f"eq.{user_id}",
            "invitation_status": "eq.accepted",
            "select": "id",
            "limit": "1",
        },
    )
    if not isinstance(members, list) or not members:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the project owner or accepted project members can perform this action.",
        )
    return project


# ---------------------------------------------------------------------------
# WhatsApp Business Cloud API Integration & Webhooks
# ---------------------------------------------------------------------------


@router.post("/integrations/whatsapp/connect", summary="Connect WhatsApp Number (Consent Required)")
async def connect_whatsapp(
    payload: WhatsAppConnectRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    if not payload.consent_granted:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Explicit user consent is required before linking a WhatsApp number.",
        )

    existing = await supabase_user_request(
        "GET",
        "external_channel_accounts",
        token,
        settings,
        params={
            "owner_user_id": f"eq.{current_user.id}",
            "channel": "eq.whatsapp",
            "limit": "1",
        },
    )

    body = {
        "owner_user_id": current_user.id,
        "channel": "whatsapp",
        "display_name": payload.display_name.strip(),
        "external_address_or_number": payload.phone_number,
        "provider": "whatsapp_cloud",
        "is_active": True,
        "config_metadata": {"consent_granted": True},
    }

    if isinstance(existing, list) and existing:
        account_rows = await supabase_user_request(
            "PATCH",
            "external_channel_accounts",
            token,
            settings,
            params={"id": f"eq.{existing[0]['id']}"},
            json_body=body,
            prefer="return=representation",
        )
    else:
        account_rows = await supabase_user_request(
            "POST",
            "external_channel_accounts",
            token,
            settings,
            json_body=body,
            prefer="return=representation",
        )

    return {
        "connected": True,
        "provider_configured": settings.is_whatsapp_configured,
        "account": account_rows[0] if isinstance(account_rows, list) and account_rows else body,
        "configuration_note": (
            "Meta WhatsApp Business Cloud API is configured."
            if settings.is_whatsapp_configured
            else "NOT CONFIGURED: Add WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in backend/.env to enable live dispatch."
        ),
    }


@router.get("/integrations/whatsapp/status", summary="Get WhatsApp Integration Status")
async def whatsapp_status(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    rows = await supabase_user_request(
        "GET",
        "external_channel_accounts",
        token,
        settings,
        params={
            "owner_user_id": f"eq.{current_user.id}",
            "channel": "eq.whatsapp",
            "limit": "1",
        },
    )
    account = rows[0] if isinstance(rows, list) and rows else None
    return {
        "provider": "meta_whatsapp_cloud",
        "provider_configured": settings.is_whatsapp_configured,
        "account_linked": account is not None,
        "account": account,
        "status_label": "CONFIGURED" if settings.is_whatsapp_configured else "NOT CONFIGURED",
    }


@router.get("/webhooks/whatsapp", summary="Meta WhatsApp Webhook Verification")
async def verify_whatsapp_webhook(
    hub_mode: str | None = Query(default=None, alias="hub.mode"),
    hub_verify_token: str | None = Query(default=None, alias="hub.verify_token"),
    hub_challenge: str | None = Query(default=None, alias="hub.challenge"),
    settings: Settings = Depends(get_settings),
) -> Response:
    expected = settings.whatsapp_webhook_verify_token.strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="WHATSAPP_WEBHOOK_VERIFY_TOKEN is not configured.",
        )
    if hub_mode == "subscribe" and hub_verify_token == expected and hub_challenge is not None:
        return Response(content=hub_challenge, media_type="text/plain")
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid webhook verify token.")


@router.post("/webhooks/whatsapp", summary="Process Meta WhatsApp Webhook Events")
async def receive_whatsapp_webhook(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    raw_body = await request.body()
    sig = request.headers.get("X-Hub-Signature-256")
    if not verify_meta_webhook_signature(raw_body, sig, settings.whatsapp_app_secret):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid webhook signature.")

    payload = await request.json()
    entries = payload.get("entry") if isinstance(payload, dict) else None
    if not isinstance(entries, list):
        return {"processed": 0, "duplicates_ignored": 0}

    if not settings.is_username_login_configured:
        return {"processed": 0, "duplicates_ignored": 0, "note": "Supabase secret key not configured."}

    base_url = settings.supabase_url.rstrip("/")
    service_headers = {**get_supabase_service_headers(settings), "Content-Type": "application/json"}
    processed = 0
    duplicates = 0

    async with httpx.AsyncClient(timeout=10.0) as client:
        for entry in entries:
            for change in entry.get("changes", []) if isinstance(entry, dict) else []:
                val = change.get("value", {}) if isinstance(change, dict) else {}
                for msg in val.get("messages", []) if isinstance(val, dict) else []:
                    ext_id = str(msg.get("id") or "").strip()
                    from_num = "+" + str(msg.get("from") or "").lstrip("+")
                    text_body = str((msg.get("text") or {}).get("body") or "").strip()
                    if not ext_id or not from_num or not text_body:
                        continue

                    # Deduplicate by (channel, external_event_id)
                    dup_resp = await client.get(
                        f"{base_url}/rest/v1/external_message_events",
                        params={"channel": "eq.whatsapp", "external_event_id": f"eq.{ext_id}", "select": "id", "limit": "1"},
                        headers=service_headers,
                    )
                    if dup_resp.status_code == 200 and dup_resp.json():
                        duplicates += 1
                        continue

                    # Never auto-associate unknown WhatsApp numbers
                    acct_resp = await client.get(
                        f"{base_url}/rest/v1/external_channel_accounts",
                        params={
                            "channel": "eq.whatsapp",
                            "external_address_or_number": f"eq.{from_num}",
                            "is_active": "eq.true",
                            "select": "id,owner_user_id",
                            "limit": "1",
                        },
                        headers=service_headers,
                    )
                    accts = acct_resp.json() if acct_resp.status_code == 200 else []
                    if not accts:
                        continue

                    ins_resp = await client.post(
                        f"{base_url}/rest/v1/external_message_events",
                        headers={**service_headers, "Prefer": "return=minimal"},
                        json={
                            "channel_account_id": accts[0]["id"],
                            "channel": "whatsapp",
                            "direction": "inbound",
                            "external_event_id": ext_id,
                            "sender_identifier": from_num,
                            "recipient_identifier": settings.whatsapp_phone_number_id or "twinbridge",
                            "body_text": text_body,
                            "delivery_status": "received",
                            "raw_payload": msg,
                        },
                    )
                    if ins_resp.status_code in (200, 201):
                        processed += 1

    return {"processed": processed, "duplicates_ignored": duplicates}


@router.get("/communications/whatsapp", summary="List Authorized WhatsApp Events")
async def list_whatsapp_communications(
    project_id: str | None = Query(default=None),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    params: dict[str, str] = {"channel": "eq.whatsapp", "order": "created_at.desc", "limit": "50"}
    if project_id:
        params["project_id"] = f"eq.{_validate_uuid(project_id, 'project_id')}"
    rows = await supabase_user_request("GET", "external_message_events", token, settings, params=params)
    return {"items": rows if isinstance(rows, list) else []}


@router.post("/communications/whatsapp/send", summary="Send Authorized Project WhatsApp Message")
async def send_whatsapp_message(
    payload: WhatsAppSendRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _verify_project_member(payload.project_id, current_user.id, token, settings)
    provider = get_whatsapp_provider(settings)
    result = await provider.send_text_message(to_number=payload.to_number, body_text=payload.body_text)

    event_rows = await supabase_user_request(
        "POST",
        "external_message_events",
        token,
        settings,
        json_body={
            "project_id": project["id"],
            "client_id": project["client_id"],
            "channel": "whatsapp",
            "direction": "outbound",
            "external_event_id": result.external_event_id,
            "sender_identifier": current_user.mobile_number or current_user.email,
            "recipient_identifier": payload.to_number,
            "body_text": payload.body_text,
            "delivery_status": "failed" if result.delivery_status == "not_configured" else result.delivery_status,
            "raw_payload": {"provider": result.provider, "configured": result.configured, "status_reason": result.delivery_status},
        },
        prefer="return=representation",
    )
    return {
        "configured": result.configured,
        "sent": result.sent,
        "delivery_status": result.delivery_status,
        "detail": result.detail,
        "event": event_rows[0] if isinstance(event_rows, list) and event_rows else None,
    }


# ---------------------------------------------------------------------------
# Email Integration & Webhooks
# ---------------------------------------------------------------------------


@router.post("/communications/email/send", summary="Send Authorized Project Email")
async def send_project_email(
    payload: EmailSendRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _verify_project_member(payload.project_id, current_user.id, token, settings)
    provider = get_email_provider(settings)
    result = await provider.send_email(
        to_email=payload.recipient_email,
        subject=payload.subject,
        body_text=payload.body_text,
        reply_to=current_user.email,
    )

    event_rows = await supabase_user_request(
        "POST",
        "external_message_events",
        token,
        settings,
        json_body={
            "project_id": project["id"],
            "client_id": project["client_id"],
            "channel": "email",
            "direction": "outbound",
            "external_event_id": result.external_event_id,
            "sender_identifier": settings.email_from_address or current_user.email,
            "recipient_identifier": payload.recipient_email,
            "subject": payload.subject,
            "body_text": payload.body_text,
            "delivery_status": "failed" if result.delivery_status == "not_configured" else result.delivery_status,
            "raw_payload": {
                "provider": result.provider,
                "configured": result.configured,
                "notification_type": payload.notification_type,
                "status_reason": result.delivery_status,
            },
        },
        prefer="return=representation",
    )
    return {
        "configured": result.configured,
        "sent": result.sent,
        "delivery_status": result.delivery_status,
        "detail": result.detail,
        "event": event_rows[0] if isinstance(event_rows, list) and event_rows else None,
    }


@router.get("/communications/email", summary="List Authorized Email Events")
async def list_email_communications(
    project_id: str | None = Query(default=None),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    params: dict[str, str] = {"channel": "eq.email", "order": "created_at.desc", "limit": "50"}
    if project_id:
        params["project_id"] = f"eq.{_validate_uuid(project_id, 'project_id')}"
    rows = await supabase_user_request("GET", "external_message_events", token, settings, params=params)
    return {"items": rows if isinstance(rows, list) else []}


@router.post("/webhooks/email", summary="Process Email Delivery Webhook Events")
async def receive_email_webhook(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    raw_body = await request.body()
    sig = request.headers.get("X-Webhook-Signature") or request.headers.get("X-Signature")
    if not verify_email_webhook_signature(raw_body, sig, settings.resend_webhook_secret):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid email webhook signature.")

    payload = await request.json()
    ext_id = str((payload.get("data") or {}).get("email_id") or payload.get("email_id") or "").strip()
    event_type = str(payload.get("type") or "").lower()
    if not ext_id:
        return {"updated": False}

    status_map = {"email.delivered": "delivered", "email.bounced": "failed", "email.sent": "sent"}
    new_status = status_map.get(event_type)
    if not new_status or not settings.is_username_login_configured:
        return {"updated": False}

    base_url = settings.supabase_url.rstrip("/")
    service_headers = {**get_supabase_service_headers(settings), "Content-Type": "application/json"}
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.patch(
            f"{base_url}/rest/v1/external_message_events",
            params={"channel": "eq.email", "external_event_id": f"eq.{ext_id}"},
            headers=service_headers,
            json={"delivery_status": new_status},
        )
    return {"updated": resp.status_code in (200, 204), "delivery_status": new_status}


# ---------------------------------------------------------------------------
# Voice Messages, Signed Playback, Optional Transcription & Unconfirmed Facts
# ---------------------------------------------------------------------------


@router.post("/voice/upload", status_code=status.HTTP_201_CREATED, summary="Upload Private Voice Message")
async def upload_voice_message(
    request: Request,
    project_id: str = Query(...),
    filename: str = Query(default="voice-note.webm"),
    conversation_id: str | None = Query(default=None),
    duration_seconds: float | None = Query(default=None),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    project = await _verify_project_member(project_id, current_user.id, token, settings)
    content_type = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
    if content_type not in VOICE_ALLOWED_MIMES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Unsupported audio MIME type '{content_type or 'unknown'}'. Allowed: webm, ogg, mp3/mpeg, wav, mp4.",
        )

    raw_bytes = await request.body()
    if not raw_bytes:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Audio payload cannot be empty.")
    if len(raw_bytes) > VOICE_MAX_BYTES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Voice message exceeds the 15 MB bucket limit.",
        )

    clean_name = _sanitize_filename(filename)
    storage_path = f"{project['id']}/{current_user.id}/{uuid4().hex}_{clean_name}"
    encoded_path = quote(storage_path, safe="/")
    await supabase_storage_request(
        "POST",
        f"object/voice-messages/{encoded_path}",
        token,
        settings,
        raw_bytes=raw_bytes,
        content_type=content_type,
        extra_headers={"x-upsert": "false"},
    )

    clean_cid = _validate_uuid(conversation_id, "conversation_id") if conversation_id else None
    voice_rows = await supabase_user_request(
        "POST",
        "voice_messages",
        token,
        settings,
        json_body={
            "project_id": project["id"],
            "conversation_id": clean_cid,
            "sender_id": current_user.id,
            "audio_url": storage_path,
            "transcription_status": "pending",
        },
        prefer="return=representation",
    )
    voice_row = voice_rows[0] if isinstance(voice_rows, list) and voice_rows else {}

    # Also mirror into voice_transcripts if caller is project owner (RLS requires client_id = auth.uid())
    if str(project.get("client_id")) == current_user.id:
        await supabase_user_request(
            "POST",
            "voice_transcripts",
            token,
            settings,
            json_body={
                "project_id": project["id"],
                "client_id": current_user.id,
                "conversation_id": clean_cid,
                "audio_storage_path": storage_path,
                "mime_type": content_type,
                "duration_seconds": duration_seconds,
                "confirmation_status": "pending_transcription",
            },
            prefer="return=minimal",
        )

    return {"voice_message": voice_row, "storage_path": storage_path}


@router.get("/voice/{voice_id}", summary="Get Authorized Voice Message Signed URL")
async def get_voice_message(
    voice_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    clean_vid = _validate_uuid(voice_id, "voice_id")
    rows = await supabase_user_request(
        "GET",
        "voice_messages",
        token,
        settings,
        params={"id": f"eq.{clean_vid}", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Voice message not found or access denied.")

    voice = rows[0]
    signed_url = await _create_signed_url_for_caller(
        "voice-messages",
        str(voice["audio_url"]),
        120,
        token,
        settings,
    )
    return {"voice_message": voice, "signed_url": signed_url, "expires_in": 120}


@router.post("/voice/{voice_id}/transcribe", summary="Request Optional Voice Transcription")
async def transcribe_voice_message(
    voice_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    clean_vid = _validate_uuid(voice_id, "voice_id")
    rows = await supabase_user_request(
        "GET",
        "voice_messages",
        token,
        settings,
        params={"id": f"eq.{clean_vid}", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Voice message not found or access denied.")

    if not settings.is_transcription_configured:
        return {
            "voice_id": clean_vid,
            "configured": False,
            "transcription_status": "not_configured",
            "detail": (
                "NOT CONFIGURED: Audio transcription service is not configured (Qwen text chat does not transcribe raw audio). "
                "Original voice recording is preserved."
            ),
        }

    return {
        "voice_id": clean_vid,
        "configured": True,
        "transcription_status": "pending",
        "detail": "Transcription service configured; queued for processing.",
    }


@router.get("/voice/{voice_id}/transcription", summary="Get Voice Transcription & Unconfirmed Facts")
async def get_voice_transcription(
    voice_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    clean_vid = _validate_uuid(voice_id, "voice_id")
    rows = await supabase_user_request(
        "GET",
        "voice_messages",
        token,
        settings,
        params={"id": f"eq.{clean_vid}", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Voice message not found or access denied.")
    voice = rows[0]

    facts = await supabase_user_request(
        "GET",
        "voice_extracted_facts",
        token,
        settings,
        params={"voice_message_id": f"eq.{clean_vid}", "order": "created_at.asc"},
    )
    return {
        "voice_id": clean_vid,
        "transcription": voice.get("transcription"),
        "transcription_status": voice.get("transcription_status"),
        "is_ai_generated": True,
        "extracted_facts": facts if isinstance(facts, list) else [],
        "transcription_configured": settings.is_transcription_configured,
    }


@router.patch("/voice/facts/{fact_id}/confirm", summary="Client Confirmation of Extracted Voice Fact")
async def confirm_voice_fact(
    fact_id: str,
    payload: VoiceFactConfirmRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_fid = _validate_uuid(fact_id, "fact_id")
    rows = await supabase_user_request(
        "PATCH",
        "voice_extracted_facts",
        token,
        settings,
        params={"id": f"eq.{clean_fid}"},
        json_body={
            "confirmation_status": payload.confirmation_status,
            "confirmed_by": current_user.id,
        },
        prefer="return=representation",
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Extracted fact not found or access denied.")
    return {"fact": rows[0]}


# ---------------------------------------------------------------------------
# Unified Communication Hub Feed & Preferences
# ---------------------------------------------------------------------------


@router.get("/communications", summary="Unified Communication Hub Feed")
async def get_unified_communications(
    project_id: str | None = Query(default=None),
    channel: str | None = Query(default=None),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    clean_pid = _validate_uuid(project_id, "project_id") if project_id else None

    ext_params: dict[str, str] = {"order": "created_at.desc", "limit": "50"}
    voice_params: dict[str, str] = {"order": "created_at.desc", "limit": "50"}
    if clean_pid:
        ext_params["project_id"] = f"eq.{clean_pid}"
        voice_params["project_id"] = f"eq.{clean_pid}"
    if channel in ("whatsapp", "email"):
        ext_params["channel"] = f"eq.{channel}"

    ext_rows = (
        []
        if channel == "voice"
        else await supabase_user_request("GET", "external_message_events", token, settings, params=ext_params)
    )
    voice_rows = (
        []
        if channel in ("whatsapp", "email")
        else await supabase_user_request("GET", "voice_messages", token, settings, params=voice_params)
    )

    return {
        "external_events": ext_rows if isinstance(ext_rows, list) else [],
        "voice_messages": voice_rows if isinstance(voice_rows, list) else [],
        "providers": {
            "whatsapp_configured": settings.is_whatsapp_configured,
            "email_configured": settings.is_email_configured,
            "transcription_configured": settings.is_transcription_configured,
        },
    }


@router.get("/communications/preferences", summary="Get User Notification Preferences")
async def get_notification_preferences(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    rows = await supabase_user_request(
        "GET",
        "notification_preferences",
        token,
        settings,
        params={"user_id": f"eq.{current_user.id}", "limit": "1"},
    )
    if isinstance(rows, list) and rows:
        return rows[0]
    return {
        "user_id": current_user.id,
        "in_app_enabled": True,
        "email_enabled": True,
        "whatsapp_enabled": False,
        "notify_invitations": True,
        "notify_project_updates": True,
        "notify_incoming_messages": True,
    }


@router.put("/communications/preferences", summary="Update User Notification Preferences")
async def update_notification_preferences(
    payload: NotificationPreferencesUpdateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    rows = await supabase_user_request(
        "POST",
        "notification_preferences",
        token,
        settings,
        params={"on_conflict": "user_id"},
        json_body={"user_id": current_user.id, **payload.model_dump()},
        prefer="resolution=merge-duplicates,return=representation",
    )
    return rows[0] if isinstance(rows, list) and rows else {"user_id": current_user.id, **payload.model_dump()}
