"""Independent 1:1 Direct Human-to-Human Messaging API using existing live Supabase tables.

Uses public.conversations, public.messages, public.projects (internal DM container filtered from
project lists via category='direct_message'), and public.project_members for strict RLS scoping.
No non-existent tables (e.g. direct_conversations) are referenced anywhere.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
import httpx
from pydantic import BaseModel, Field

from app.api.routes.domain import supabase_user_request
from app.core.auth import (
    get_bearer_token,
    get_current_user,
    get_supabase_service_headers,
    require_role,
)
from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser
from app.services.ai_provider import get_ai_provider

router = APIRouter(prefix="/direct-chats", tags=["direct-chats"])

DM_TITLE_PREFIX = "DM:"
CAI_TITLE_PREFIX = "CAI:"
DM_PROJECT_CATEGORY = "direct_message"


class CreateDirectConversationRequest(BaseModel):
    target_user_id: str = Field(..., min_length=1, max_length=64)


class SendDirectMessageRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=4000)


def _validate_uuid(value: str, label: str) -> str:
    try:
        return str(UUID(str(value).strip()))
    except (ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid {label}.",
        ) from exc


def _dm_title_for_pair(user_a: str, user_b: str) -> tuple[str, str, str]:
    a, b = (user_a, user_b) if user_a < user_b else (user_b, user_a)
    return f"{DM_TITLE_PREFIX}{a}:{b}", a, b


def _parse_dm_pair(title: str | None) -> tuple[str, str] | None:
    if not title or not title.startswith(DM_TITLE_PREFIX):
        return None
    rest = title[len(DM_TITLE_PREFIX) :]
    parts = rest.split(":", 1)
    if len(parts) != 2 or not parts[0] or not parts[1]:
        return None
    return parts[0], parts[1]


async def _fetch_profiles_map(user_ids: list[str], token: str, settings: Settings) -> dict[str, dict[str, Any]]:
    unique = sorted({str(u) for u in user_ids if u})
    if not unique:
        return {}
    in_clause = f"in.({','.join(unique)})"
    select_fields = "id,username,full_name,avatar_url,role,primary_skill,location"

    if settings.effective_secret_key and settings.is_supabase_configured:
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(
                    f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
                    headers=get_supabase_service_headers(settings),
                    params={"id": in_clause, "select": select_fields},
                )
                if resp.status_code == 200 and isinstance(resp.json(), list):
                    return {str(r["id"]): r for r in resp.json() if isinstance(r, dict) and r.get("id")}
        except Exception:
            pass

    try:
        rows = await supabase_user_request(
            "GET",
            "profiles",
            token,
            settings,
            params={"id": in_clause, "select": select_fields},
        )
        if isinstance(rows, list):
            return {str(r["id"]): r for r in rows if isinstance(r, dict) and r.get("id")}
    except Exception:
        pass
    return {}


async def _require_dm_participant(
    conv_id: str,
    user_id: str,
    token: str,
    settings: Settings,
) -> tuple[dict[str, Any], str]:
    rows = await supabase_user_request(
        "GET",
        "conversations",
        token,
        settings,
        params={"id": f"eq.{conv_id}", "select": "*", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Direct conversation not found.",
        )
    conv = rows[0]
    pair = _parse_dm_pair(conv.get("title"))
    if not pair or user_id not in pair:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not a participant in this conversation.",
        )
    other_id = pair[1] if pair[0] == user_id else pair[0]
    return conv, other_id


@router.get("/users", summary="Search Eligible Users to Start a Direct Chat")
async def search_direct_chat_users(
    search: str = Query(default="", max_length=120),
    limit: int = Query(default=30, ge=1, le=50),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Return discoverable client and freelancer accounts (excluding self) for Start Chat."""
    select_fields = "id,username,full_name,avatar_url,role,primary_skill,location"
    rows: list[dict[str, Any]] = []

    if settings.effective_secret_key and settings.is_supabase_configured:
        params: dict[str, str] = {
            "id": f"neq.{current_user.id}",
            "role": "in.(client,freelancer)",
            "select": select_fields,
            "order": "full_name.asc",
            "limit": str(limit),
        }
        q = search.strip()
        if q:
            safe = q.replace(",", " ").replace("(", " ").replace(")", " ").strip()
            if safe:
                params["or"] = f"(full_name.ilike.*{safe}*,username.ilike.*{safe}*)"
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
                headers=get_supabase_service_headers(settings),
                params=params,
            )
            if resp.status_code == 200 and isinstance(resp.json(), list):
                rows = resp.json()
    else:
        params = {
            "id": f"neq.{current_user.id}",
            "role": "in.(client,freelancer)",
            "select": select_fields,
            "limit": str(limit),
        }
        data = await supabase_user_request("GET", "profiles", token, settings, params=params)
        if isinstance(data, list):
            q = search.strip().lower()
            rows = [
                r
                for r in data
                if not q
                or q in str(r.get("full_name") or "").lower()
                or q in str(r.get("username") or "").lower()
            ]

    return {"users": rows}


