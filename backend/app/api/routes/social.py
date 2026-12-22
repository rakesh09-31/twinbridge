"""Social Network API: Follows, Work Experience, Posts (Likes/Comments) & Work Videos."""

from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, status
import httpx
from pydantic import BaseModel, ConfigDict, Field

from app.api.routes.domain import _validate_uuid, supabase_user_request
from app.core.auth import get_bearer_token, get_current_user, get_supabase_service_headers
from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser
from app.services.notification_engine import create_in_app_notification_service

router = APIRouter(prefix="/social", tags=["social-network"])


def _validate_safe_https_url(url: str | None) -> str | None:
    if not url:
        return None
    cleaned = url.strip()
    if not cleaned:
        return None
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("https", "http") or not parsed.netloc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only valid http(s) URLs are allowed.",
        )
    return cleaned


async def _fetch_public_profiles(ids: list[str], settings: Settings) -> dict[str, dict[str, Any]]:
    unique_ids = sorted({i for i in ids if i})
    if not unique_ids or not settings.is_supabase_configured or not settings.effective_secret_key:
        return {}
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(
                f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
                headers=get_supabase_service_headers(settings),
                params={
                    "id": f"in.({','.join(unique_ids)})",
                    "select": "id,full_name,username,avatar_url,primary_skill,role",
                },
            )
        if resp.status_code == 200 and isinstance(resp.json(), list):
            return {str(p["id"]): p for p in resp.json() if p.get("id")}
    except Exception:
        pass
    return {}


async def _safe_list(table: str, token: str, settings: Settings, params: dict[str, str]) -> list[dict[str, Any]]:
    try:
        rows = await supabase_user_request("GET", table, token, settings, params=params)
        return rows if isinstance(rows, list) else []
    except Exception:
        return []


class WorkExperienceCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    company: str = Field(..., min_length=1, max_length=120)
    role_title: str = Field(..., min_length=1, max_length=120)
    employment_type: str = Field(default="Full-time", max_length=40)
    start_date: str | None = Field(default=None, max_length=40)
    end_date: str | None = Field(default=None, max_length=40)
    is_current: bool = False
    responsibilities: str = Field(default="", max_length=2000)
    achievements: str = Field(default="", max_length=2000)
    skills: list[str] = Field(default_factory=list, max_length=20)


class PostCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    post_type: str = Field(default="update", pattern="^(update|project|achievement|showcase)$")
    title: str = Field(default="", max_length=160)
    content: str = Field(..., min_length=1, max_length=3000)
    media_url: str | None = Field(default=None, max_length=500)
    media_type: str = Field(default="text", pattern="^(text|image|video)$")
    related_project_title: str | None = Field(default=None, max_length=160)


class CommentCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str = Field(..., min_length=1, max_length=1000)


class VideoCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(..., min_length=1, max_length=140)
    description: str = Field(default="", max_length=2000)
    category: str = Field(default="Project Demo", max_length=60)
    video_url: str = Field(..., min_length=1, max_length=500)
    thumbnail_url: str | None = Field(default=None, max_length=500)
    duration_seconds: int | None = Field(default=None, ge=0, le=36000)


# ============================================================================
# Follows & Profile Stats
# ============================================================================

@router.post("/follow/{target_user_id}", summary="Follow a Member")
async def follow_user(
    target_user_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    target_id = _validate_uuid(target_user_id, "target_user_id")
    if target_id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot follow yourself.",
        )

    await supabase_user_request(
        "POST",
        "user_follows",
        token,
        settings,
        params={"on_conflict": "follower_id,following_id"},
        json_body={"follower_id": current_user.id, "following_id": target_id},
        prefer="resolution=merge-duplicates,return=minimal",
    )
    followers = await _safe_list(
        "user_follows", token, settings, {"following_id": f"eq.{target_id}", "select": "id"}
    )
    return {"following": True, "target_user_id": target_id, "followers_count": len(followers)}


