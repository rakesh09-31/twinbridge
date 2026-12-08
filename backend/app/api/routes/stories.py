"""Network Stories API (Instagram/WhatsApp Status style, RLS & connection-scoped)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
import httpx

from app.api.routes.domain import _validate_uuid, supabase_user_request
from app.core.auth import get_bearer_token, get_current_user, get_supabase_service_headers
from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser

router = APIRouter(prefix="/stories", tags=["network-stories"])

ALLOWED_STORY_MIME = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "video/mp4": "mp4",
    "video/webm": "webm",
}
MAX_STORY_BYTES = 15 * 1024 * 1024


async def _sign_story_url(path: str, settings: Settings) -> str | None:
    if not path or not settings.effective_secret_key or not settings.is_supabase_configured:
        return None
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            res = await client.post(
                f"{settings.supabase_url}/storage/v1/object/sign/network-stories/{path}",
                headers=get_supabase_service_headers(settings),
                json={"expiresIn": 3600},
            )
        if res.status_code == 200:
            signed_path = res.json().get("signedURL") or res.json().get("signedUrl")
            if signed_path:
                return (
                    signed_path
                    if str(signed_path).startswith("http")
                    else f"{settings.supabase_url}/storage/v1{signed_path}"
                )
    except Exception:
        return None
    return None


@router.get("/network", summary="List Active Network Stories for Authenticated User")
async def list_network_stories(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Return active stories visible to the current user via RLS + view status."""
    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        rows = await supabase_user_request(
            "GET",
            "network_stories",
            token,
            settings,
            params={
                "expires_at": f"gt.{now_iso}",
                "order": "created_at.desc",
                "limit": "50",
            },
        )
    except Exception:
        rows = []

    stories = rows if isinstance(rows, list) else []
    if not stories:
        return {"stories": []}

    story_ids = [str(s["id"]) for s in stories if s.get("id")]
    author_ids = sorted({str(s["author_id"]) for s in stories if s.get("author_id")})

    views_rows = []
    try:
        views_rows = await supabase_user_request(
            "GET",
            "network_story_views",
            token,
            settings,
            params={
                "viewer_id": f"eq.{current_user.id}",
                "story_id": f"in.({','.join(story_ids)})",
            },
        )
    except Exception:
        views_rows = []
    viewed_ids = {str(v["story_id"]) for v in (views_rows if isinstance(views_rows, list) else [])}

    profiles_by_id: dict[str, dict[str, Any]] = {}
    if author_ids and settings.effective_secret_key and settings.is_supabase_configured:
        try:
            async with httpx.AsyncClient(timeout=8.0) as client:
                p_res = await client.get(
                    f"{settings.supabase_url}/rest/v1/profiles",
                    headers=get_supabase_service_headers(settings),
                    params={
                        "id": f"in.({','.join(author_ids)})",
                        "select": "id,full_name,username,avatar_url,primary_skill",
                    },
                )
            if p_res.status_code == 200 and isinstance(p_res.json(), list):
                profiles_by_id = {str(p["id"]): p for p in p_res.json()}
        except Exception:
            pass

    enriched = []
    for s in stories:
        sid = str(s["id"])
        aid = str(s["author_id"])
        prof = profiles_by_id.get(aid, {})
        media_url = await _sign_story_url(str(s.get("media_path") or ""), settings)
        enriched.append(
            {
                **s,
                "viewed_by_me": sid in viewed_ids,
                "media_url": media_url,
                "author": {
                    "id": aid,
                    "full_name": prof.get("full_name") or prof.get("username") or "Member",
                    "username": prof.get("username") or "",
                    "avatar_url": prof.get("avatar_url"),
                    "primary_skill": prof.get("primary_skill") or "",
                },
            }
        )
    return {"stories": enriched}


@router.post("", status_code=status.HTTP_201_CREATED, summary="Create a Network Story")
async def create_network_story(
    caption: str = Form(default=""),
    file: UploadFile | None = File(default=None),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Create a 24-hour story with optional image/video upload to private Storage."""
    clean_caption = caption.strip()[:500]
    media_path: str | None = None
    media_type = "text"

    if file is not None and file.filename:
        ctype = (file.content_type or "").lower()
        if ctype not in ALLOWED_STORY_MIME:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unsupported story media type. Allowed: PNG, JPEG, WEBP, MP4, WEBM.",
            )
        raw_bytes = await file.read()
        if len(raw_bytes) > MAX_STORY_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Story media exceeds 15 MB limit.",
            )
        ext = ALLOWED_STORY_MIME[ctype]
        media_type = "video" if ctype.startswith("video/") else "image"
        media_path = f"{current_user.id}/{uuid.uuid4().hex}.{ext}"

        if settings.is_supabase_configured and settings.effective_secret_key:
            async with httpx.AsyncClient(timeout=20.0) as client:
                up = await client.post(
                    f"{settings.supabase_url}/storage/v1/object/network-stories/{media_path}",
                    headers={
                        **get_supabase_service_headers(settings),
                        "Content-Type": ctype,
                    },
                    content=raw_bytes,
                )
            if up.status_code >= 400:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail="Unable to upload story media.",
                )

    if not clean_caption and not media_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide a caption or upload an image/video for your story.",
        )

    created = await supabase_user_request(
        "POST",
        "network_stories",
        token,
        settings,
        json_body={
            "author_id": current_user.id,
            "caption": clean_caption,
            "media_path": media_path,
            "media_type": media_type,
        },
        prefer="return=representation",
    )
    story = created[0] if isinstance(created, list) and created else {}
    return {"story": story}


@router.post("/{story_id}/view", summary="Record a Story View")
async def mark_story_viewed(
    story_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(story_id, "story_id")
    await supabase_user_request(
        "POST",
        "network_story_views",
        token,
        settings,
        params={"on_conflict": "story_id,viewer_id"},
        json_body={"story_id": clean_id, "viewer_id": current_user.id},
        prefer="resolution=merge-duplicates,return=minimal",
    )
    return {"viewed": True, "story_id": clean_id}