@router.get("", summary="List Authenticated User's Independent Direct Conversations")
async def list_direct_conversations(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    rows = await supabase_user_request(
        "GET",
        "conversations",
        token,
        settings,
        params={
            "conversation_type": "eq.human_to_human",
            "visibility_scope": "eq.shared_project",
            "status": "eq.active",
            "title": f"like.{DM_TITLE_PREFIX}*",
            "select": "*",
            "order": "updated_at.desc",
        },
    )
    convs: list[tuple[dict[str, Any], str]] = []
    for c in (rows if isinstance(rows, list) else []):
        if not isinstance(c, dict):
            continue
        pair = _parse_dm_pair(c.get("title"))
        if not pair or current_user.id not in pair:
            continue
        other_id = pair[1] if pair[0] == current_user.id else pair[0]
        convs.append((c, other_id))

    if not convs:
        return {"conversations": []}

    profiles = await _fetch_profiles_map([other_id for _, other_id in convs], token, settings)
    conv_ids = [str(c["id"]) for c, _ in convs if c.get("id")]

    latest_by_conv: dict[str, dict[str, Any]] = {}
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
                    "select": "id,conversation_id,sender_id,content,created_at",
                    "order": "created_at.desc",
                    "limit": "200",
                },
            )
            recent_msgs = msgs_raw if isinstance(msgs_raw, list) else []
        except Exception:
            recent_msgs = []

        read_states_by_conv: dict[str, str] = {}
        try:
            rs_raw = await supabase_user_request(
                "GET",
                "conversation_read_states",
                token,
                settings,
                params={
                    "conversation_id": f"in.({','.join(conv_ids)})",
                    "user_id": f"eq.{current_user.id}",
                    "select": "conversation_id,last_read_at",
                },
            )
            for rs in (rs_raw if isinstance(rs_raw, list) else []):
                if isinstance(rs, dict) and rs.get("conversation_id") and rs.get("last_read_at"):
                    read_states_by_conv[str(rs["conversation_id"])] = str(rs["last_read_at"])
        except Exception:
            pass

        for m in recent_msgs:
            if not isinstance(m, dict):
                continue
            cid = str(m.get("conversation_id") or "")
            if not cid:
                continue
            if cid not in latest_by_conv:
                latest_by_conv[cid] = {
                    "id": m.get("id"),
                    "conversation_id": cid,
                    "sender_id": m.get("sender_id"),
                    "content": m.get("content") or "",
                    "is_read": True,
                    "created_at": m.get("created_at"),
                }
            if str(m.get("sender_id") or "") != current_user.id:
                last_read = read_states_by_conv.get(cid)
                if not last_read or str(m.get("created_at") or "") > last_read:
                    unread_by_conv[cid] = unread_by_conv.get(cid, 0) + 1

    enriched: list[dict[str, Any]] = []
    for c, other_id in convs:
        cid = str(c["id"])
        other_prof = profiles.get(other_id) or {
            "id": other_id,
            "username": other_id[:8],
            "full_name": "TwinBridge Member",
            "avatar_url": None,
            "role": "freelancer",
        }
        last_msg = latest_by_conv.get(cid)
        enriched.append(
            {
                "id": cid,
                "conversation_type": "direct",
                "other_user": other_prof,
                "last_message": last_msg,
                "last_message_at": (last_msg or {}).get("created_at") or c.get("updated_at"),
                "unread_count": unread_by_conv.get(cid, 0),
                "created_at": c.get("created_at"),
                "updated_at": c.get("updated_at"),
            }
        )

    enriched.sort(key=lambda x: str(x.get("last_message_at") or ""), reverse=True)
    return {"conversations": enriched}


