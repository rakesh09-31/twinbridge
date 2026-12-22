import re
from time import time
from typing import Any
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
import httpx

from app.core.auth import get_bearer_token, get_current_user, get_supabase_service_headers, require_role
from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser
from app.schemas.domain import (
    ApprovalCreateRequest,
    ApprovalDecisionRequest,
    AttachmentMetadataRequest,
    ClientAiTwinUpsertRequest,
    ClientProfileUpsertRequest,
    ConversationCreateRequest,
    FreelancerAiAssistantUpsertRequest,
    FreelancerSkillCreateRequest,
    FreelancerSkillUpdateRequest,
    MessageCreateRequest,
    PortfolioItemCreateRequest,
    PortfolioItemUpdateRequest,
    ProjectCreateRequest,
    ProjectInvitationCreateRequest,
    ProjectInvitationRespondRequest,
    ProjectMemberCreateRequest,
    ProjectUpdateRequest,
    RequirementCreateRequest,
    SignedUrlRequest,
    StorageDeleteRequest,
    SuggestionCreateRequest,
    VoiceMessageMetadataRequest,
)

router = APIRouter(tags=["domain"])

ALLOWED_PHASE3_BUCKETS = {"profile-avatars", "project-attachments", "portfolio-media"}
BUCKET_LIMITS_BYTES = {
    "profile-avatars": 5 * 1024 * 1024,
    "project-attachments": 25 * 1024 * 1024,
    "portfolio-media": 50 * 1024 * 1024,
}
BUCKET_ALLOWED_MIME = {
    "profile-avatars": {"image/png", "image/jpeg", "image/webp"},
    "portfolio-media": {"image/png", "image/jpeg", "image/webp", "video/mp4", "application/pdf"},
}


def _sanitize_filename(filename: str) -> str:
    base = filename.strip().split("/")[-1].split("\\")[-1]
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", base).lstrip(".")
    return cleaned[:120] or "upload.bin"


def _validate_uuid(value: str, label: str = "ID") -> str:
    try:
        return str(UUID(value))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Invalid {label} format.",
        ) from exc


def _validate_safe_storage_path(path: str) -> str:
    cleaned = path.strip().lstrip("/")
    if not cleaned or ".." in cleaned.split("/") or cleaned.startswith("."):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid storage object path.",
        )
    return cleaned


async def supabase_user_request(
    method: str,
    table: str,
    token: str,
    settings: Settings,
    params: dict[str, str] | None = None,
    json_body: dict[str, Any] | list[dict[str, Any]] | None = None,
    prefer: str | None = None,
) -> Any:
    """Execute a Supabase PostgREST call strictly scoped by the caller's Bearer token (RLS enforced)."""
    if not settings.is_supabase_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase is not configured on the backend.",
        )

    headers = {
        "Authorization": f"Bearer {token}",
        "apikey": settings.supabase_publishable_key,
    }
    if prefer:
        headers["Prefer"] = prefer

    url = f"{settings.supabase_url.rstrip('/')}/rest/v1/{table}"
    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            resp = await client.request(method, url, params=params, json=json_body, headers=headers)
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Supabase request failed: {exc}",
            ) from exc

    if resp.status_code in (401, 403):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized by Supabase RLS policy for this operation.",
        )
    if resp.status_code >= 400:
        detail = f"Database operation failed (HTTP {resp.status_code})."
        try:
            err = resp.json()
            if isinstance(err, dict) and err.get("message"):
                detail = str(err["message"])
        except ValueError:
            pass
        if "row-level security" in detail.lower() or "permission denied" in detail.lower():
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized by Supabase RLS policy for this operation.",
            )
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)

    return resp.json() if resp.content else []


async def supabase_storage_request(
    method: str,
    path: str,
    token: str,
    settings: Settings,
    *,
    json_body: dict[str, Any] | None = None,
    raw_bytes: bytes | None = None,
    content_type: str | None = None,
    extra_headers: dict[str, str] | None = None,
) -> Any:
    """Execute a Supabase Storage API request strictly using the caller's Bearer token (RLS enforced)."""
    if not settings.is_supabase_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase is not configured on the backend.",
        )

    headers = {
        "Authorization": f"Bearer {token}",
        "apikey": settings.supabase_publishable_key,
    }
    if content_type:
        headers["Content-Type"] = content_type
    if extra_headers:
        headers.update(extra_headers)

    url = f"{settings.supabase_url.rstrip('/')}/storage/v1/{path.lstrip('/')}"
    async with httpx.AsyncClient(timeout=20.0) as client:
        try:
            resp = await client.request(method, url, json=json_body, content=raw_bytes, headers=headers)
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Supabase Storage request failed: {exc}",
            ) from exc

    if resp.status_code in (401, 403):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized by Supabase Storage RLS policy for this operation.",
        )
    if resp.status_code >= 400:
        detail = f"Storage operation failed (HTTP {resp.status_code})."
        try:
            err = resp.json()
            if isinstance(err, dict):
                msg = err.get("message") or err.get("error")
                if msg:
                    detail = str(msg)
                    if "row-level security" in detail.lower() or "unauthorized" in detail.lower():
                        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)
        except ValueError:
            pass
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)

    return resp.json() if resp.content else {}


async def _create_signed_url_for_caller(
    bucket: str,
    object_path: str,
    expires_in: int,
    token: str,
    settings: Settings,
) -> str | None:
    if not object_path:
        return None
    encoded_path = quote(object_path.lstrip("/"), safe="/")
    try:
        res = await supabase_storage_request(
            "POST",
            f"object/sign/{bucket}/{encoded_path}",
            token,
            settings,
            json_body={"expiresIn": expires_in},
        )
    except HTTPException:
        return None
    if isinstance(res, dict):
        signed_rel = res.get("signedURL") or res.get("signedUrl")
        if isinstance(signed_rel, str) and signed_rel:
            if signed_rel.startswith("http://") or signed_rel.startswith("https://"):
                return signed_rel
            base = settings.supabase_url.rstrip("/")
            rel = signed_rel if signed_rel.startswith("/") else f"/{signed_rel}"
            if not rel.startswith("/storage/v1"):
                rel = f"/storage/v1{rel}"
            return f"{base}{rel}"
    return None


async def _enrich_member_public_identities(
    members: list[dict[str, Any]],
    settings: Settings,
) -> list[dict[str, Any]]:
    """Attach non-sensitive username, full_name, and primary_skill ONLY to RLS-returned member rows."""
    if not members or not settings.is_username_login_configured:
        return members

    user_ids = sorted({str(m.get("user_id")) for m in members if m.get("user_id")})
    if not user_ids:
        return members

    id_filter = f"in.({','.join(user_ids)})"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
                params={"id": id_filter, "select": "id,username,full_name,avatar_url,primary_skill"},
                headers=get_supabase_service_headers(settings),
            )
            if resp.status_code != 200:
                return members
            profile_rows = resp.json()
    except httpx.HTTPError:
        return members

    by_id = {str(r.get("id")): r for r in profile_rows if isinstance(r, dict) and r.get("id")}
    enriched: list[dict[str, Any]] = []
    for row in members:
        copy = dict(row)
        prof = by_id.get(str(row.get("user_id")))
        if prof:
            copy["username"] = prof.get("username")
            copy["full_name"] = prof.get("full_name")
            copy["avatar_url"] = prof.get("avatar_url")
            copy["primary_skill"] = prof.get("primary_skill")
        enriched.append(copy)
    return enriched