@router.delete("/follow/{target_user_id}", summary="Unfollow a Member")
async def unfollow_user(
    target_user_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    target_id = _validate_uuid(target_user_id, "target_user_id")
    await supabase_user_request(
        "DELETE",
        "user_follows",
        token,
        settings,
        params={"follower_id": f"eq.{current_user.id}", "following_id": f"eq.{target_id}"},
        prefer="return=minimal",
    )
    followers = await _safe_list(
        "user_follows", token, settings, {"following_id": f"eq.{target_id}", "select": "id"}
    )
    return {"following": False, "target_user_id": target_id, "followers_count": len(followers)}


async def _get_accepted_connection_ids(target_user_id: str, settings: Settings) -> list[str]:
    """Return deduplicated user IDs mutually connected to target_user_id via accepted project memberships.

    Excludes internal DM containers (category='direct_message'), pending/declined memberships, and self.
    Works directly against the live canonical project_members/projects schema.
    """
    if not settings.is_supabase_configured or not settings.effective_secret_key:
        return []

    base = settings.supabase_url.rstrip("/")
    headers = get_supabase_service_headers(settings)
    connected: set[str] = set()
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            # Case 1: target_user_id is a Client owning real projects -> include accepted freelancers
            owned_resp = await client.get(
                f"{base}/rest/v1/projects",
                headers=headers,
                params={
                    "client_id": f"eq.{target_user_id}",
                    "category": "neq.direct_message",
                    "select": "id",
                },
            )
            owned_pids = [
                str(p["id"])
                for p in (owned_resp.json() if owned_resp.status_code == 200 and isinstance(owned_resp.json(), list) else [])
                if p.get("id")
            ]
            if owned_pids:
                pm_resp = await client.get(
                    f"{base}/rest/v1/project_members",
                    headers=headers,
                    params={
                        "project_id": f"in.({','.join(owned_pids)})",
                        "invitation_status": "eq.accepted",
                        "select": "user_id",
                    },
                )
                if pm_resp.status_code == 200 and isinstance(pm_resp.json(), list):
                    for r in pm_resp.json():
                        uid = str(r.get("user_id") or "")
                        if uid and uid != target_user_id:
                            connected.add(uid)

            # Case 2: target_user_id is an accepted Freelancer on client projects -> include project owners
            my_pm_resp = await client.get(
                f"{base}/rest/v1/project_members",
                headers=headers,
                params={
                    "user_id": f"eq.{target_user_id}",
                    "invitation_status": "eq.accepted",
                    "select": "project_id",
                },
            )
            joined_pids = [
                str(r["project_id"])
                for r in (my_pm_resp.json() if my_pm_resp.status_code == 200 and isinstance(my_pm_resp.json(), list) else [])
                if r.get("project_id")
            ]
            if joined_pids:
                proj_resp = await client.get(
                    f"{base}/rest/v1/projects",
                    headers=headers,
                    params={
                        "id": f"in.({','.join(joined_pids)})",
                        "category": "neq.direct_message",
                        "select": "client_id",
                    },
                )
                if proj_resp.status_code == 200 and isinstance(proj_resp.json(), list):
                    for p in proj_resp.json():
                        cid = str(p.get("client_id") or "")
                        if cid and cid != target_user_id:
                            connected.add(cid)
    except Exception:
        pass

    return sorted(connected)


@router.get("/profiles/{user_id}/stats", summary="Get Social Profile Counts & Follow State")
async def get_social_profile_stats(
    user_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(user_id, "user_id")
    followers = await _safe_list(
        "user_follows", token, settings, {"following_id": f"eq.{clean_id}", "select": "follower_id"}
    )
    following = await _safe_list(
        "user_follows", token, settings, {"follower_id": f"eq.{clean_id}", "select": "following_id"}
    )
    mutual_ids = await _get_accepted_connection_ids(clean_id, settings)
    follower_ids = {str(f.get("follower_id")) for f in followers if f.get("follower_id")} | set(mutual_ids)
    following_ids = {str(f.get("following_id")) for f in following if f.get("following_id")} | set(mutual_ids)
    follower_ids.discard(clean_id)
    following_ids.discard(clean_id)

    posts = await _safe_list(
        "freelancer_posts", token, settings, {"author_id": f"eq.{clean_id}", "select": "id"}
    )
    videos = await _safe_list(
        "freelancer_videos", token, settings, {"freelancer_id": f"eq.{clean_id}", "select": "id"}
    )
    experience = await _safe_list(
        "freelancer_work_experience", token, settings, {"freelancer_id": f"eq.{clean_id}", "select": "id"}
    )
    is_following = current_user.id in follower_ids
    return {
        "user_id": clean_id,
        "followers_count": len(follower_ids),
        "following_count": len(following_ids),
        "posts_count": len(posts),
        "videos_count": len(videos),
        "experience_count": len(experience),
        "is_following": is_following,
    }


@router.get("/profiles/{user_id}/followers", summary="List Profile Followers")
async def list_profile_followers(
    user_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    clean_id = _validate_uuid(user_id, "user_id")
    rows = await _safe_list(
        "user_follows",
        token,
        settings,
        {"following_id": f"eq.{clean_id}", "select": "follower_id,created_at", "order": "created_at.desc"},
    )
    follow_ids = [str(r["follower_id"]) for r in rows if r.get("follower_id")]
    mutual_ids = await _get_accepted_connection_ids(clean_id, settings)
    ids: list[str] = []
    seen: set[str] = {clean_id}
    for uid in follow_ids + mutual_ids:
        if uid and uid not in seen:
            seen.add(uid)
            ids.append(uid)
    profs = await _fetch_public_profiles(ids, settings)
    items = [
        {
            "id": uid,
            "full_name": profs.get(uid, {}).get("full_name") or profs.get(uid, {}).get("username") or "Member",
            "username": profs.get(uid, {}).get("username") or uid[:8],
            "avatar_url": profs.get(uid, {}).get("avatar_url"),
            "primary_skill": profs.get(uid, {}).get("primary_skill") or "",
            "role": profs.get(uid, {}).get("role") or "freelancer",
        }
        for uid in ids
    ]
    return {"users": items}


@router.get("/profiles/{user_id}/following", summary="List Profiles Followed by User")
async def list_profile_following(
    user_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    clean_id = _validate_uuid(user_id, "user_id")
    rows = await _safe_list(
        "user_follows",
        token,
        settings,
        {"follower_id": f"eq.{clean_id}", "select": "following_id,created_at", "order": "created_at.desc"},
    )
    follow_ids = [str(r["following_id"]) for r in rows if r.get("following_id")]
    mutual_ids = await _get_accepted_connection_ids(clean_id, settings)
    ids: list[str] = []
    seen: set[str] = {clean_id}
    for uid in follow_ids + mutual_ids:
        if uid and uid not in seen:
            seen.add(uid)
            ids.append(uid)
    profs = await _fetch_public_profiles(ids, settings)
    items = [
        {
            "id": uid,
            "full_name": profs.get(uid, {}).get("full_name") or profs.get(uid, {}).get("username") or "Member",
            "username": profs.get(uid, {}).get("username") or uid[:8],
            "avatar_url": profs.get(uid, {}).get("avatar_url"),
            "primary_skill": profs.get(uid, {}).get("primary_skill") or "",
            "role": profs.get(uid, {}).get("role") or "freelancer",
        }
        for uid in ids
    ]
    return {"users": items}


# ============================================================================
# Work Experience
# ============================================================================

@router.get("/profiles/{user_id}/experience", summary="List Freelancer Work Experience")
async def list_work_experience(
    user_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    clean_id = _validate_uuid(user_id, "user_id")
    rows = await _safe_list(
        "freelancer_work_experience",
        token,
        settings,
        {"freelancer_id": f"eq.{clean_id}", "order": "created_at.desc"},
    )
    return {"experience": rows}


@router.post("/experience", status_code=status.HTTP_201_CREATED, summary="Add Own Work Experience")
async def create_work_experience(
    payload: WorkExperienceCreateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    body = {**payload.model_dump(), "freelancer_id": current_user.id}
    created = await supabase_user_request(
        "POST",
        "freelancer_work_experience",
        token,
        settings,
        json_body=body,
        prefer="return=representation",
    )
    return {"item": created[0] if isinstance(created, list) and created else body}


@router.delete("/experience/{exp_id}", summary="Delete Own Work Experience")
async def delete_work_experience(
    exp_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(exp_id, "exp_id")
    await supabase_user_request(
        "DELETE",
        "freelancer_work_experience",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "freelancer_id": f"eq.{current_user.id}"},
        prefer="return=minimal",
    )
    return {"deleted": True, "id": clean_id}


# ============================================================================
# Professional Posts, Likes & Comments
# ============================================================================

@router.get("/profiles/{user_id}/posts", summary="List Freelancer Posts with Likes & Comments")
async def list_profile_posts(
    user_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(user_id, "user_id")
    posts = await _safe_list(
        "freelancer_posts",
        token,
        settings,
        {"author_id": f"eq.{clean_id}", "order": "created_at.desc", "limit": "50"},
    )
    if not posts:
        return {"posts": []}

    pids = [str(p["id"]) for p in posts if p.get("id")]
    likes_raw = await _safe_list(
        "freelancer_post_likes",
        token,
        settings,
        {"post_id": f"in.({','.join(pids)})", "select": "post_id,user_id"},
    )
    comments_raw = await _safe_list(
        "freelancer_post_comments",
        token,
        settings,
        {"post_id": f"in.({','.join(pids)})", "order": "created_at.asc"},
    )
    comment_author_ids = [str(c.get("author_id") or "") for c in comments_raw]
    profs = await _fetch_public_profiles(comment_author_ids, settings)

    likes_by_post: dict[str, list[str]] = {}
    for lk in likes_raw:
        pid = str(lk.get("post_id") or "")
        uid = str(lk.get("user_id") or "")
        if pid and uid:
            likes_by_post.setdefault(pid, []).append(uid)

    comments_by_post: dict[str, list[dict[str, Any]]] = {}
    for cm in comments_raw:
        pid = str(cm.get("post_id") or "")
        aid = str(cm.get("author_id") or "")
        p = profs.get(aid, {})
        comments_by_post.setdefault(pid, []).append(
            {
                **cm,
                "author_name": p.get("full_name") or p.get("username") or "Member",
                "author_username": p.get("username") or "",
                "author_avatar_url": p.get("avatar_url"),
            }
        )

    enriched = []
    for post in posts:
        pid = str(post["id"])
        likers = likes_by_post.get(pid, [])
        enriched.append(
            {
                **post,
                "likes_count": len(likers),
                "liked_by_me": current_user.id in likers,
                "comments": comments_by_post.get(pid, []),
            }
        )
    return {"posts": enriched}


@router.post("/posts", status_code=status.HTTP_201_CREATED, summary="Create Professional Post")
async def create_social_post(
    payload: PostCreateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    safe_media = _validate_safe_https_url(payload.media_url)
    body = {
        **payload.model_dump(),
        "media_url": safe_media,
        "author_id": current_user.id,
    }
    created = await supabase_user_request(
        "POST",
        "freelancer_posts",
        token,
        settings,
        json_body=body,
        prefer="return=representation",
    )
    post = created[0] if isinstance(created, list) and created else body
    return {"post": {**post, "likes_count": 0, "liked_by_me": False, "comments": []}}


@router.delete("/posts/{post_id}", summary="Delete Own Post")
async def delete_social_post(
    post_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(post_id, "post_id")
    rows = await _safe_list(
        "freelancer_posts", token, settings, {"id": f"eq.{clean_id}", "select": "id,author_id", "limit": "1"}
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
    if str(rows[0].get("author_id") or "") != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only delete your own posts.")
    await supabase_user_request(
        "DELETE",
        "freelancer_posts",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "author_id": f"eq.{current_user.id}"},
        prefer="return=minimal",
    )
    return {"deleted": True, "id": clean_id}


@router.post("/posts/{post_id}/like", summary="Toggle Like on a Post")
async def toggle_post_like(
    post_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(post_id, "post_id")
    existing = await _safe_list(
        "freelancer_post_likes",
        token,
        settings,
        {"post_id": f"eq.{clean_id}", "user_id": f"eq.{current_user.id}", "select": "post_id"},
    )
    if existing:
        await supabase_user_request(
            "DELETE",
            "freelancer_post_likes",
            token,
            settings,
            params={"post_id": f"eq.{clean_id}", "user_id": f"eq.{current_user.id}"},
            prefer="return=minimal",
        )
        liked = False
    else:
        await supabase_user_request(
            "POST",
            "freelancer_post_likes",
            token,
            settings,
            json_body={"post_id": clean_id, "user_id": current_user.id},
            prefer="return=minimal",
        )
        liked = True
        # Create an idempotent like notification for the post owner (never self-notify)
        try:
            post_rows = await _safe_list(
                "freelancer_posts",
                token,
                settings,
                {"id": f"eq.{clean_id}", "select": "id,author_id,title,content", "limit": "1"},
            )
            if post_rows:
                post = post_rows[0]
                owner_id = str(post.get("author_id") or "")
                if owner_id and owner_id != current_user.id:
                    owners = await _fetch_public_profiles([owner_id], settings)
                    owner_username = (owners.get(owner_id) or {}).get("username") or ""
                    liker_name = current_user.full_name or current_user.username or "Someone"
                    preview = str(post.get("title") or post.get("content") or "your post")[:140]
                    await create_in_app_notification_service(
                        settings=settings,
                        recipient_user_id=owner_id,
                        event_type="post_liked",
                        category="project",
                        title=f"{liker_name} liked your post",
                        message=preview,
                        action_url=f"/app/freelancers/{owner_username}" if owner_username else "/app/notifications",
                        idempotency_key=f"like:{clean_id}:{current_user.id}",
                        entity_type="post",
                        entity_id=clean_id,
                        metadata={
                            "sender_id": current_user.id,
                            "sender_name": liker_name,
                            "sender_username": current_user.username,
                            "sender_avatar_url": getattr(current_user, "avatar_url", None),
                            "post_id": clean_id,
                        },
                    )
        except Exception:
            pass

    all_likes = await _safe_list(
        "freelancer_post_likes", token, settings, {"post_id": f"eq.{clean_id}", "select": "user_id"}
    )
    return {"liked": liked, "likes_count": len(all_likes)}


@router.post("/posts/{post_id}/comments", status_code=status.HTTP_201_CREATED, summary="Add Comment to Post")
async def add_post_comment(
    post_id: str,
    payload: CommentCreateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(post_id, "post_id")
    created = await supabase_user_request(
        "POST",
        "freelancer_post_comments",
        token,
        settings,
        json_body={
            "post_id": clean_id,
            "author_id": current_user.id,
            "content": payload.content.strip(),
        },
        prefer="return=representation",
    )
    row = created[0] if isinstance(created, list) and created else {}
    return {
        "comment": {
            **row,
            "author_name": current_user.username,
            "author_username": current_user.username,
            "author_avatar_url": None,
        }
    }


# ============================================================================
# Professional Work Videos
# ============================================================================

@router.get("/profiles/{user_id}/videos", summary="List Freelancer Work Videos")
async def list_profile_videos(
    user_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    clean_id = _validate_uuid(user_id, "user_id")
    rows = await _safe_list(
        "freelancer_videos",
        token,
        settings,
        {"freelancer_id": f"eq.{clean_id}", "order": "created_at.desc", "limit": "50"},
    )
    return {"videos": rows}


@router.post("/videos", status_code=status.HTTP_201_CREATED, summary="Add Professional Work Video")
async def create_profile_video(
    payload: VideoCreateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    safe_video = _validate_safe_https_url(payload.video_url)
    safe_thumb = _validate_safe_https_url(payload.thumbnail_url)
    body = {
        **payload.model_dump(),
        "video_url": safe_video,
        "thumbnail_url": safe_thumb,
        "freelancer_id": current_user.id,
    }
    created = await supabase_user_request(
        "POST",
        "freelancer_videos",
        token,
        settings,
        json_body=body,
        prefer="return=representation",
    )
    return {"video": created[0] if isinstance(created, list) and created else body}


@router.delete("/videos/{video_id}", summary="Delete Own Work Video")
async def delete_profile_video(
    video_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(video_id, "video_id")
    await supabase_user_request(
        "DELETE",
        "freelancer_videos",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "freelancer_id": f"eq.{current_user.id}"},
        prefer="return=minimal",
    )
    return {"deleted": True, "id": clean_id}