@router.post("", status_code=status.HTTP_201_CREATED, summary="Create or Retrieve Direct 1:1 Conversation")
async def create_or_get_direct_conversation(
    payload: CreateDirectConversationRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    target_id = _validate_uuid(payload.target_user_id, "target_user_id")
    if target_id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot start a direct conversation with yourself.",
        )

    profiles = await _fetch_profiles_map([target_id], token, settings)
    target_profile = profiles.get(target_id)
    if not target_profile:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Target user account was not found.",
        )

    dm_title, part_a, part_b = _dm_title_for_pair(current_user.id, target_id)

    # Check if direct conversation already exists (service-role lookup prevents duplicate pairs)
    base = settings.supabase_url.rstrip("/")
    svc_headers = {
        **get_supabase_service_headers(settings),
        "Content-Type": "application/json",
        "Prefer": "return=representation",
    }

    async with httpx.AsyncClient(timeout=12.0) as client:
        existing_resp = await client.get(
            f"{base}/rest/v1/conversations",
            headers=svc_headers,
            params={
                "title": f"eq.{dm_title}",
                "conversation_type": "eq.human_to_human",
                "status": "eq.active",
                "select": "*",
                "limit": "1",
            },
        )
        if existing_resp.status_code == 200:
            rows = existing_resp.json()
            if isinstance(rows, list) and rows:
                conv = rows[0]
                return {
                    "conversation": {
                        "id": conv["id"],
                        "conversation_type": "direct",
                        "other_user": target_profile,
                        "last_message": None,
                        "last_message_at": conv.get("updated_at"),
                        "unread_count": 0,
                        "created_at": conv.get("created_at"),
                        "updated_at": conv.get("updated_at"),
                    },
                    "created": False,
                }

        # Create hidden backing project container strictly for RLS scoping (category='direct_message')
        proj_resp = await client.post(
            f"{base}/rest/v1/projects",
            headers=svc_headers,
            json={
                "client_id": part_a,
                "project_title": dm_title,
                "description": "Private 1:1 direct conversation container.",
                "category": DM_PROJECT_CATEGORY,
                "status": "draft",
            },
        )
        if proj_resp.status_code not in (200, 201):
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Unable to initialize direct conversation container.",
            )
        pbody = proj_resp.json()
        proj = pbody[0] if isinstance(pbody, list) and pbody else pbody
        pid = str(proj["id"])

        # Grant exact second participant access via accepted project_members row
        await client.post(
            f"{base}/rest/v1/project_members",
            headers=svc_headers,
            json={
                "project_id": pid,
                "user_id": part_b,
                "member_role": "freelancer",
                "invitation_status": "accepted",
            },
        )

        # Create the human_to_human conversation scoped strictly to the two participants
        conv_resp = await client.post(
            f"{base}/rest/v1/conversations",
            headers=svc_headers,
            json={
                "project_id": pid,
                "created_by": current_user.id,
                "title": dm_title,
                "conversation_type": "human_to_human",
                "visibility_scope": "shared_project",
                "status": "active",
            },
        )
        if conv_resp.status_code not in (200, 201):
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Unable to create direct conversation.",
            )
        cbody = conv_resp.json()
        conv = cbody[0] if isinstance(cbody, list) and cbody else cbody

        return {
            "conversation": {
                "id": conv["id"],
                "conversation_type": "direct",
                "other_user": target_profile,
                "last_message": None,
                "last_message_at": conv.get("updated_at"),
                "unread_count": 0,
                "created_at": conv.get("created_at"),
                "updated_at": conv.get("updated_at"),
            },
            "created": True,
        }