async def _fetch_client_public_profiles(
    client_ids: list[str],
    settings: Settings,
) -> dict[str, dict[str, Any]]:
    """Batch-fetch non-sensitive public client profiles for authorized project lists."""
    unique_ids = sorted({str(cid) for cid in client_ids if cid})
    if not unique_ids or not settings.is_username_login_configured:
        return {}
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
                params={
                    "id": f"in.({','.join(unique_ids)})",
                    "select": "id,username,full_name,avatar_url,bio,location",
                },
                headers=get_supabase_service_headers(settings),
            )
            if resp.status_code != 200 or not isinstance(resp.json(), list):
                return {}
            return {
                str(r["id"]): {
                    "id": r["id"],
                    "username": r.get("username"),
                    "full_name": r.get("full_name"),
                    "avatar_url": r.get("avatar_url"),
                    "bio": r.get("bio"),
                    "location": r.get("location"),
                }
                for r in resp.json()
                if isinstance(r, dict) and r.get("id")
            }
    except httpx.HTTPError:
        return {}


# ============================================================================
# Client Dashboard & Company Profile
# ============================================================================
@router.get("/client/dashboard", summary="Client Portal Dashboard Summary")
async def get_client_dashboard(
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Return RLS-scoped KPIs, pending invitations, and recent project activity for the logged-in client."""
    projects = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={
            "client_id": f"eq.{current_user.id}",
            "select": "*",
            "order": "created_at.desc",
        },
    )
    project_rows = projects if isinstance(projects, list) else []
    project_ids = [str(p["id"]) for p in project_rows if isinstance(p, dict) and p.get("id")]

    pending_invitations_count = 0
    if project_ids:
        members = await supabase_user_request(
            "GET",
            "project_members",
            token,
            settings,
            params={
                "project_id": f"in.({','.join(project_ids)})",
                "invitation_status": "eq.invited",
                "select": "id",
            },
        )
        if isinstance(members, list):
            pending_invitations_count = len(members)

    activity = await supabase_user_request(
        "GET",
        "activity_logs",
        token,
        settings,
        params={"select": "*", "order": "created_at.desc", "limit": "10"},
    )
    activity_rows = activity if isinstance(activity, list) else []

    return {
        "total_projects": len(project_rows),
        "active_projects": sum(1 for p in project_rows if p.get("status") == "active"),
        "completed_projects": sum(1 for p in project_rows if p.get("status") == "completed"),
        "draft_projects": sum(1 for p in project_rows if p.get("status") == "draft"),
        "pending_invitations_count": pending_invitations_count,
        "recent_projects": project_rows[:5],
        "recent_activity": activity_rows,
    }


@router.get("/client/company-profile", summary="Get Client Company Profile")
async def get_client_company_profile(
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any] | None:
    rows = await supabase_user_request(
        "GET",
        "client_profiles",
        token,
        settings,
        params={"client_id": f"eq.{current_user.id}", "select": "*", "limit": "1"},
    )
    if isinstance(rows, list) and rows:
        return rows[0]
    return None


@router.put("/client/company-profile", summary="Upsert Client Company Profile")
async def upsert_client_company_profile(
    payload: ClientProfileUpsertRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    body = {**payload.model_dump(), "client_id": current_user.id}
    rows = await supabase_user_request(
        "POST",
        "client_profiles",
        token,
        settings,
        params={"on_conflict": "client_id"},
        json_body=body,
        prefer="resolution=merge-duplicates,return=representation",
    )
    return rows[0] if isinstance(rows, list) and rows else rows


# ============================================================================
# Projects CRUD, Details, Invitations & Attachments
# ============================================================================
@router.get("/projects")
async def list_projects(
    status_filter: str | None = Query(default=None, alias="status"),
    search: str | None = Query(default=None, max_length=120),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    """List projects visible to the authenticated user under Supabase RLS."""
    params: dict[str, str] = {"select": "*", "order": "created_at.desc"}
    if current_user.role == "client":
        params["client_id"] = f"eq.{current_user.id}"
    if status_filter:
        params["status"] = f"eq.{status_filter}"
    rows = await supabase_user_request("GET", "projects", token, settings, params=params)
    if not isinstance(rows, list):
        return []

    # Batch-enrich assigned freelancers for client/project cards (avoids N+1 queries)
    pids = [str(p["id"]) for p in rows if isinstance(p, dict) and p.get("id")]
    freelancers_by_proj: dict[str, list[dict[str, Any]]] = {}
    if pids:
        try:
            member_rows = await supabase_user_request(
                "GET",
                "project_members",
                token,
                settings,
                params={"project_id": f"in.({','.join(pids)})", "select": "*"},
            )
            if isinstance(member_rows, list) and member_rows:
                enriched_members = await _enrich_member_public_identities(member_rows, settings)
                for m in enriched_members:
                    pid = str(m.get("project_id") or "")
                    uid = str(m.get("user_id") or "")
                    if pid and uid and m.get("member_role") != "client":
                        freelancers_by_proj.setdefault(pid, []).append(m)
        except HTTPException:
            pass

    enriched_rows: list[dict[str, Any]] = []
    for p in rows:
        pid = str(p.get("id") or "")
        enriched_rows.append({**p, "assigned_freelancers": freelancers_by_proj.get(pid, [])})

    if search and search.strip():
        needle = search.strip().lower()
        enriched_rows = [
            p
            for p in enriched_rows
            if needle in str(p.get("project_title", "")).lower()
            or needle in str(p.get("description", "")).lower()
            or needle in str(p.get("category", "")).lower()
            or any(
                needle in str(f.get("full_name", "")).lower()
                or needle in str(f.get("username", "")).lower()
                for f in p.get("assigned_freelancers", [])
            )
        ]
    return enriched_rows


@router.post("/projects", status_code=status.HTTP_201_CREATED)
async def create_project(
    payload: ProjectCreateRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    """Create a client-owned project, optional initial requirements, and an activity log entry."""
    raw_dump = payload.model_dump(exclude={"initial_requirements"}, exclude_none=True)
    body = {**raw_dump, "client_id": current_user.id}
    created = await supabase_user_request(
        "POST", "projects", token, settings, json_body=body, prefer="return=representation"
    )
    if isinstance(created, list) and created:
        project = created[0]
        project_id = project.get("id")
        if project_id:
            if payload.initial_requirements:
                req_rows = [
                    {
                        "project_id": project_id,
                        "requirement_title": req.requirement_title.strip(),
                        "requirement_description": req.requirement_description.strip(),
                        "priority": req.priority,
                        "confirmation_status": "draft",
                        "created_by": current_user.id,
                    }
                    for req in payload.initial_requirements
                ]
                await supabase_user_request(
                    "POST",
                    "project_requirements",
                    token,
                    settings,
                    json_body=req_rows,
                    prefer="return=representation",
                )
            await supabase_user_request(
                "POST",
                "activity_logs",
                token,
                settings,
                json_body={
                    "project_id": project_id,
                    "user_id": current_user.id,
                    "activity_type": "project_created",
                    "activity_description": f"Project '{payload.project_title}' created ({payload.visibility}).",
                },
            )
    return created


@router.get("/projects/{project_id}", summary="Get Project Details (RLS-Scoped)")
async def get_project_detail(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    clean_id = _validate_uuid(project_id, "project_id")
    rows = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "select": "*", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found or access denied.",
        )

    requirements = await supabase_user_request(
        "GET",
        "project_requirements",
        token,
        settings,
        params={"project_id": f"eq.{clean_id}", "select": "*", "order": "created_at.asc"},
    )
    members = await supabase_user_request(
        "GET",
        "project_members",
        token,
        settings,
        params={"project_id": f"eq.{clean_id}", "select": "*", "order": "created_at.desc"},
    )
    member_list = await _enrich_member_public_identities(members if isinstance(members, list) else [], settings)
    client_profiles = await _fetch_client_public_profiles([str(rows[0].get("client_id") or "")], settings)
    client_profile = client_profiles.get(str(rows[0].get("client_id") or ""))

    return {
        "project": rows[0],
        "requirements": requirements if isinstance(requirements, list) else [],
        "members": member_list,
        "client_profile": client_profile,
    }


@router.patch("/projects/{project_id}", summary="Update Own Project")
async def update_project(
    project_id: str,
    payload: ProjectUpdateRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    clean_id = _validate_uuid(project_id, "project_id")
    update_fields = payload.model_dump(exclude_none=True)
    if not update_fields:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="No project fields provided to update.")

    updated = await supabase_user_request(
        "PATCH",
        "projects",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "client_id": f"eq.{current_user.id}"},
        json_body=update_fields,
        prefer="return=representation",
    )
    if not isinstance(updated, list) or not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found or you do not have permission to update it.",
        )

    await supabase_user_request(
        "POST",
        "activity_logs",
        token,
        settings,
        json_body={
            "project_id": clean_id,
            "user_id": current_user.id,
            "activity_type": "project_updated",
            "activity_description": f"Project '{updated[0].get('project_title', clean_id)}' updated.",
        },
    )
    return updated[0]


@router.delete("/projects/{project_id}", summary="Delete Own Project")
async def delete_project(
    project_id: str,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(project_id, "project_id")
    deleted = await supabase_user_request(
        "DELETE",
        "projects",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "client_id": f"eq.{current_user.id}"},
        prefer="return=representation",
    )
    if not isinstance(deleted, list) or not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found or you do not have permission to delete it.",
        )
    return {"deleted": True, "id": clean_id}


@router.get("/projects/{project_id}/members")
async def list_project_members(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    _ = current_user
    clean_id = _validate_uuid(project_id, "project_id")
    rows = await supabase_user_request(
        "GET", "project_members", token, settings, params={"project_id": f"eq.{clean_id}", "select": "*"}
    )
    return await _enrich_member_public_identities(rows if isinstance(rows, list) else [], settings)


@router.post("/projects/{project_id}/members", status_code=status.HTTP_201_CREATED)
async def add_project_member(
    project_id: str,
    payload: ProjectMemberCreateRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    clean_id = _validate_uuid(project_id, "project_id")
    body = {
        "project_id": clean_id,
        "user_id": payload.user_id,
        "member_role": payload.member_role,
        "invitation_status": "invited",
        "invited_by": current_user.id,
    }
    return await supabase_user_request(
        "POST", "project_members", token, settings, json_body=body, prefer="return=representation"
    )


@router.post("/projects/{project_id}/invitations", status_code=status.HTTP_201_CREATED, summary="Invite Freelancer by Username")
async def invite_freelancer_by_username(
    project_id: str,
    payload: ProjectInvitationCreateRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    """Resolve a freelancer's @username server-side after confirming caller project ownership via RLS."""
    clean_id = _validate_uuid(project_id, "project_id")

    owned = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "client_id": f"eq.{current_user.id}", "select": "id,project_title", "limit": "1"},
    )
    if not isinstance(owned, list) or not owned:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the owning client can invite freelancers to this project.",
        )

    if not settings.is_username_login_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Server-side username lookup requires SUPABASE_SECRET_KEY configuration.",
        )

    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            lookup_resp = await client.get(
                f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
                params={
                    "username": f"eq.{payload.freelancer_username}",
                    "role": "eq.freelancer",
                    "select": "id,username,full_name,primary_skill",
                    "limit": "1",
                },
                headers=get_supabase_service_headers(settings),
            )
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to resolve freelancer username: {exc}",
            ) from exc

    if lookup_resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Unable to look up freelancer account.",
        )

    matches = lookup_resp.json()
    if not isinstance(matches, list) or not matches:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No freelancer account found with username '@{payload.freelancer_username}'.",
        )

    target = matches[0]
    body = {
        "project_id": clean_id,
        "user_id": target["id"],
        "member_role": payload.member_role,
        "invitation_status": "invited",
        "invited_by": current_user.id,
    }
    created = await supabase_user_request(
        "POST", "project_members", token, settings, json_body=body, prefer="return=representation"
    )
    await supabase_user_request(
        "POST",
        "activity_logs",
        token,
        settings,
        json_body={
            "project_id": clean_id,
            "user_id": current_user.id,
            "activity_type": "freelancer_invited",
            "activity_description": f"Invited @{target['username']} to '{owned[0].get('project_title', 'project')}'.",
        },
    )

    row = created[0] if isinstance(created, list) and created else created
    if isinstance(row, dict):
        row["username"] = target.get("username")
        row["full_name"] = target.get("full_name")
        row["primary_skill"] = target.get("primary_skill")
    return row


