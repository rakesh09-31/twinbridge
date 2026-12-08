"""Phase 11: Unified Notification Center, Preferences & Delivery Status API routes."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.routes.domain import _validate_uuid, supabase_user_request
from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser
from app.schemas.phase11 import NotificationPreferencesPayload
from app.services.notification_engine import get_user_preferences

router = APIRouter(prefix="/notifications", tags=["phase11-notifications"])


@router.get("")
async def list_user_notifications(
    category: str | None = Query(default=None),
    unread_only: bool = Query(default=False),
    limit: int = Query(default=30, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """List paginated notifications belonging exclusively to the authenticated user."""
    params: dict[str, str] = {
        "user_id": f"eq.{current_user.id}",
        "order": "created_at.desc",
        "limit": str(limit),
        "offset": str(offset),
    }
    if category and category != "all":
        params["category"] = f"eq.{category}"
    if unread_only:
        params["is_read"] = "eq.false"

    rows = await supabase_user_request("GET", "notifications", token, settings, params=params)
    items = rows if isinstance(rows, list) else []
    return {
        "notifications": items,
        "count": len(items),
        "limit": limit,
        "offset": offset,
    }


@router.get("/unread-count")
async def get_unread_notification_count(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, int]:
    rows = await supabase_user_request(
        "GET",
        "notifications",
        token,
        settings,
        params={
            "user_id": f"eq.{current_user.id}",
            "is_read": "eq.false",
            "select": "id",
        },
    )
    return {"unread_count": len(rows) if isinstance(rows, list) else 0}


@router.patch("/{notification_id}/read")
async def mark_single_notification_read(
    notification_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(notification_id, "notification_id")
    rows = await supabase_user_request(
        "PATCH",
        "notifications",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "user_id": f"eq.{current_user.id}"},
        json_body={"is_read": True, "delivery_status": "read"},
        prefer="return=representation",
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification not found or access denied.",
        )
    return {"notification": rows[0]}


@router.post("/mark-all-read")
async def mark_all_notifications_read(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    rows = await supabase_user_request(
        "PATCH",
        "notifications",
        token,
        settings,
        params={"user_id": f"eq.{current_user.id}", "is_read": "eq.false"},
        json_body={"is_read": True, "delivery_status": "read"},
        prefer="return=representation",
    )
    return {"updated_count": len(rows) if isinstance(rows, list) else 0}


@router.delete("/{notification_id}")
async def delete_single_notification(
    notification_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(notification_id, "notification_id")
    await supabase_user_request(
        "DELETE",
        "notifications",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "user_id": f"eq.{current_user.id}"},
    )
    return {"deleted": True, "notification_id": clean_id}


@router.get("/preferences")
async def read_notification_preferences(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    prefs = await get_user_preferences(current_user.id, token, settings)
    return {"preferences": prefs}


@router.put("/preferences")
async def save_notification_preferences(
    payload: NotificationPreferencesPayload,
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
    saved = rows[0] if isinstance(rows, list) and rows else {"user_id": current_user.id, **payload.model_dump()}
    return {"preferences": saved}


@router.get("/delivery-status")
async def get_notification_delivery_status(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Report external notification provider configuration & recent user delivery logs."""
    try:
        logs = await supabase_user_request(
            "GET",
            "notification_delivery_logs",
            token,
            settings,
            params={
                "recipient_user_id": f"eq.{current_user.id}",
                "order": "created_at.desc",
                "limit": "20",
            },
        )
    except Exception:
        logs = []

    return {
        "providers": {
            "in_app": {"configured": True, "status": "active"},
            "email": {
                "configured": settings.is_email_configured,
                "provider": "resend",
                "status": "configured" if settings.is_email_configured else "not_configured",
            },
            "whatsapp": {
                "configured": settings.is_whatsapp_configured,
                "provider": "meta_whatsapp",
                "status": "configured" if settings.is_whatsapp_configured else "not_configured",
            },
        },
        "recent_logs": logs if isinstance(logs, list) else [],
    }