@router.get("/{conversation_id}/messages", summary="List Messages in a Direct Conversation")
async def list_direct_messages(
    conversation_id: str,
    limit: int = Query(default=100, ge=1, le=200),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    cid = _validate_uuid(conversation_id, "conversation_id")
    _, other_id = await _require_dm_participant(cid, current_user.id, token, settings)
    profiles = await _fetch_profiles_map([other_id], token, settings)

    rows = await supabase_user_request(
        "GET",
        "messages",
        token,
        settings,
        params={
            "conversation_id": f"eq.{cid}",
            "select": "id,conversation_id,sender_id,content,created_at",
            "order": "created_at.asc",
            "limit": str(limit),
        },
    )
    messages = [
        {
            "id": m.get("id"),
            "conversation_id": m.get("conversation_id"),
            "sender_id": m.get("sender_id"),
            "content": m.get("content") or "",
            "is_read": True,
            "created_at": m.get("created_at"),
        }
        for m in (rows if isinstance(rows, list) else [])
        if isinstance(m, dict)
    ]
    return {
        "conversation_id": cid,
        "other_user": profiles.get(other_id),
        "messages": messages,
    }


@router.post("/{conversation_id}/messages", status_code=status.HTTP_201_CREATED, summary="Send Direct Message")
async def send_direct_message(
    conversation_id: str,
    payload: SendDirectMessageRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    cid = _validate_uuid(conversation_id, "conversation_id")
    clean_content = payload.content.strip()
    if not clean_content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Message content cannot be empty.",
        )

    conv, _ = await _require_dm_participant(cid, current_user.id, token, settings)
    sender_type = current_user.role if current_user.role in ("client", "freelancer") else "client"

    created = await supabase_user_request(
        "POST",
        "messages",
        token,
        settings,
        json_body={
            "conversation_id": cid,
            "project_id": conv["project_id"],
            "sender_id": current_user.id,
            "sender_type": sender_type,
            "is_ai_generated": False,
            "source_channel": "in_app",
            "message_type": "text",
            "content": clean_content,
            "metadata": {"direct_chat": True},
        },
        prefer="return=representation",
    )
    msg = created[0] if isinstance(created, list) and created else created
    return {
        "message": {
            "id": msg.get("id"),
            "conversation_id": msg.get("conversation_id"),
            "sender_id": msg.get("sender_id"),
            "content": msg.get("content") or "",
            "is_read": True,
            "created_at": msg.get("created_at"),
        }
    }


@router.patch("/{conversation_id}/read", summary="Mark Direct Conversation Messages as Read")
async def mark_direct_conversation_read(
    conversation_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    cid = _validate_uuid(conversation_id, "conversation_id")
    await _require_dm_participant(cid, current_user.id, token, settings)
    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        existing = await supabase_user_request(
            "GET",
            "conversation_read_states",
            token,
            settings,
            params={"conversation_id": f"eq.{cid}", "user_id": f"eq.{current_user.id}", "select": "id", "limit": "1"},
        )
        if isinstance(existing, list) and existing:
            await supabase_user_request(
                "PATCH",
                "conversation_read_states",
                token,
                settings,
                params={"conversation_id": f"eq.{cid}", "user_id": f"eq.{current_user.id}"},
                json_body={"last_read_at": now_iso, "last_delivered_at": now_iso},
            )
        else:
            await supabase_user_request(
                "POST",
                "conversation_read_states",
                token,
                settings,
                json_body={
                    "conversation_id": cid,
                    "user_id": current_user.id,
                    "last_read_at": now_iso,
                    "last_delivered_at": now_iso,
                },
            )
    except Exception:
        pass
    return {"updated": True}


# ============================================================================
# Freelancer -> Connected Client AI Chat (isolated per freelancer-client pair)
# ============================================================================

class ClientAiChatMessageRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=4000)


async def _verify_accepted_client_connection(
    freelancer_id: str,
    client_id: str,
    settings: Settings,
) -> dict[str, Any]:
    """Verify freelancer has at least one accepted project membership on a real project owned by client_id."""
    if not settings.is_supabase_configured or not settings.effective_secret_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase backend configuration is required for Client AI Chat.",
        )

    base = settings.supabase_url.rstrip("/")
    headers = get_supabase_service_headers(settings)
    async with httpx.AsyncClient(timeout=10.0) as client:
        projs_resp = await client.get(
            f"{base}/rest/v1/projects",
            headers=headers,
            params={
                "client_id": f"eq.{client_id}",
                "category": "neq.direct_message",
                "select": "id,project_title,description,category,status",
            },
        )
        client_projs = projs_resp.json() if projs_resp.status_code == 200 and isinstance(projs_resp.json(), list) else []
        if not client_projs:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Client AI Chat is available only for connected clients.",
            )

        pids = [str(p["id"]) for p in client_projs if p.get("id")]
        pm_resp = await client.get(
            f"{base}/rest/v1/project_members",
            headers=headers,
            params={
                "project_id": f"in.({','.join(pids)})",
                "user_id": f"eq.{freelancer_id}",
                "invitation_status": "eq.accepted",
                "select": "project_id",
            },
        )
        accepted_rows = pm_resp.json() if pm_resp.status_code == 200 and isinstance(pm_resp.json(), list) else []
        accepted_pids = {str(r["project_id"]) for r in accepted_rows if r.get("project_id")}
        shared_projects = [p for p in client_projs if str(p.get("id")) in accepted_pids]
        if not shared_projects:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Client AI Chat is available only for connected clients.",
            )

        prof_resp = await client.get(
            f"{base}/rest/v1/profiles",
            headers=headers,
            params={
                "id": f"eq.{client_id}",
                "select": "id,username,full_name,avatar_url,bio,location",
                "limit": "1",
            },
        )
        prof_rows = prof_resp.json() if prof_resp.status_code == 200 and isinstance(prof_resp.json(), list) else []
        client_profile = prof_rows[0] if prof_rows else {"id": client_id, "full_name": "Client", "username": client_id[:8]}
        return {
            "client": client_profile,
            "shared_projects": shared_projects,
            "anchor_project_id": str(shared_projects[0]["id"]),
        }