@router.patch("/projects/{project_id}/invitations/respond", summary="Respond to Project Invitation")
async def respond_to_project_invitation(
    project_id: str,
    payload: ProjectInvitationRespondRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    """Allow an invited freelancer to accept or decline their own project invitation under RLS."""
    clean_id = _validate_uuid(project_id, "project_id")
    updated = await supabase_user_request(
        "PATCH",
        "project_members",
        token,
        settings,
        params={"project_id": f"eq.{clean_id}", "user_id": f"eq.{current_user.id}"},
        json_body={"invitation_status": payload.invitation_status},
        prefer="return=representation",
    )
    if not isinstance(updated, list) or not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invitation not found for your account.",
        )

    if payload.invitation_status == "accepted":
        await supabase_user_request(
            "POST",
            "activity_logs",
            token,
            settings,
            json_body={
                "project_id": clean_id,
                "user_id": current_user.id,
                "activity_type": "invitation_accepted",
                "activity_description": f"@{current_user.username or 'freelancer'} accepted the project invitation.",
            },
        )
    return updated[0]


@router.get("/projects/{project_id}/requirements")
async def list_project_requirements(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    _ = current_user
    clean_id = _validate_uuid(project_id, "project_id")
    return await supabase_user_request(
        "GET", "project_requirements", token, settings, params={"project_id": f"eq.{clean_id}", "select": "*"}
    )


@router.post("/projects/{project_id}/requirements", status_code=status.HTTP_201_CREATED)
async def create_project_requirement(
    project_id: str,
    payload: RequirementCreateRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    clean_id = _validate_uuid(project_id, "project_id")
    body = {
        **payload.model_dump(),
        "project_id": clean_id,
        "created_by": current_user.id,
        "confirmation_status": "draft",
    }
    return await supabase_user_request(
        "POST", "project_requirements", token, settings, json_body=body, prefer="return=representation"
    )


# ============================================================================
# Freelancer Portal: Dashboard, Project Discovery, Skills & Portfolio
# ============================================================================
@router.get("/freelancer/connected-clients", summary="List Connected Clients for Freelancer Home")
async def list_connected_clients(
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Return every client connected to the authenticated freelancer via accepted project memberships.

    Conversations are used strictly to enrich connection cards with latest message metadata;
    connected clients without an existing conversation are always included.
    """
    members_raw = await supabase_user_request(
        "GET",
        "project_members",
        token,
        settings,
        params={
            "user_id": f"eq.{current_user.id}",
            "invitation_status": "eq.accepted",
            "select": "project_id,user_id,member_role,invitation_status",
        },
    )
    members = members_raw if isinstance(members_raw, list) else []
    project_ids = list({str(m["project_id"]) for m in members if m.get("project_id")})
    if not project_ids:
        return {"connections": []}

    in_clause = f"in.({','.join(project_ids)})"
    projects_raw = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"id": in_clause, "category": "neq.direct_message", "order": "updated_at.desc"},
    )
    projects = projects_raw if isinstance(projects_raw, list) else []
    proj_by_id = {
        str(p["id"]): p
        for p in projects
        if isinstance(p, dict) and p.get("id") and p.get("client_id") and str(p["client_id"]) != current_user.id
    }
    if not proj_by_id:
        return {"connections": []}

    client_ids = list({str(p["client_id"]) for p in proj_by_id.values()})
    c_in = f"in.({','.join(client_ids)})"

    profiles: list[dict[str, Any]] = []
    if settings.effective_secret_key and settings.is_supabase_configured:
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(
                    f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
                    headers=get_supabase_service_headers(settings),
                    params={
                        "id": c_in,
                        "select": "id,full_name,username,avatar_url,location,role",
                    },
                )
                if resp.status_code == 200 and isinstance(resp.json(), list):
                    profiles = resp.json()
        except Exception:
            profiles = []

    if not profiles:
        try:
            prof_raw = await supabase_user_request(
                "GET",
                "profiles",
                token,
                settings,
                params={
                    "id": c_in,
                    "select": "id,full_name,username,avatar_url,location,role",
                },
            )
            if isinstance(prof_raw, list):
                profiles = prof_raw
        except Exception:
            profiles = []
    prof_by_id = {str(p["id"]): p for p in profiles if isinstance(p, dict) and p.get("id")}

    valid_pids = list(proj_by_id.keys())
    valid_in = f"in.({','.join(valid_pids)})"
    convs: list[dict[str, Any]] = []
    try:
        convs_raw = await supabase_user_request(
            "GET",
            "conversations",
            token,
            settings,
            params={"project_id": valid_in, "order": "updated_at.desc"},
        )
        if isinstance(convs_raw, list):
            convs = convs_raw
    except Exception:
        convs = []

    human_convs = [
        c
        for c in convs
        if not c.get("conversation_type") or c.get("conversation_type") == "human_to_human"
    ]
    conv_by_proj: dict[str, dict[str, Any]] = {}
    for c in human_convs or convs:
        pid = str(c.get("project_id") or "")
        if pid and pid not in conv_by_proj:
            conv_by_proj[pid] = c

    conv_ids = [str(c["id"]) for c in conv_by_proj.values() if c.get("id")]
    last_msg_by_conv: dict[str, dict[str, Any]] = {}
    unread_by_conv: dict[str, int] = {}
    if conv_ids:
        try:
            msgs_raw = await supabase_user_request(
                "GET",
                "messages",
                token,
                settings,
                params={
                    "conversation_id": f"in.({','.join(conv_ids)})",
                    "order": "created_at.desc",
                    "limit": "120",
                },
            )
            recent_msgs = msgs_raw if isinstance(msgs_raw, list) else []
        except Exception:
            recent_msgs = []
        for m in recent_msgs:
            if not isinstance(m, dict):
                continue
            cid = str(m.get("conversation_id") or "")
            if not cid:
                continue
            if cid not in last_msg_by_conv:
                last_msg_by_conv[cid] = m
            if str(m.get("sender_id") or "") != current_user.id and m.get("is_read") is False:
                unread_by_conv[cid] = unread_by_conv.get(cid, 0) + 1

    seen_pairs: set[tuple[str, str]] = set()
    connections: list[dict[str, Any]] = []
    for pid, proj in proj_by_id.items():
        cid_user = str(proj["client_id"])
        if (pid, cid_user) in seen_pairs:
            continue
        seen_pairs.add((pid, cid_user))
        prof = prof_by_id.get(cid_user)
        if not prof:
            continue
        conv = conv_by_proj.get(pid)
        conv_id = str(conv["id"]) if conv and conv.get("id") else None
        last_msg = last_msg_by_conv.get(conv_id or "")
        last_activity = (
            (last_msg or {}).get("created_at")
            or (conv or {}).get("updated_at")
            or proj.get("updated_at")
            or ""
        )
        connections.append(
            {
                "client_id": cid_user,
                "full_name": prof.get("full_name") or prof.get("username") or "Client",
                "username": prof.get("username") or cid_user[:8],
                "avatar_url": prof.get("avatar_url"),
                "location": prof.get("location") or "",
                "project_id": pid,
                "project_title": proj.get("title") or proj.get("project_title") or "Untitled Project",
                "project_status": proj.get("status") or "open",
                "connection_status": "connected",
                "conversation_id": conv_id,
                "has_messages": bool(last_msg),
                "last_message_preview": str((last_msg or {}).get("content") or "")[:120],
                "last_message_at": last_activity,
                "unread_count": unread_by_conv.get(conv_id, 0) if conv_id else 0,
            }
        )

    connections.sort(key=lambda item: (item.get("username") or "", item.get("project_id") or ""))
    connections.sort(
        key=lambda item: (1 if item.get("has_messages") else 0, item.get("last_message_at") or ""),
        reverse=True,
    )
    return {"connections": connections}


@router.get("/freelancer/dashboard", summary="Freelancer Portal Dashboard Summary")
async def get_freelancer_dashboard(
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    memberships = await supabase_user_request(
        "GET",
        "project_members",
        token,
        settings,
        params={"user_id": f"eq.{current_user.id}", "select": "*", "order": "created_at.desc"},
    )
    membership_rows = memberships if isinstance(memberships, list) else []

    projects = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"category": "neq.direct_message", "select": "*", "order": "created_at.desc"},
    )
    project_by_id = {
        str(p["id"]): p for p in (projects if isinstance(projects, list) else []) if isinstance(p, dict) and p.get("id")
    }

    pending_invitations: list[dict[str, Any]] = []
    assigned_projects: list[dict[str, Any]] = []
    for m in membership_rows:
        proj = project_by_id.get(str(m.get("project_id")))
        merged = {**m, "project": proj}
        if m.get("invitation_status") == "invited":
            pending_invitations.append(merged)
        elif m.get("invitation_status") == "accepted" and proj:
            assigned_projects.append({**proj, "invitation_status": "accepted", "member_role": m.get("member_role")})

    skills = await supabase_user_request(
        "GET",
        "freelancer_skills",
        token,
        settings,
        params={"freelancer_id": f"eq.{current_user.id}", "select": "id"},
    )
    portfolio = await supabase_user_request(
        "GET",
        "freelancer_portfolio",
        token,
        settings,
        params={"freelancer_id": f"eq.{current_user.id}", "select": "id"},
    )
    activity = await supabase_user_request(
        "GET",
        "activity_logs",
        token,
        settings,
        params={"select": "*", "order": "created_at.desc", "limit": "10"},
    )

    return {
        "primary_skill": current_user.primary_skill,
        "active_projects_count": sum(1 for p in assigned_projects if p.get("status") == "active"),
        "completed_projects_count": sum(1 for p in assigned_projects if p.get("status") == "completed"),
        "total_assigned_projects": len(assigned_projects),
        "pending_invitations_count": len(pending_invitations),
        "skills_count": len(skills) if isinstance(skills, list) else 0,
        "portfolio_count": len(portfolio) if isinstance(portfolio, list) else 0,
        "pending_invitations": pending_invitations,
        "assigned_projects": assigned_projects[:5],
        "recent_activity": activity if isinstance(activity, list) else [],
    }


@router.get("/freelancer/projects/explore", summary="Explore Authorized & Public Projects")
async def explore_freelancer_projects(
    search: str | None = Query(default=None, max_length=120),
    category: str | None = Query(default=None, max_length=80),
    my_work_only: bool = Query(default=False),
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> list[dict[str, Any]]:
    """Browse RLS-authorized projects (visibility='public', pending invitations, or accepted projects)."""
    projects = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"category": "neq.direct_message", "select": "*", "order": "created_at.desc"},
    )
    memberships = await supabase_user_request(
        "GET",
        "project_members",
        token,
        settings,
        params={"user_id": f"eq.{current_user.id}", "select": "project_id,invitation_status,member_role,joined_at"},
    )

    membership_map = {
        str(m["project_id"]): m
        for m in (memberships if isinstance(memberships, list) else [])
        if isinstance(m, dict) and m.get("project_id")
    }

    needle = search.strip().lower() if search and search.strip() else ""
    cat_filter = category.strip().lower() if category and category.strip() else ""

    proj_rows = projects if isinstance(projects, list) else []
    client_profiles = await _fetch_client_public_profiles(
        [str(p.get("client_id") or "") for p in proj_rows if isinstance(p, dict)],
        settings,
    )

    results: list[dict[str, Any]] = []
    for proj in proj_rows:
        pid = str(proj.get("id", ""))
        membership = membership_map.get(pid)
        inv_status = membership.get("invitation_status") if membership else None

        if my_work_only and inv_status not in ("accepted", "invited"):
            continue

        c_prof = client_profiles.get(str(proj.get("client_id") or ""))
        if needle:
            haystack = (
                f"{proj.get('project_title', '')} {proj.get('description', '')} "
                f"{proj.get('category', '')} {(c_prof or {}).get('full_name', '')} "
                f"{(c_prof or {}).get('username', '')}"
            ).lower()
            if needle not in haystack:
                continue

        if cat_filter and cat_filter != "all":
            if str(proj.get("category", "")).lower() != cat_filter:
                continue

        results.append(
            {
                **proj,
                "invitation_status": inv_status,
                "member_role": membership.get("member_role") if membership else None,
                "joined_at": membership.get("joined_at") if membership else None,
                "client_profile": c_prof,
            }
        )

    return results


@router.get("/freelancer/skills", summary="List Own Freelancer Skills")
async def list_freelancer_skills(
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    return await supabase_user_request(
        "GET",
        "freelancer_skills",
        token,
        settings,
        params={"freelancer_id": f"eq.{current_user.id}", "select": "*", "order": "created_at.desc"},
    )


@router.post("/freelancer/skills", status_code=status.HTTP_201_CREATED, summary="Add Freelancer Skill")
async def add_freelancer_skill(
    payload: FreelancerSkillCreateRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    body = {
        "freelancer_id": current_user.id,
        "skill_name": payload.skill_name,
        "skill_level": payload.skill_level,
    }
    created = await supabase_user_request(
        "POST", "freelancer_skills", token, settings, json_body=body, prefer="return=representation"
    )
    return created[0] if isinstance(created, list) and created else created


@router.patch("/freelancer/skills/{skill_id}", summary="Update Freelancer Skill Level")
async def update_freelancer_skill(
    skill_id: str,
    payload: FreelancerSkillUpdateRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    clean_id = _validate_uuid(skill_id, "skill_id")
    updated = await supabase_user_request(
        "PATCH",
        "freelancer_skills",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "freelancer_id": f"eq.{current_user.id}"},
        json_body={"skill_level": payload.skill_level},
        prefer="return=representation",
    )
    if not isinstance(updated, list) or not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Skill entry not found.")
    return updated[0]


@router.delete("/freelancer/skills/{skill_id}", summary="Delete Freelancer Skill")
async def delete_freelancer_skill(
    skill_id: str,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(skill_id, "skill_id")
    deleted = await supabase_user_request(
        "DELETE",
        "freelancer_skills",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "freelancer_id": f"eq.{current_user.id}"},
        prefer="return=representation",
    )
    if not isinstance(deleted, list) or not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Skill entry not found.")
    return {"deleted": True, "id": clean_id}


@router.get("/freelancer/portfolio", summary="List Own Freelancer Portfolio")
async def list_freelancer_portfolio(
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> list[dict[str, Any]]:
    rows = await supabase_user_request(
        "GET",
        "freelancer_portfolio",
        token,
        settings,
        params={"freelancer_id": f"eq.{current_user.id}", "select": "*", "order": "created_at.desc"},
    )
    items: list[dict[str, Any]] = []
    for item in rows if isinstance(rows, list) else []:
        copy = dict(item)
        media_path = copy.get("media_path")
        if isinstance(media_path, str) and media_path:
            copy["signed_media_url"] = await _create_signed_url_for_caller(
                "portfolio-media", media_path, 3600, token, settings
            )
        else:
            copy["signed_media_url"] = None
        items.append(copy)
    return items


@router.post("/freelancer/portfolio", status_code=status.HTTP_201_CREATED, summary="Create Freelancer Portfolio Entry")
async def create_freelancer_portfolio_item(
    payload: PortfolioItemCreateRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    if payload.media_path:
        clean_path = _validate_safe_storage_path(payload.media_path)
        if not clean_path.startswith(f"{current_user.id}/"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Portfolio media must reside in your own portfolio-media folder.",
            )
    body = {
        **payload.model_dump(exclude_none=True),
        "freelancer_id": current_user.id,
    }
    created = await supabase_user_request(
        "POST", "freelancer_portfolio", token, settings, json_body=body, prefer="return=representation"
    )
    row = created[0] if isinstance(created, list) and created else created
    if isinstance(row, dict) and row.get("media_path"):
        row["signed_media_url"] = await _create_signed_url_for_caller(
            "portfolio-media", str(row["media_path"]), 3600, token, settings
        )
    return row


@router.patch("/freelancer/portfolio/{item_id}", summary="Update Own Portfolio Entry")
async def update_freelancer_portfolio_item(
    item_id: str,
    payload: PortfolioItemUpdateRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    clean_id = _validate_uuid(item_id, "item_id")
    update_fields = payload.model_dump(exclude_none=True)
    if not update_fields:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="No portfolio fields provided.")

    if "media_path" in update_fields and update_fields["media_path"]:
        clean_path = _validate_safe_storage_path(str(update_fields["media_path"]))
        if not clean_path.startswith(f"{current_user.id}/"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Portfolio media must reside in your own portfolio-media folder.",
            )
        update_fields["media_path"] = clean_path

    updated = await supabase_user_request(
        "PATCH",
        "freelancer_portfolio",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "freelancer_id": f"eq.{current_user.id}"},
        json_body=update_fields,
        prefer="return=representation",
    )
    if not isinstance(updated, list) or not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Portfolio entry not found.")
    row = updated[0]
    if isinstance(row, dict) and row.get("media_path"):
        row["signed_media_url"] = await _create_signed_url_for_caller(
            "portfolio-media", str(row["media_path"]), 3600, token, settings
        )
    return row


@router.delete("/freelancer/portfolio/{item_id}", summary="Delete Own Portfolio Entry")
async def delete_freelancer_portfolio_item(
    item_id: str,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_id = _validate_uuid(item_id, "item_id")
    deleted = await supabase_user_request(
        "DELETE",
        "freelancer_portfolio",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "freelancer_id": f"eq.{current_user.id}"},
        prefer="return=representation",
    )
    if not isinstance(deleted, list) or not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Portfolio entry not found.")

    media_path = deleted[0].get("media_path") if isinstance(deleted[0], dict) else None
    if isinstance(media_path, str) and media_path.startswith(f"{current_user.id}/"):
        try:
            await supabase_storage_request(
                "DELETE",
                f"object/portfolio-media/{quote(media_path, safe='/')}",
                token,
                settings,
            )
        except HTTPException:
            pass

    return {"deleted": True, "id": clean_id}


# ============================================================================
# Authorized Private Storage Operations (Caller Bearer JWT, RLS Enforced)
# ============================================================================
@router.post("/storage/upload", status_code=status.HTTP_201_CREATED, summary="Authorized Private File Upload")
async def upload_private_file(
    request: Request,
    bucket: str = Query(...),
    filename: str = Query(..., min_length=1, max_length=255),
    project_id: str | None = Query(default=None),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Upload binary file content directly into a private Supabase bucket scoped by caller RLS."""
    if bucket not in ALLOWED_PHASE3_BUCKETS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Unsupported storage bucket for Phase 3.",
        )

    if bucket == "portfolio-media" and current_user.role != "freelancer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only freelancers can upload to portfolio-media.",
        )

    raw_bytes = await request.body()
    if not raw_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File payload is empty.")

    max_bytes = BUCKET_LIMITS_BYTES[bucket]
    if len(raw_bytes) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"File exceeds the {max_bytes // (1024 * 1024)} MB bucket limit.",
        )

    content_type = (request.headers.get("content-type") or "application/octet-stream").split(";")[0].strip().lower()
    allowed_mimes = BUCKET_ALLOWED_MIME.get(bucket)
    if allowed_mimes and content_type not in allowed_mimes:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"File type '{content_type}' is not allowed in '{bucket}'.",
        )

    safe_name = _sanitize_filename(filename)
    stamp = int(time() * 1000)

    if bucket in ("profile-avatars", "portfolio-media"):
        object_path = f"{current_user.id}/{stamp}_{safe_name}"
    else:
        if not project_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="project_id is required for project-attachments uploads.",
            )
        clean_pid = _validate_uuid(project_id, "project_id")
        object_path = f"{clean_pid}/{stamp}_{safe_name}"

    encoded_path = quote(object_path, safe="/")
    await supabase_storage_request(
        "POST",
        f"object/{bucket}/{encoded_path}",
        token,
        settings,
        raw_bytes=raw_bytes,
        content_type=content_type,
        extra_headers={"x-upsert": "true"},
    )

    signed_url = await _create_signed_url_for_caller(bucket, object_path, 3600, token, settings)
    return {
        "bucket": bucket,
        "path": object_path,
        "filename": safe_name,
        "content_type": content_type,
        "size": len(raw_bytes),
        "signed_url": signed_url,
    }


