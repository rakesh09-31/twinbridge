"""Development-only Demo Accounts & Connection Status API (disabled in production)."""

from __future__ import annotations

from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, status

from app.core.config import Settings, get_settings

router = APIRouter(prefix="/dev", tags=["dev-demo"])

DEMO_USERNAMES = [
    "rohan_client",
    "ananya_client",
    "vikram_client",
    "arjun_dev",
    "priya_python",
    "kiran_design",
    "rahul_fullstack",
]


@router.get("/demo-status")
async def get_demo_environment_status(
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Return live DB status of demo accounts, projects, memberships, and chat (dev only)."""
    if settings.environment.strip().lower() not in {"development", "dev", "local"}:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not available in production.")

    secret = settings.effective_secret_key
    if not settings.is_supabase_configured or not secret:
        return {"environment": settings.environment, "configured": False, "accounts": [], "connections": []}

    headers = {"apikey": secret, "Authorization": f"Bearer {secret}"}
    async with httpx.AsyncClient(timeout=10.0) as client:
        prof_res = await client.get(
            f"{settings.supabase_url}/rest/v1/profiles",
            headers=headers,
            params={
                "username": f"in.({','.join(DEMO_USERNAMES)})",
                "select": "id,username,full_name,email,role,primary_skill,skills",
            },
        )
        profiles = prof_res.json() if prof_res.status_code == 200 and isinstance(prof_res.json(), list) else []
        by_id = {p["id"]: p for p in profiles}
        client_ids = [p["id"] for p in profiles if p.get("role") == "client"]

        projects: list[dict[str, Any]] = []
        members: list[dict[str, Any]] = []
        conversations: list[dict[str, Any]] = []
        if client_ids:
            p_res = await client.get(
                f"{settings.supabase_url}/rest/v1/projects",
                headers=headers,
                params={"client_id": f"in.({','.join(client_ids)})", "select": "id,project_title,client_id,status"},
            )
            projects = p_res.json() if p_res.status_code == 200 and isinstance(p_res.json(), list) else []
            pids = [p["id"] for p in projects]
            if pids:
                m_res = await client.get(
                    f"{settings.supabase_url}/rest/v1/project_members",
                    headers=headers,
                    params={"project_id": f"in.({','.join(pids)})", "select": "project_id,user_id,invitation_status"},
                )
                members = m_res.json() if m_res.status_code == 200 and isinstance(m_res.json(), list) else []
                c_res = await client.get(
                    f"{settings.supabase_url}/rest/v1/conversations",
                    headers=headers,
                    params={"project_id": f"in.({','.join(pids)})", "select": "id,project_id,conversation_type"},
                )
                conversations = c_res.json() if c_res.status_code == 200 and isinstance(c_res.json(), list) else []

    connections = []
    for proj in projects:
        c_prof = by_id.get(proj["client_id"], {})
        proj_members = [m for m in members if m["project_id"] == proj["id"]]
        proj_convs = [c for c in conversations if c["project_id"] == proj["id"]]
        for pm in proj_members:
            f_prof = by_id.get(pm["user_id"], {})
            connections.append(
                {
                    "project_id": proj["id"],
                    "project_title": proj["title"],
                    "project_status": proj["status"],
                    "client_username": c_prof.get("username"),
                    "client_name": c_prof.get("full_name"),
                    "freelancer_username": f_prof.get("username"),
                    "freelancer_name": f_prof.get("full_name"),
                    "invitation_status": pm["invitation_status"],
                    "direct_chat_active": len(proj_convs) > 0,
                }
            )

    return {
        "environment": settings.environment,
        "configured": True,
        "accounts": profiles,
        "projects": projects,
        "connections": connections,
    }