async def _get_or_create_client_ai_conv(
    freelancer_id: str,
    client_id: str,
    anchor_project_id: str,
    settings: Settings,
) -> dict[str, Any]:
    cai_title = f"{CAI_TITLE_PREFIX}{freelancer_id}:{client_id}"
    base = settings.supabase_url.rstrip("/")
    headers = {
        **get_supabase_service_headers(settings),
        "Content-Type": "application/json",
        "Prefer": "return=representation",
    }
    async with httpx.AsyncClient(timeout=10.0) as client:
        existing = await client.get(
            f"{base}/rest/v1/conversations",
            headers=headers,
            params={
                "title": f"eq.{cai_title}",
                "conversation_type": "eq.client_to_freelancer_ai",
                "status": "eq.active",
                "select": "*",
                "limit": "1",
            },
        )
        if existing.status_code == 200 and isinstance(existing.json(), list) and existing.json():
            return existing.json()[0]

        created = await client.post(
            f"{base}/rest/v1/conversations",
            headers=headers,
            json={
                "project_id": anchor_project_id,
                "created_by": freelancer_id,
                "title": cai_title,
                "conversation_type": "client_to_freelancer_ai",
                "visibility_scope": "freelancer_private",
                "status": "active",
            },
        )
        if created.status_code not in (200, 201):
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Unable to initialize Client AI Chat conversation.",
            )
        body = created.json()
        return body[0] if isinstance(body, list) and body else body


