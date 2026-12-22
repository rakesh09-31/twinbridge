from datetime import datetime, timezone
from time import time
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
import httpx

from app.core.auth import get_bearer_token, get_current_user, get_supabase_service_headers
from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser
from app.schemas.chat import (
    CreateOrGetConversationRequest,
    MarkConversationReadRequest,
    SendMessageRequest,
)
from app.api.routes.domain import (
    _create_signed_url_for_caller,
    _sanitize_filename,
    _validate_safe_storage_path,
    _validate_uuid,
    supabase_storage_request,
    supabase_user_request,
)
from app.services.learning_engine import analyze_human_chat_for_owner
from app.services.notification_engine import create_in_app_notification_service

router = APIRouter(prefix="/conversations", tags=["chat"])

PHASE4_MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
PHASE4_ALLOWED_ATTACHMENT_MIMES = {
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
    "application/pdf",
    "text/plain",
    "text/csv",
    "text/markdown",
    "application/json",
    "application/zip",
    "application/x-zip-compressed",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


async def _get_accessible_conversation(
    conversation_id: str,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    clean_cid = _validate_uuid(conversation_id, "conversation_id")
    rows = await supabase_user_request(
        "GET",
        "conversations",
        token,
        settings,
        params={"id": f"eq.{clean_cid}", "select": "*", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Conversation not found or access denied.",
        )
    return rows[0]


async def _verify_project_participant(
    project_id: str,
    user_id: str,
    token: str,
    settings: Settings,
) -> dict[str, Any]:
    """Verify caller owns the project or has an accepted project_members row (blocks public-only browsers)."""
    rows = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"id": f"eq.{project_id}", "select": "id,client_id,project_title,status,visibility", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to access conversations for this project.",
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
            "project_id": f"eq.{project_id}",
            "user_id": f"eq.{user_id}",
            "invitation_status": "eq.accepted",
            "select": "id,member_role",
            "limit": "1",
        },
    )
    if not isinstance(members, list) or not members:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the project owner or accepted project members can start a project conversation.",
        )
    return project


async def _fetch_public_identities(
    user_ids: list[str],
    settings: Settings,
) -> dict[str, dict[str, Any]]:
    clean_ids = sorted({uid for uid in user_ids if uid})
    if not clean_ids or not settings.is_username_login_configured:
        return {}
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
                params={"id": f"in.({','.join(clean_ids)})", "select": "id,username,full_name,role,primary_skill,avatar_url"},
                headers=get_supabase_service_headers(settings),
            )
            if resp.status_code != 200:
                return {}
            rows = resp.json()
    except httpx.HTTPError:
        return {}
    return {str(r["id"]): r for r in rows if isinstance(r, dict) and r.get("id")}


async def _upsert_read_state(
    conversation_id: str,
    user_id: str,
    token: str,
    settings: Settings,
    *,
    ack_type: str,
    last_read_message_id: str | None = None,
) -> dict[str, Any] | None:
    now_iso = datetime.now(timezone.utc).isoformat()
    body: dict[str, Any] = {
        "conversation_id": conversation_id,
        "user_id": user_id,
        "last_delivered_at": now_iso,
    }
    if ack_type == "read":
        body["last_read_at"] = now_iso
        if last_read_message_id:
            body["last_read_message_id"] = last_read_message_id

    try:
        rows = await supabase_user_request(
            "POST",
            "conversation_read_states",
            token,
            settings,
            params={"on_conflict": "conversation_id,user_id"},
            json_body=body,
            prefer="resolution=merge-duplicates,return=representation",
        )
        return rows[0] if isinstance(rows, list) and rows else None
    except HTTPException:
        return None


def _compute_delivery_status(
    message: dict[str, Any],
    other_read_states: list[dict[str, Any]],
) -> str:
    msg_ts = str(message.get("created_at") or "")
    for rs in other_read_states:
        last_read_at = rs.get("last_read_at")
        if isinstance(last_read_at, str) and last_read_at >= msg_ts:
            return "read"
    for rs in other_read_states:
        last_delivered_at = rs.get("last_delivered_at")
        if isinstance(last_delivered_at, str) and last_delivered_at >= msg_ts:
            return "delivered"
    return "sent"