@router.post("/storage/signed-url", summary="Generate Short-Lived Signed URL (RLS-Scoped)")
async def create_signed_url(
    payload: SignedUrlRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    clean_path = _validate_safe_storage_path(payload.path)
    signed_url = await _create_signed_url_for_caller(
        payload.bucket, clean_path, payload.expires_in, token, settings
    )
    if not signed_url:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Unable to sign storage object URL (not found or access denied).",
        )
    return {"bucket": payload.bucket, "path": clean_path, "signed_url": signed_url, "expires_in": payload.expires_in}


@router.get("/projects/{project_id}/attachments", summary="List Authorized Project Attachments")
async def list_project_attachments(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> list[dict[str, Any]]:
    _ = current_user
    clean_id = _validate_uuid(project_id, "project_id")
    # Ensure caller is an authorized project participant before listing objects
    rows = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "select": "id", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Project access denied.")

    listed = await supabase_storage_request(
        "POST",
        "object/list/project-attachments",
        token,
        settings,
        json_body={"prefix": f"{clean_id}/", "limit": 100, "offset": 0},
    )
    items: list[dict[str, Any]] = []
    for entry in listed if isinstance(listed, list) else []:
        name = entry.get("name") if isinstance(entry, dict) else None
        if not name or name.endswith("/"):
            continue
        object_path = f"{clean_id}/{name}"
        signed_url = await _create_signed_url_for_caller(
            "project-attachments", object_path, 3600, token, settings
        )
        metadata = entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {}
        items.append(
            {
                "name": name,
                "path": object_path,
                "size": metadata.get("size"),
                "mimetype": metadata.get("mimetype"),
                "created_at": entry.get("created_at"),
                "signed_url": signed_url,
            }
        )
    return items


@router.delete("/storage/object", summary="Delete Authorized Storage Object")
async def delete_storage_object(
    payload: StorageDeleteRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    clean_path = _validate_safe_storage_path(payload.path)
    await supabase_storage_request(
        "DELETE",
        f"object/{payload.bucket}/{quote(clean_path, safe='/')}",
        token,
        settings,
    )
    return {"deleted": True, "bucket": payload.bucket, "path": clean_path}


# ============================================================================
# Existing Phase 2 Domain Scaffolds (Preserved for Phase 4+ Compatibility)
# ============================================================================
@router.get("/projects/{project_id}/conversations")
async def list_conversations(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    _ = current_user
    return await supabase_user_request(
        "GET", "conversations", token, settings, params={"project_id": f"eq.{project_id}", "select": "*"}
    )


@router.post("/projects/{project_id}/conversations", status_code=status.HTTP_201_CREATED)
async def create_conversation(
    project_id: str,
    payload: ConversationCreateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    body = {**payload.model_dump(exclude_none=True), "project_id": project_id, "created_by": current_user.id}
    return await supabase_user_request(
        "POST", "conversations", token, settings, json_body=body, prefer="return=representation"
    )


@router.get("/projects/{project_id}/conversations/{conversation_id}/messages")
async def list_messages(
    project_id: str,
    conversation_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    _ = current_user
    return await supabase_user_request(
        "GET",
        "messages",
        token,
        settings,
        params={"project_id": f"eq.{project_id}", "conversation_id": f"eq.{conversation_id}", "select": "*"},
    )


@router.post("/projects/{project_id}/conversations/{conversation_id}/messages", status_code=status.HTTP_201_CREATED)
async def create_message(
    project_id: str,
    conversation_id: str,
    payload: MessageCreateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    if not current_user.role:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Verified account role required.")
    body = {
        "project_id": project_id,
        "conversation_id": conversation_id,
        "sender_id": current_user.id,
        "sender_type": current_user.role,
        "is_ai_generated": False,
        "message_type": payload.message_type,
        "content": payload.content,
        "attachment_url": payload.attachment_url,
    }
    return await supabase_user_request(
        "POST", "messages", token, settings, json_body=body, prefer="return=representation"
    )


@router.post("/projects/{project_id}/attachments", status_code=status.HTTP_201_CREATED)
async def create_attachment_metadata(
    project_id: str,
    payload: AttachmentMetadataRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    _ = project_id
    body = {**payload.model_dump(), "uploaded_by": current_user.id}
    return await supabase_user_request(
        "POST", "message_attachments", token, settings, json_body=body, prefer="return=representation"
    )


@router.post("/projects/{project_id}/voice-messages", status_code=status.HTTP_201_CREATED)
async def create_voice_message_metadata(
    project_id: str,
    payload: VoiceMessageMetadataRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    body = {
        **payload.model_dump(exclude_none=True),
        "project_id": project_id,
        "sender_id": current_user.id,
        "transcription_status": "pending",
    }
    return await supabase_user_request(
        "POST", "voice_messages", token, settings, json_body=body, prefer="return=representation"
    )


@router.get("/ai/client-twin")
async def get_client_ai_twin(
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    return await supabase_user_request(
        "GET", "client_ai_twins", token, settings, params={"client_id": f"eq.{current_user.id}", "select": "*"}
    )


@router.put("/ai/client-twin")
async def upsert_client_ai_twin(
    payload: ClientAiTwinUpsertRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    body = {**payload.model_dump(), "client_id": current_user.id}
    return await supabase_user_request(
        "POST",
        "client_ai_twins",
        token,
        settings,
        params={"on_conflict": "client_id"},
        json_body=body,
        prefer="resolution=merge-duplicates,return=representation",
    )


@router.get("/ai/freelancer-assistant")
async def get_freelancer_ai_assistant(
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    return await supabase_user_request(
        "GET",
        "freelancer_ai_assistants",
        token,
        settings,
        params={"freelancer_id": f"eq.{current_user.id}", "select": "*"},
    )


@router.put("/ai/freelancer-assistant")
async def upsert_freelancer_ai_assistant(
    payload: FreelancerAiAssistantUpsertRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    body = {**payload.model_dump(), "freelancer_id": current_user.id}
    return await supabase_user_request(
        "POST",
        "freelancer_ai_assistants",
        token,
        settings,
        params={"on_conflict": "freelancer_id"},
        json_body=body,
        prefer="resolution=merge-duplicates,return=representation",
    )


@router.get("/projects/{project_id}/suggestions")
async def list_suggestions(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    _ = current_user
    return await supabase_user_request(
        "GET", "ai_suggestions", token, settings, params={"project_id": f"eq.{project_id}", "select": "*"}
    )


@router.post("/projects/{project_id}/suggestions", status_code=status.HTTP_201_CREATED)
async def create_suggestion(
    project_id: str,
    payload: SuggestionCreateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    agent_type = "client_ai_twin" if current_user.role == "client" else "freelancer_ai_assistant"
    body = {
        **payload.model_dump(),
        "project_id": project_id,
        "created_by": current_user.id,
        "agent_type": agent_type,
        "status": "pending",
    }
    return await supabase_user_request(
        "POST", "ai_suggestions", token, settings, json_body=body, prefer="return=representation"
    )


@router.get("/projects/{project_id}/approvals")
async def list_approvals(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    _ = current_user
    return await supabase_user_request(
        "GET", "project_approvals", token, settings, params={"project_id": f"eq.{project_id}", "select": "*"}
    )


@router.post("/projects/{project_id}/approvals", status_code=status.HTTP_201_CREATED)
async def request_approval(
    project_id: str,
    payload: ApprovalCreateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    body = {
        **payload.model_dump(exclude_none=True),
        "project_id": project_id,
        "requested_by": current_user.id,
        "approval_status": "pending",
    }
    return await supabase_user_request(
        "POST", "project_approvals", token, settings, json_body=body, prefer="return=representation"
    )


@router.patch("/projects/{project_id}/approvals/{approval_id}")
async def decide_approval(
    project_id: str,
    approval_id: str,
    payload: ApprovalDecisionRequest,
    current_user: AuthenticatedUser = Depends(require_role("client")),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    """Only verified human clients can approve or reject project approvals."""
    body = {
        "approval_status": payload.approval_status,
        "approval_notes": payload.approval_notes,
        "approved_by": current_user.id,
    }
    return await supabase_user_request(
        "PATCH",
        "project_approvals",
        token,
        settings,
        params={"id": f"eq.{approval_id}", "project_id": f"eq.{project_id}"},
        json_body=body,
        prefer="return=representation",
    )


@router.get("/notifications")
async def list_notifications(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    return await supabase_user_request(
        "GET", "notifications", token, settings, params={"user_id": f"eq.{current_user.id}", "select": "*"}
    )


@router.patch("/notifications/{notification_id}/read")
async def mark_notification_read(
    notification_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    return await supabase_user_request(
        "PATCH",
        "notifications",
        token,
        settings,
        params={"id": f"eq.{notification_id}", "user_id": f"eq.{current_user.id}"},
        json_body={"is_read": True},
        prefer="return=representation",
    )


@router.get("/projects/{project_id}/activity")
async def list_project_activity(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Any:
    _ = current_user
    clean_id = _validate_uuid(project_id, "project_id")
    return await supabase_user_request(
        "GET", "activity_logs", token, settings, params={"project_id": f"eq.{clean_id}", "select": "*", "order": "created_at.desc"}
    )


# ---------------------------------------------------------------------------
# Safe Public Freelancer Discovery (Explicit Whitelisted Public Fields Only)
# ---------------------------------------------------------------------------

_PUBLIC_FREELANCER_FIELDS = (
    "id,username,full_name,primary_skill,bio,location,skills,avatar_url,profile_completion"
)


async def _service_get_rows(
    table: str,
    settings: Settings,
    params: dict[str, str],
) -> list[dict[str, Any]]:
    if not settings.is_username_login_configured:
        return []
    headers = get_supabase_service_headers(settings)
    url = f"{settings.supabase_url.rstrip('/')}/rest/v1/{table}"
    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            resp = await client.get(url, params=params, headers=headers)
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Discovery query failed: {exc}",
            ) from exc
    if resp.status_code != 200:
        return []
    data = resp.json()
    return data if isinstance(data, list) else []


@router.get("/freelancers/discover", summary="Discover Public Freelancer Profiles")
async def discover_freelancers(
    search: str = Query(default="", max_length=120),
    skill: str = Query(default="", max_length=80),
    category: str = Query(default="", max_length=80),
    location: str = Query(default="", max_length=80),
    sort: str = Query(default="completion", max_length=30),
    limit: int = Query(default=24, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    current_user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Return explicitly approved public freelancer profile fields without exposing emails or phones."""
    _ = current_user
    profiles = await _service_get_rows(
        "profiles",
        settings,
        {
            "role": "eq.freelancer",
            "select": _PUBLIC_FREELANCER_FIELDS,
            "order": "profile_completion.desc",
            "limit": "100",
        },
    )

    fids = [str(p["id"]) for p in profiles if p.get("id")]
    portfolio_by_fid: dict[str, list[dict[str, Any]]] = {}
    skills_by_fid: dict[str, list[dict[str, Any]]] = {}

    if fids:
        in_clause = f"in.({','.join(fids[:100])})"
        ports = await _service_get_rows(
            "freelancer_portfolio",
            settings,
            {
                "freelancer_id": in_clause,
                "select": "id,freelancer_id,title,description,category,skills_used,project_url,created_at",
                "order": "created_at.desc",
            },
        )
        for item in ports:
            fid = str(item.get("freelancer_id") or "")
            if fid:
                portfolio_by_fid.setdefault(fid, []).append(item)

        sk_rows = await _service_get_rows(
            "freelancer_skills",
            settings,
            {
                "freelancer_id": in_clause,
                "select": "id,freelancer_id,skill_name,proficiency_level",
            },
        )
        for sk in sk_rows:
            fid = str(sk.get("freelancer_id") or "")
            if fid:
                skills_by_fid.setdefault(fid, []).append(sk)

    q = search.strip().lower()
    skill_q = skill.strip().lower()
    cat_q = category.strip().lower()
    loc_q = location.strip().lower()

    results: list[dict[str, Any]] = []
    for p in profiles:
        fid = str(p.get("id") or "")
        p_skills = list(p.get("skills") or [])
        structured_sk = skills_by_fid.get(fid, [])
        all_skill_names = list({*p_skills, *[str(s.get("skill_name") or "") for s in structured_sk]})
        ports = portfolio_by_fid.get(fid, [])

        if q:
            haystack = " ".join(
                [
                    str(p.get("full_name") or ""),
                    str(p.get("username") or ""),
                    str(p.get("primary_skill") or ""),
                    str(p.get("bio") or ""),
                    " ".join(all_skill_names),
                ]
            ).lower()
            if q not in haystack:
                continue

        if skill_q:
            skill_hay = f"{p.get('primary_skill') or ''} {' '.join(all_skill_names)}".lower()
            if skill_q not in skill_hay:
                continue

        if cat_q and cat_q != "all":
            cat_hay = f"{p.get('primary_skill') or ''} {' '.join(str(pt.get('category') or '') for pt in ports)}".lower()
            if cat_q not in cat_hay:
                continue

        if loc_q and loc_q not in str(p.get("location") or "").lower():
            continue

        results.append(
            {
                "id": fid,
                "username": p.get("username"),
                "full_name": p.get("full_name"),
                "primary_skill": p.get("primary_skill"),
                "bio": p.get("bio") or "",
                "location": p.get("location") or "",
                "avatar_url": p.get("avatar_url"),
                "profile_completion": p.get("profile_completion") or 0,
                "skills": [s for s in all_skill_names if s],
                "structured_skills": structured_sk,
                "portfolio_preview": ports[:3],
                "portfolio_count": len(ports),
            }
        )

    if sort == "name":
        results.sort(key=lambda r: str(r.get("full_name") or r.get("username") or "").lower())

    return {"freelancers": results[offset : offset + limit], "total": len(results)}


@router.get("/freelancers/profile/{username}", summary="Get Public Freelancer Profile by Username")
async def get_public_freelancer_profile(
    username: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Return a single freelancer's public profile, skills, and portfolio (never private fields)."""
    _ = current_user
    clean_username = username.strip().lstrip("@").lower()
    if not clean_username:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Username is required.")

    rows = await _service_get_rows(
        "profiles",
        settings,
        {
            "username": f"eq.{clean_username}",
            "role": "eq.freelancer",
            "select": _PUBLIC_FREELANCER_FIELDS,
            "limit": "1",
        },
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Freelancer profile not found.")

    prof = rows[0]
    fid = str(prof["id"])
    skills = await _service_get_rows(
        "freelancer_skills",
        settings,
        {"freelancer_id": f"eq.{fid}", "select": "id,skill_name,proficiency_level"},
    )
    portfolio = await _service_get_rows(
        "freelancer_portfolio",
        settings,
        {
            "freelancer_id": f"eq.{fid}",
            "select": "id,title,description,category,skills_used,project_url,created_at",
            "order": "created_at.desc",
        },
    )

    return {
        "profile": {
            "id": fid,
            "username": prof.get("username"),
            "full_name": prof.get("full_name"),
            "primary_skill": prof.get("primary_skill"),
            "bio": prof.get("bio") or "",
            "location": prof.get("location") or "",
            "avatar_url": prof.get("avatar_url"),
            "profile_completion": prof.get("profile_completion") or 0,
            "skills": prof.get("skills") or [],
        },
        "structured_skills": skills,
        "portfolio": portfolio,
    }


@router.get("/clients/discover", summary="Discover Public Client Profiles & Expectations")
async def discover_clients(
    search: str = Query(default="", max_length=120),
    category: str = Query(default="", max_length=80),
    location: str = Query(default="", max_length=80),
    limit: int = Query(default=30, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    current_user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Return public client profile fields and their publicly shared projects/requirements only."""
    profiles = await _service_get_rows(
        "profiles",
        settings,
        {
            "role": "eq.client",
            "select": "id,username,full_name,avatar_url,bio,location,skills,profile_completion",
            "order": "profile_completion.desc",
            "limit": "100",
        },
    )
    cids = [str(p["id"]) for p in profiles if p.get("id") and str(p["id"]) != current_user.id]
    if not cids:
        return {"clients": [], "total": 0}

    in_clause = f"in.({','.join(cids[:100])})"
    company_rows = await _service_get_rows(
        "client_company_profiles",
        settings,
        {
            "user_id": in_clause,
            "select": "user_id,company_name,industry,company_description,website",
        },
    )
    company_by_cid = {str(r["user_id"]): r for r in company_rows if r.get("user_id")}

    public_projects = await _service_get_rows(
        "projects",
        settings,
        {
            "client_id": in_clause,
            "visibility": "eq.public",
            "select": "id,client_id,project_title,description,category,status,budget_min,budget_max,currency,deadline,updated_at",
            "order": "updated_at.desc",
        },
    )
    proj_ids = [str(pr["id"]) for pr in public_projects if pr.get("id")]
    reqs_by_pid: dict[str, list[dict[str, Any]]] = {}
    if proj_ids:
        req_rows = await _service_get_rows(
            "project_requirements",
            settings,
            {
                "project_id": f"in.({','.join(proj_ids[:100])})",
                "select": "id,project_id,requirement_title,requirement_description,priority",
            },
        )
        for rr in req_rows:
            pid = str(rr.get("project_id") or "")
            if pid:
                reqs_by_pid.setdefault(pid, []).append(
                    {
                        "id": rr.get("id"),
                        "requirement_title": rr.get("requirement_title"),
                        "requirement_description": rr.get("requirement_description"),
                        "priority": rr.get("priority"),
                    }
                )

    projects_by_cid: dict[str, list[dict[str, Any]]] = {}
    for pr in public_projects:
        cid = str(pr.get("client_id") or "")
        if cid:
            projects_by_cid.setdefault(cid, []).append(
                {
                    **pr,
                    "requirements": reqs_by_pid.get(str(pr.get("id") or ""), []),
                }
            )

    q = search.strip().lower()
    cat_q = category.strip().lower()
    loc_q = location.strip().lower()
    results: list[dict[str, Any]] = []

    for p in profiles:
        cid = str(p.get("id") or "")
        if not cid or cid == current_user.id:
            continue
        comp = company_by_cid.get(cid)
        c_projects = projects_by_cid.get(cid, [])
        p_skills = list(p.get("skills") or [])

        if cat_q and cat_q != "all":
            if not any(cat_q in str(pr.get("category") or "").lower() for pr in c_projects):
                continue

        if loc_q and loc_q not in str(p.get("location") or "").lower():
            continue

        if q:
            proj_text = " ".join(
                f"{pr.get('project_title') or ''} {pr.get('description') or ''} {pr.get('category') or ''} "
                + " ".join(
                    f"{r.get('requirement_title') or ''} {r.get('requirement_description') or ''}"
                    for r in pr.get("requirements", [])
                )
                for pr in c_projects
            )
            haystack = " ".join(
                [
                    str(p.get("full_name") or ""),
                    str(p.get("username") or ""),
                    str(p.get("bio") or ""),
                    str((comp or {}).get("company_name") or ""),
                    str((comp or {}).get("industry") or ""),
                    " ".join(str(s) for s in p_skills),
                    proj_text,
                ]
            ).lower()
            if q not in haystack:
                continue

        results.append(
            {
                "id": cid,
                "username": p.get("username") or "",
                "full_name": p.get("full_name"),
                "avatar_url": p.get("avatar_url"),
                "bio": p.get("bio") or "",
                "location": p.get("location") or "",
                "skills": p_skills,
                "profile_completion": p.get("profile_completion") or 0,
                "company_name": (comp or {}).get("company_name") or "",
                "industry": (comp or {}).get("industry") or "",
                "company_description": (comp or {}).get("company_description") or "",
                "public_projects": c_projects,
            }
        )

    total = len(results)
    sliced = results[offset : offset + limit]
    return {"clients": sliced, "total": total}
