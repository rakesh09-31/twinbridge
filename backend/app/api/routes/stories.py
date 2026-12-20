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


async def _is_media_referenced_by_highlights(
    media_path: str,
    token: str,
    settings: Settings,
) -> bool:
    """Return True if a media object is still preserved inside any Story Highlight."""
    if not media_path:
        return False
    try:
        rows = await supabase_user_request(
            "GET",
            "story_highlight_items",
            token,
            settings,
            params={"media_path": f"eq.{media_path}", "select": "id", "limit": "1"},
        )
        return isinstance(rows, list) and len(rows) > 0
    except Exception:
        return False


async def _delete_story_storage_object(media_path: str, settings: Settings) -> None:
    if not media_path or not settings.is_supabase_configured or not settings.effective_secret_key:
        return
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            await client.delete(
                f"{settings.supabase_url}/storage/v1/object/network-stories/{media_path}",
                headers=get_supabase_service_headers(settings),
            )
    except Exception:
        pass


@router.delete("/{story_id}", summary="Delete Own Network Story")
async def delete_network_story(
    story_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Delete a story strictly owned by the authenticated user and clean up unreferenced media."""
    clean_id = _validate_uuid(story_id, "story_id")
    rows = await supabase_user_request(
        "GET",
        "network_stories",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "select": "id,author_id,media_path", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Story not found.",
        )
    story = rows[0]
    if str(story.get("author_id") or "") != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete your own stories.",
        )

    await supabase_user_request(
        "DELETE",
        "network_stories",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "author_id": f"eq.{current_user.id}"},
        prefer="return=minimal",
    )

    media_path = str(story.get("media_path") or "")
    if media_path and not await _is_media_referenced_by_highlights(media_path, token, settings):
        await _delete_story_storage_object(media_path, settings)

    return {"deleted": True, "story_id": clean_id}


@router.get("/highlights", summary="List Authenticated User's Story Highlights")
async def list_story_highlights(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Return all Highlight collections owned by the current user with signed media URLs."""
    try:
        collections_raw = await supabase_user_request(
            "GET",
            "story_highlights",
            token,
            settings,
            params={"owner_id": f"eq.{current_user.id}", "order": "updated_at.desc"},
        )
    except Exception:
        return {"highlights": []}

    collections = collections_raw if isinstance(collections_raw, list) else []
    if not collections:
        return {"highlights": []}

    hids = [str(h["id"]) for h in collections if h.get("id")]
    items_by_hid: dict[str, list[dict[str, Any]]] = {hid: [] for hid in hids}
    try:
        items_raw = await supabase_user_request(
            "GET",
            "story_highlight_items",
            token,
            settings,
            params={
                "highlight_id": f"in.({','.join(hids)})",
                "order": "original_created_at.asc",
            },
        )
        for item in (items_raw if isinstance(items_raw, list) else []):
            hid = str(item.get("highlight_id") or "")
            if hid in items_by_hid:
                media_url = await _sign_story_url(str(item.get("media_path") or ""), settings)
                items_by_hid[hid].append({**item, "media_url": media_url})
    except Exception:
        pass

    result = []
    for h in collections:
        hid = str(h["id"])
        items = items_by_hid.get(hid, [])
        cover_url = h.get("cover_url") or next(
            (i.get("media_url") for i in items if i.get("media_url") and i.get("media_type") == "image"),
            None,
        )
        result.append({**h, "cover_url": cover_url, "items": items})
    return {"highlights": result}


@router.post("/highlights", status_code=status.HTTP_201_CREATED, summary="Create Story Highlight Collection")
async def create_story_highlight(
    title: str = Form(...),
    story_id: str | None = Form(default=None),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Create a Highlight collection owned by the current user, optionally adding an initial owned story."""
    clean_title = title.strip()[:60]
    if not clean_title:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Highlight title is required.")

    created = await supabase_user_request(
        "POST",
        "story_highlights",
        token,
        settings,
        json_body={"owner_id": current_user.id, "title": clean_title},
        prefer="return=representation",
    )
    highlight = created[0] if isinstance(created, list) and created else {}
    if not highlight.get("id"):
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Unable to create highlight.")

    added_item = None
    if story_id:
        clean_sid = _validate_uuid(story_id, "story_id")
        added_item = await _copy_story_to_highlight(
            highlight_id=str(highlight["id"]),
            story_id=clean_sid,
            current_user=current_user,
            token=token,
            settings=settings,
        )

    return {"highlight": {**highlight, "items": [added_item] if added_item else []}}


async def _copy_story_to_highlight(
    *,
    highlight_id: str,
    story_id: str,
    current_user: AuthenticatedUser,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    rows = await supabase_user_request(
        "GET",
        "network_stories",
        token,
        settings,
        params={"id": f"eq.{story_id}", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Story not found.")
    story = rows[0]
    if str(story.get("author_id") or "") != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only highlight your own stories.",
        )

    inserted = await supabase_user_request(
        "POST",
        "story_highlight_items",
        token,
        settings,
        json_body={
            "highlight_id": highlight_id,
            "story_id": story_id,
            "caption": str(story.get("caption") or ""),
            "media_path": story.get("media_path"),
            "media_type": str(story.get("media_type") or "text"),
            "original_created_at": story.get("created_at") or datetime.now(timezone.utc).isoformat(),
        },
        prefer="return=representation",
    )
    item = inserted[0] if isinstance(inserted, list) and inserted else {}
    media_url = await _sign_story_url(str(item.get("media_path") or ""), settings)
    return {**item, "media_url": media_url}


@router.post("/highlights/{highlight_id}/items", status_code=status.HTTP_201_CREATED, summary="Add Story to Highlight")
async def add_story_to_highlight(
    highlight_id: str,
    story_id: str = Form(...),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_hid = _validate_uuid(highlight_id, "highlight_id")
    clean_sid = _validate_uuid(story_id, "story_id")

    h_rows = await supabase_user_request(
        "GET",
        "story_highlights",
        token,
        settings,
        params={"id": f"eq.{clean_hid}", "owner_id": f"eq.{current_user.id}", "limit": "1"},
    )
    if not isinstance(h_rows, list) or not h_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Highlight collection not found.")

    item = await _copy_story_to_highlight(
        highlight_id=clean_hid,
        story_id=clean_sid,
        current_user=current_user,
        token=token,
        settings=settings,
    )
    return {"item": item}


@router.delete("/highlights/{highlight_id}/items/{item_id}", summary="Remove Story from Highlight")
async def remove_story_from_highlight(
    highlight_id: str,
    item_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_hid = _validate_uuid(highlight_id, "highlight_id")
    clean_iid = _validate_uuid(item_id, "item_id")

    h_rows = await supabase_user_request(
        "GET",
        "story_highlights",
        token,
        settings,
        params={"id": f"eq.{clean_hid}", "owner_id": f"eq.{current_user.id}", "limit": "1"},
    )
    if not isinstance(h_rows, list) or not h_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Highlight collection not found.")

    await supabase_user_request(
        "DELETE",
        "story_highlight_items",
        token,
        settings,
        params={"id": f"eq.{clean_iid}", "highlight_id": f"eq.{clean_hid}"},
        prefer="return=minimal",
    )
    return {"deleted": True, "item_id": clean_iid}


@router.delete("/highlights/{highlight_id}", summary="Delete Highlight Collection")
async def delete_story_highlight(
    highlight_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_hid = _validate_uuid(highlight_id, "highlight_id")
    await supabase_user_request(
        "DELETE",
        "story_highlights",
        token,
        settings,
        params={"id": f"eq.{clean_hid}", "owner_id": f"eq.{current_user.id}"},
        prefer="return=minimal",
    )
    return {"deleted": True, "highlight_id": clean_hid}