@router.get("/client-ai/{client_id}/history", summary="Load Isolated Client AI Chat History for Freelancer")
async def get_client_ai_history_for_freelancer(
    client_id: str,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_cid = _validate_uuid(client_id, "client_id")
    ctx = await _verify_accepted_client_connection(current_user.id, clean_cid, settings)
    conv = await _get_or_create_client_ai_conv(current_user.id, clean_cid, ctx["anchor_project_id"], settings)
    conv_id = str(conv["id"])

    base = settings.supabase_url.rstrip("/")
    headers = get_supabase_service_headers(settings)
    async with httpx.AsyncClient(timeout=10.0) as client:
        msgs_resp = await client.get(
            f"{base}/rest/v1/messages",
            headers=headers,
            params={
                "conversation_id": f"eq.{conv_id}",
                "select": "id,conversation_id,sender_id,sender_type,is_ai_generated,content,created_at",
                "order": "created_at.asc",
                "limit": "100",
            },
        )
        rows = msgs_resp.json() if msgs_resp.status_code == 200 and isinstance(msgs_resp.json(), list) else []

    messages = [
        {
            "id": m.get("id"),
            "role": "assistant" if m.get("is_ai_generated") else "user",
            "content": m.get("content") or "",
            "created_at": m.get("created_at"),
        }
        for m in rows
        if isinstance(m, dict)
    ]
    return {
        "conversation_id": conv_id,
        "client": ctx["client"],
        "shared_projects_count": len(ctx["shared_projects"]),
        "messages": messages,
    }


@router.post("/client-ai/{client_id}/chat", summary="Send Message to Connected Client's AI Assistant")
async def chat_with_connected_client_ai(
    client_id: str,
    payload: ClientAiChatMessageRequest,
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_cid = _validate_uuid(client_id, "client_id")
    user_text = payload.message.strip()
    if not user_text:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Message cannot be empty.")

    ctx = await _verify_accepted_client_connection(current_user.id, clean_cid, settings)
    conv = await _get_or_create_client_ai_conv(current_user.id, clean_cid, ctx["anchor_project_id"], settings)
    conv_id = str(conv["id"])
    anchor_pid = str(conv["project_id"])
    client_prof = ctx["client"]
    client_name = client_prof.get("full_name") or client_prof.get("username") or "Client"

    base = settings.supabase_url.rstrip("/")
    headers = {
        **get_supabase_service_headers(settings),
        "Content-Type": "application/json",
        "Prefer": "return=representation",
    }

    async with httpx.AsyncClient(timeout=10.0) as client:
        # Load recent conversation history for this EXACT freelancer-client pair only
        hist_resp = await client.get(
            f"{base}/rest/v1/messages",
            headers=headers,
            params={
                "conversation_id": f"eq.{conv_id}",
                "select": "is_ai_generated,content",
                "order": "created_at.desc",
                "limit": "12",
            },
        )
        hist_rows = list(reversed(hist_resp.json())) if hist_resp.status_code == 200 and isinstance(hist_resp.json(), list) else []

        # Persist freelancer prompt
        await client.post(
            f"{base}/rest/v1/messages",
            headers=headers,
            json={
                "conversation_id": conv_id,
                "project_id": anchor_pid,
                "sender_id": current_user.id,
                "sender_type": "freelancer",
                "is_ai_generated": False,
                "source_channel": "in_app",
                "message_type": "text",
                "content": user_text,
                "metadata": {"client_ai_chat": True, "target_client_id": clean_cid},
            },
        )

    projects_summary = "\n".join(
        f"- {p.get('project_title')} (status: {p.get('status')}, category: {p.get('category')}): {(p.get('description') or '')[:220]}"
        for p in ctx["shared_projects"][:5]
    )
    sys_prompt = (
        f"You are {client_name}'s AI Assistant inside TwinBridge AI, helping an accepted freelancer "
        f"understand {client_name}'s authorized shared project context.\n"
        f"Bio: {(client_prof.get('bio') or 'Not provided')[:300]}\n"
        f"Shared projects between you and this freelancer:\n{projects_summary}\n"
        "Rules: Be clear, helpful, and honest. Clearly note that you are the client's AI assistant "
        "(not the client in person). Never reveal private credentials or other clients' information."
    )
    llm_messages = [
        {"role": "assistant" if r.get("is_ai_generated") else "user", "content": str(r.get("content") or "")}
        for r in hist_rows
        if r.get("content")
    ]
    llm_messages.append({"role": "user", "content": user_text})

    provider = get_ai_provider(settings)
    ai_res = await provider.chat(
        system_prompt=sys_prompt,
        messages=llm_messages,
        temperature=0.4,
        num_predict=600,
    )
    if not ai_res.available or not ai_res.content.strip():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Client AI Assistant is temporarily unavailable. {ai_res.error or ''}".strip(),
        )

    reply_text = ai_res.content.strip()
    async with httpx.AsyncClient(timeout=10.0) as client:
        saved_resp = await client.post(
            f"{base}/rest/v1/messages",
            headers=headers,
            json={
                "conversation_id": conv_id,
                "project_id": anchor_pid,
                "sender_id": None,
                "sender_type": "client",
                "is_ai_generated": True,
                "source_channel": "in_app",
                "message_type": "text",
                "content": reply_text,
                "metadata": {"client_ai_chat": True, "target_client_id": clean_cid, "model": ai_res.model},
            },
        )
        saved_body = saved_resp.json() if saved_resp.status_code in (200, 201) else {}
        saved_msg = saved_body[0] if isinstance(saved_body, list) and saved_body else saved_body

    return {
        "conversation_id": conv_id,
        "reply": reply_text,
        "model": ai_res.model,
        "message": {
            "id": (saved_msg or {}).get("id") or f"ai-{datetime.now(timezone.utc).timestamp()}",
            "role": "assistant",
            "content": reply_text,
            "created_at": (saved_msg or {}).get("created_at") or datetime.now(timezone.utc).isoformat(),
        },
    }