async def _compute_unread_map(
    conversations: list[dict[str, Any]],
    current_user_id: str,
    token: str,
    settings: Settings,
) -> tuple[dict[str, int], dict[str, dict[str, Any]]]:
    conv_ids = [str(c["id"]) for c in conversations if isinstance(c, dict) and c.get("id")]
    if not conv_ids:
        return {}, {}

    id_filter = f"in.({','.join(conv_ids)})"
    read_rows = await supabase_user_request(
        "GET",
        "conversation_read_states",
        token,
        settings,
        params={"conversation_id": id_filter, "user_id": f"eq.{current_user_id}", "select": "*"},
    )
    read_by_conv = {
        str(r["conversation_id"]): str(r.get("last_read_at") or "")
        for r in (read_rows if isinstance(read_rows, list) else [])
        if isinstance(r, dict) and r.get("conversation_id")
    }

    msg_rows = await supabase_user_request(
        "GET",
        "messages",
        token,
        settings,
        params={
            "conversation_id": id_filter,
            "select": "id,conversation_id,sender_id,sender_type,content,message_type,created_at",
            "order": "created_at.desc",
            "limit": "400",
        },
    )

    unread_by_conv = {cid: 0 for cid in conv_ids}
    latest_by_conv: dict[str, dict[str, Any]] = {}
    for m in msg_rows if isinstance(msg_rows, list) else []:
        cid = str(m.get("conversation_id") or "")
        if cid not in unread_by_conv:
            continue
        if cid not in latest_by_conv:
            latest_by_conv[cid] = m
        if str(m.get("sender_id") or "") == current_user_id:
            continue
        last_read = read_by_conv.get(cid, "")
        if not last_read or str(m.get("created_at") or "") > last_read:
            unread_by_conv[cid] += 1

    return unread_by_conv, latest_by_conv


@router.get("", summary="List Authorized Human-to-Human Project Conversations")
async def list_conversations(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> list[dict[str, Any]]:
    convs = await supabase_user_request(
        "GET",
        "conversations",
        token,
        settings,
        params={
            "conversation_type": "eq.human_to_human",
            "visibility_scope": "eq.shared_project",
            "status": "eq.active",
            "select": "*",
            "order": "updated_at.desc",
        },
    )
    conv_list = [
        c
        for c in (convs if isinstance(convs, list) else [])
        if isinstance(c, dict) and not str(c.get("title") or "").startswith("DM:")
    ]
    if not conv_list:
        return []

    project_ids = sorted({str(c["project_id"]) for c in conv_list if c.get("project_id")})
    projects = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"id": f"in.({','.join(project_ids)})", "select": "id,project_title,status,client_id,category"},
    )
    proj_by_id = {str(p["id"]): p for p in (projects if isinstance(projects, list) else []) if isinstance(p, dict)}

    members = await supabase_user_request(
        "GET",
        "project_members",
        token,
        settings,
        params={
            "project_id": f"in.({','.join(project_ids)})",
            "invitation_status": "eq.accepted",
            "select": "project_id,user_id,member_role",
        },
    )
    member_rows = members if isinstance(members, list) else []
    all_uids = [str(p.get("client_id")) for p in proj_by_id.values() if p.get("client_id")] + [
        str(m.get("user_id")) for m in member_rows if m.get("user_id")
    ]
    identities = await _fetch_public_identities(all_uids, settings)
    unread_map, latest_map = await _compute_unread_map(conv_list, current_user.id, token, settings)

    enriched: list[dict[str, Any]] = []
    for c in conv_list:
        cid = str(c["id"])
        pid = str(c["project_id"])
        proj = proj_by_id.get(pid)
        participants: list[dict[str, Any]] = []
        if proj and proj.get("client_id"):
            uid = str(proj["client_id"])
            ident = identities.get(uid, {})
            participants.append(
                {
                    "user_id": uid,
                    "role": "client",
                    "username": ident.get("username"),
                    "full_name": ident.get("full_name") or "Project Client",
                    "avatar_url": ident.get("avatar_url"),
                }
            )
        for m in member_rows:
            if str(m.get("project_id")) == pid and str(m.get("user_id")) != str(proj.get("client_id") if proj else ""):
                uid = str(m["user_id"])
                ident = identities.get(uid, {})
                participants.append(
                    {
                        "user_id": uid,
                        "role": m.get("member_role") or "freelancer",
                        "username": ident.get("username"),
                        "full_name": ident.get("full_name") or "Collaborator",
                        "avatar_url": ident.get("avatar_url"),
                    }
                )

        enriched.append(
            {
                **c,
                "project": proj,
                "participants": participants,
                "last_message": latest_map.get(cid),
                "unread_count": unread_map.get(cid, 0),
            }
        )
    return enriched


@router.get("/unread-counts", summary="Get Unread Message Counts")
async def get_unread_counts(
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    convs = await supabase_user_request(
        "GET",
        "conversations",
        token,
        settings,
        params={
            "conversation_type": "eq.human_to_human",
            "visibility_scope": "eq.shared_project",
            "status": "eq.active",
            "select": "id,project_id",
        },
    )
    conv_list = [
        c
        for c in (convs if isinstance(convs, list) else [])
        if isinstance(c, dict) and not str(c.get("title") or "").startswith("DM:")
    ]
    unread_map, _ = await _compute_unread_map(conv_list, current_user.id, token, settings)
    return {
        "total_unread": sum(unread_map.values()),
        "by_conversation": unread_map,
    }


@router.post("", status_code=status.HTTP_201_CREATED, summary="Create or Retrieve Project Conversation")
async def create_or_get_project_conversation(
    payload: CreateOrGetConversationRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    clean_pid = _validate_uuid(payload.project_id, "project_id")
    project = await _verify_project_participant(clean_pid, current_user.id, token, settings)

    existing = await supabase_user_request(
        "GET",
        "conversations",
        token,
        settings,
        params={
            "project_id": f"eq.{clean_pid}",
            "conversation_type": "eq.human_to_human",
            "visibility_scope": "eq.shared_project",
            "status": "eq.active",
            "select": "*",
            "limit": "1",
        },
    )
    if isinstance(existing, list) and existing:
        return {"conversation": existing[0], "created": False}

    conv_title = payload.title or f"{project.get('project_title', 'Project')} — Direct Chat"
    try:
        created = await supabase_user_request(
            "POST",
            "conversations",
            token,
            settings,
            json_body={
                "project_id": clean_pid,
                "created_by": current_user.id,
                "title": conv_title[:200],
                "conversation_type": "human_to_human",
                "visibility_scope": "shared_project",
                "status": "active",
            },
            prefer="return=representation",
        )
        conv = created[0] if isinstance(created, list) and created else created
        return {"conversation": conv, "created": True}
    except HTTPException:
        # Handle concurrent creation colliding on uq_conversations_project_human_active cleanly
        retry = await supabase_user_request(
            "GET",
            "conversations",
            token,
            settings,
            params={
                "project_id": f"eq.{clean_pid}",
                "conversation_type": "eq.human_to_human",
                "visibility_scope": "eq.shared_project",
                "status": "eq.active",
                "select": "*",
                "limit": "1",
            },
        )
        if isinstance(retry, list) and retry:
            return {"conversation": retry[0], "created": False}
        raise


@router.get("/{conversation_id}", summary="Get Conversation Details")
async def get_conversation_detail(
    conversation_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    conv = await _get_accessible_conversation(conversation_id, token, settings)
    pid = str(conv["project_id"])
    projects = await supabase_user_request(
        "GET",
        "projects",
        token,
        settings,
        params={"id": f"eq.{pid}", "select": "id,project_title,status,client_id,category", "limit": "1"},
    )
    project = projects[0] if isinstance(projects, list) and projects else None

    members = await supabase_user_request(
        "GET",
        "project_members",
        token,
        settings,
        params={"project_id": f"eq.{pid}", "invitation_status": "eq.accepted", "select": "user_id,member_role"},
    )
    member_rows = members if isinstance(members, list) else []
    uids = ([str(project["client_id"])] if project and project.get("client_id") else []) + [
        str(m["user_id"]) for m in member_rows if m.get("user_id")
    ]
    identities = await _fetch_public_identities(uids, settings)

    participants: list[dict[str, Any]] = []
    if project and project.get("client_id"):
        uid = str(project["client_id"])
        ident = identities.get(uid, {})
        participants.append(
            {
                "user_id": uid,
                "role": "client",
                "username": ident.get("username"),
                "full_name": ident.get("full_name") or "Project Client",
                "avatar_url": ident.get("avatar_url"),
            }
        )
    for m in member_rows:
        uid = str(m.get("user_id") or "")
        if uid and (not project or uid != str(project.get("client_id"))):
            ident = identities.get(uid, {})
            participants.append(
                {
                    "user_id": uid,
                    "role": m.get("member_role") or "freelancer",
                    "username": ident.get("username"),
                    "full_name": ident.get("full_name") or "Collaborator",
                    "avatar_url": ident.get("avatar_url"),
                }
            )

    read_states = await supabase_user_request(
        "GET",
        "conversation_read_states",
        token,
        settings,
        params={"conversation_id": f"eq.{conv['id']}", "select": "*"},
    )

    return {
        "conversation": conv,
        "project": project,
        "participants": participants,
        "read_states": read_states if isinstance(read_states, list) else [],
    }


@router.get("/{conversation_id}/messages", summary="Get Paginated Conversation Messages")
async def get_conversation_messages(
    conversation_id: str,
    limit: int = Query(default=40, ge=1, le=100),
    before: str | None = Query(default=None),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    conv = await _get_accessible_conversation(conversation_id, token, settings)
    params: dict[str, str] = {
        "conversation_id": f"eq.{conv['id']}",
        "select": "*",
        "order": "created_at.desc",
        "limit": str(limit + 1),
    }
    if before and before.strip():
        params["created_at"] = f"lt.{before.strip()}"

    rows = await supabase_user_request("GET", "messages", token, settings, params=params)
    raw_list = rows if isinstance(rows, list) else []
    has_more = len(raw_list) > limit
    page_desc = raw_list[:limit]
    page_asc = list(reversed(page_desc))

    # Record caller delivery acknowledgement without marking messages as read
    await _upsert_read_state(str(conv["id"]), current_user.id, token, settings, ack_type="delivered")

    read_states = await supabase_user_request(
        "GET",
        "conversation_read_states",
        token,
        settings,
        params={"conversation_id": f"eq.{conv['id']}", "select": "*"},
    )
    other_states = [
        rs
        for rs in (read_states if isinstance(read_states, list) else [])
        if isinstance(rs, dict) and str(rs.get("user_id") or "") != current_user.id
    ]

    msg_ids = [str(m["id"]) for m in page_asc if isinstance(m, dict) and m.get("id")]
    attachments_by_msg: dict[str, list[dict[str, Any]]] = {}
    if msg_ids:
        att_rows = await supabase_user_request(
            "GET",
            "message_attachments",
            token,
            settings,
            params={"message_id": f"in.({','.join(msg_ids)})", "select": "*", "order": "created_at.asc"},
        )
        for att in att_rows if isinstance(att_rows, list) else []:
            mid = str(att.get("message_id") or "")
            signed = await _create_signed_url_for_caller(
                "project-attachments", str(att.get("file_url") or ""), 3600, token, settings
            )
            attachments_by_msg.setdefault(mid, []).append({**att, "signed_url": signed})

    sender_ids = [str(m["sender_id"]) for m in page_asc if m.get("sender_id")]
    identities = await _fetch_public_identities(sender_ids, settings)

    messages_out: list[dict[str, Any]] = []
    for m in page_asc:
        mid = str(m["id"])
        sid = str(m.get("sender_id") or "")
        ident = identities.get(sid, {})
        is_own = sid == current_user.id
        messages_out.append(
            {
                **m,
                "sender_username": ident.get("username"),
                "sender_full_name": ident.get("full_name"),
                "sender_avatar_url": ident.get("avatar_url"),
                "attachments": attachments_by_msg.get(mid, []),
                "delivery_status": _compute_delivery_status(m, other_states) if is_own else "delivered",
            }
        )

    return {
        "conversation_id": conv["id"],
        "messages": messages_out,
        "has_more": has_more,
        "oldest_timestamp": page_asc[0]["created_at"] if page_asc else None,
        "read_states": read_states if isinstance(read_states, list) else [],
    }


@router.post("/{conversation_id}/messages", status_code=status.HTTP_201_CREATED, summary="Send Human Message")
async def send_conversation_message(
    conversation_id: str,
    payload: SendMessageRequest,
    background_tasks: BackgroundTasks,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    if current_user.role not in ("client", "freelancer"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only verified client or freelancer accounts can send messages.",
        )

    conv = await _get_accessible_conversation(conversation_id, token, settings)
    project_id = str(conv["project_id"])

    if payload.reply_to_message_id:
        _validate_uuid(payload.reply_to_message_id, "reply_to_message_id")

    validated_attachments: list[dict[str, Any]] = []
    for att in payload.attachments:
        clean_path = _validate_safe_storage_path(att.file_url)
        if not clean_path.startswith(f"{project_id}/"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Attachment path does not belong to this conversation's project.",
            )
        if att.file_type.lower().startswith(("audio/", "video/")):
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="Audio and video attachments are not enabled in Phase 4.",
            )
        validated_attachments.append(
            {
                "file_name": att.file_name,
                "file_url": clean_path,
                "file_type": att.file_type,
                "file_size": att.file_size,
            }
        )

    msg_type = "file" if validated_attachments else payload.message_type
    msg_body = {
        "conversation_id": str(conv["id"]),
        "project_id": project_id,
        "sender_id": current_user.id,
        "sender_type": current_user.role,
        "is_ai_generated": False,
        "source_channel": "in_app",
        "message_type": msg_type,
        "content": payload.content,
        "attachment_url": validated_attachments[0]["file_url"] if validated_attachments else None,
        **({"reply_to_message_id": payload.reply_to_message_id} if payload.reply_to_message_id else {}),
    }

    created_msgs = await supabase_user_request(
        "POST",
        "messages",
        token,
        settings,
        json_body=msg_body,
        prefer="return=representation",
    )
    msg = created_msgs[0] if isinstance(created_msgs, list) and created_msgs else created_msgs

    inserted_attachments: list[dict[str, Any]] = []
    if validated_attachments and isinstance(msg, dict) and msg.get("id"):
        att_payload = [
            {
                "message_id": msg["id"],
                "file_name": a["file_name"],
                "file_url": a["file_url"],
                "file_type": a["file_type"],
                "file_size": a["file_size"],
                "uploaded_by": current_user.id,
            }
            for a in validated_attachments
        ]
        att_rows = await supabase_user_request(
            "POST",
            "message_attachments",
            token,
            settings,
            json_body=att_payload,
            prefer="return=representation",
        )
        for att in att_rows if isinstance(att_rows, list) else []:
            signed = await _create_signed_url_for_caller(
                "project-attachments", str(att.get("file_url") or ""), 3600, token, settings
            )
            inserted_attachments.append({**att, "signed_url": signed})

    # Sender has implicitly read up to their own newly sent message
    if isinstance(msg, dict) and msg.get("id"):
        await _upsert_read_state(
            str(conv["id"]),
            current_user.id,
            token,
            settings,
            ack_type="read",
            last_read_message_id=str(msg["id"]),
        )

    # Autonomous learning from human-to-human chat (strictly attributed to author role)
    if msg_type == "text" and payload.content.strip():
        msg_id_str = str(msg["id"]) if isinstance(msg, dict) and msg.get("id") else None
        try:
            saved_det = await analyze_human_chat_for_owner(
                sender_role=current_user.role,
                sender_id=current_user.id,
                project_id=project_id,
                conversation_id=str(conv["id"]),
                message_id=msg_id_str,
                content=payload.content,
                token=token,
                settings=settings,
                use_llm=False,
                db_fn=supabase_user_request,
            )
            if (
                not saved_det
                and settings.is_supabase_configured
                and "example.supabase.co" not in settings.supabase_url
            ):
                background_tasks.add_task(
                    analyze_human_chat_for_owner,
                    sender_role=current_user.role,
                    sender_id=current_user.id,
                    project_id=project_id,
                    conversation_id=str(conv["id"]),
                    message_id=msg_id_str,
                    content=payload.content,
                    token=token,
                    settings=settings,
                    use_llm=True,
                )
        except Exception:
            pass

    # Notify other conversation participants (recipient only, idempotent)
    if isinstance(msg, dict) and msg.get("id"):
        try:
            member_rows = await _get_project_members(project_id, token, settings)
            recipient_ids: set[str] = set()
            if project and project.get("client_id"):
                recipient_ids.add(str(project["client_id"]))
            for m in member_rows:
                if m.get("user_id"):
                    recipient_ids.add(str(m["user_id"]))
            recipient_ids.discard(current_user.id)
            sender_label = current_user.full_name or current_user.username or "Someone"
            preview = (payload.content.strip() or "Sent an attachment")[:180]
            conv_id_str = str(conv["id"])
            msg_id_str = str(msg["id"])
            for rid in recipient_ids:
                background_tasks.add_task(
                    create_in_app_notification_service,
                    settings=settings,
                    recipient_user_id=rid,
                    event_type="new_message",
                    category="communication",
                    title=f"New message from {sender_label}",
                    message=preview,
                    action_url=f"/app/messages/{conv_id_str}",
                    idempotency_key=f"msg:{msg_id_str}:{rid}",
                    project_id=project_id,
                    entity_type="message",
                    entity_id=msg_id_str,
                    metadata={
                        "sender_id": current_user.id,
                        "sender_name": sender_label,
                        "sender_username": current_user.username,
                        "sender_avatar_url": getattr(current_user, "avatar_url", None),
                        "conversation_id": conv_id_str,
                    },
                )
        except Exception:
            pass

    return {
        **(msg if isinstance(msg, dict) else {}),
        "sender_username": current_user.username,
        "sender_full_name": current_user.full_name,
        "sender_avatar_url": getattr(current_user, "avatar_url", None),
        "attachments": inserted_attachments,
        "delivery_status": "sent",
    }


@router.patch("/{conversation_id}/read", summary="Update Conversation Delivery or Read State")
async def mark_conversation_read(
    conversation_id: str,
    payload: MarkConversationReadRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    conv = await _get_accessible_conversation(conversation_id, token, settings)
    msg_id: str | None = None
    if payload.last_read_message_id:
        clean_mid = _validate_uuid(payload.last_read_message_id, "last_read_message_id")
        found = await supabase_user_request(
            "GET",
            "messages",
            token,
            settings,
            params={"id": f"eq.{clean_mid}", "conversation_id": f"eq.{conv['id']}", "select": "id", "limit": "1"},
        )
        if not isinstance(found, list) or not found:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Referenced message not found in this conversation.",
            )
        msg_id = clean_mid

    state = await _upsert_read_state(
        str(conv["id"]),
        current_user.id,
        token,
        settings,
        ack_type=payload.ack_type,
        last_read_message_id=msg_id,
    )
    return {"updated": True, "read_state": state}


@router.post(
    "/{conversation_id}/attachments/upload",
    status_code=status.HTTP_201_CREATED,
    summary="Upload Private Chat Attachment",
)
async def upload_conversation_attachment(
    conversation_id: str,
    request: Request,
    filename: str = Query(..., min_length=1, max_length=255),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    conv = await _get_accessible_conversation(conversation_id, token, settings)
    project_id = str(conv["project_id"])

    raw_bytes = await request.body()
    if not raw_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Attachment payload is empty.")
    if len(raw_bytes) > PHASE4_MAX_ATTACHMENT_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="Attachment exceeds the 25 MB limit.",
        )

    content_type = (request.headers.get("content-type") or "application/octet-stream").split(";")[0].strip().lower()
    if content_type not in PHASE4_ALLOWED_ATTACHMENT_MIMES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Attachment type '{content_type}' is not allowed in Phase 4 chat.",
        )

    safe_name = _sanitize_filename(filename)
    object_path = f"{project_id}/{int(time() * 1000)}_{safe_name}"
    encoded_path = quote(object_path, safe="/")

    await supabase_storage_request(
        "POST",
        f"object/project-attachments/{encoded_path}",
        token,
        settings,
        raw_bytes=raw_bytes,
        content_type=content_type,
        extra_headers={"x-upsert": "true"},
    )
    signed_url = await _create_signed_url_for_caller(
        "project-attachments", object_path, 3600, token, settings
    )
    return {
        "bucket": "project-attachments",
        "file_name": safe_name,
        "file_url": object_path,
        "file_type": content_type,
        "file_size": len(raw_bytes),
        "signed_url": signed_url,
    }


@router.get(
    "/{conversation_id}/attachments/{attachment_id}/url",
    summary="Get Authorized Signed URL for Conversation Attachment",
)
async def get_conversation_attachment_url(
    conversation_id: str,
    attachment_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    _ = current_user
    conv = await _get_accessible_conversation(conversation_id, token, settings)
    clean_aid = _validate_uuid(attachment_id, "attachment_id")

    att_rows = await supabase_user_request(
        "GET",
        "message_attachments",
        token,
        settings,
        params={"id": f"eq.{clean_aid}", "select": "*", "limit": "1"},
    )
    if not isinstance(att_rows, list) or not att_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found or access denied.")
    att = att_rows[0]

    msg_rows = await supabase_user_request(
        "GET",
        "messages",
        token,
        settings,
        params={
            "id": f"eq.{att['message_id']}",
            "conversation_id": f"eq.{conv['id']}",
            "select": "id,project_id",
            "limit": "1",
        },
    )
    if not isinstance(msg_rows, list) or not msg_rows:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Attachment does not belong to this conversation.",
        )

    clean_path = _validate_safe_storage_path(str(att.get("file_url") or ""))
    signed_url = await _create_signed_url_for_caller("project-attachments", clean_path, 3600, token, settings)
    if not signed_url:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Unable to sign attachment URL.")

    return {
        "attachment_id": clean_aid,
        "file_name": att.get("file_name"),
        "file_type": att.get("file_type"),
        "signed_url": signed_url,
        "expires_in": 3600,
    }
