"""Opt-in idempotent prototype network & project seeding for newly registered dev/demo accounts.

Safety guarantees:
- NEVER runs unless BOTH:
  1. ENVIRONMENT is one of {'development', 'dev', 'local'}
  2. ENABLE_DEMO_AUTO_SEED is explicitly True
- Never connects unrelated real production users.
- Never duplicates projects or project_members rows on repeated calls.
- Never changes account roles, passwords, or existing user data.
"""

from __future__ import annotations

import logging
from typing import Any

import httpx

from app.core.auth import get_supabase_service_headers
from app.core.config import Settings

logger = logging.getLogger(__name__)

DESIGNATED_DEMO_CLIENT_USERNAMES = ("rohan_client", "ananya_client", "vikram_client")
DESIGNATED_DEMO_FREELANCER_USERNAMES = ("rahul_fullstack", "kiran_design", "arjun_dev")

STARTER_CLIENT_PROJECTS: tuple[dict[str, Any], ...] = (
    {
        "project_title": "Modern E-Commerce Web App",
        "description": "Responsive storefront with product catalog, cart, checkout flow, and order dashboard.",
        "category": "web_development",
        "status": "active",
        "budget_min": 1500,
        "budget_max": 3500,
        "currency": "USD",
        "freelancers": ("arjun_dev", "rahul_fullstack"),
    },
    {
        "project_title": "Brand Identity & UI Design System",
        "description": "Design system, Figma component library, and responsive web mockups for product launch.",
        "category": "ui_ux_design",
        "status": "draft",
        "budget_min": 800,
        "budget_max": 1800,
        "currency": "USD",
        "freelancers": ("kiran_design",),
    },
    {
        "project_title": "AI Workflow Automation Prototype",
        "description": "Internal automation dashboard connecting React frontend, FastAPI backend, and Gemini workflows.",
        "category": "ai_ml",
        "status": "clarifying",
        "budget_min": 2000,
        "budget_max": 4500,
        "currency": "USD",
        "freelancers": ("rahul_fullstack",),
    },
)


def is_demo_auto_seed_allowed(settings: Settings) -> bool:
    """Return True only in explicit development/demo mode with Supabase secret key configured."""
    env_name = settings.environment.strip().lower()
    return (
        bool(settings.enable_demo_auto_seed)
        and env_name in {"development", "dev", "local"}
        and settings.is_username_login_configured
    )


async def seed_prototype_network_for_user(
    *,
    user_id: str,
    role: str,
    settings: Settings,
    http_client: httpx.AsyncClient | None = None,
) -> dict[str, int]:
    """Idempotently seed demo projects and accepted connections for a new prototype account."""
    summary = {"projects_created": 0, "memberships_created": 0}
    if not user_id or role not in {"client", "freelancer"} or not is_demo_auto_seed_allowed(settings):
        return summary

    base = settings.supabase_url.rstrip("/")
    headers = {
        **get_supabase_service_headers(settings),
        "Content-Type": "application/json",
        "Prefer": "return=representation",
    }

    async def _run(client: httpx.AsyncClient) -> dict[str, int]:
        if role == "freelancer":
            # Look up designated demo clients and their existing projects
            clients_resp = await client.get(
                f"{base}/rest/v1/profiles",
                headers=headers,
                params={
                    "username": f"in.({','.join(DESIGNATED_DEMO_CLIENT_USERNAMES)})",
                    "role": "eq.client",
                    "select": "id,username",
                },
            )
            if clients_resp.status_code != 200:
                return summary
            client_ids = [str(r["id"]) for r in clients_resp.json() if r.get("id")]
            if not client_ids:
                return summary

            projs_resp = await client.get(
                f"{base}/rest/v1/projects",
                headers=headers,
                params={
                    "client_id": f"in.({','.join(client_ids)})",
                    "select": "id,client_id,project_title",
                    "limit": "20",
                },
            )
            if projs_resp.status_code != 200:
                return summary
            # Pick at most one project per demo client for a clean initial network
            seen_clients: set[str] = set()
            target_pids: list[str] = []
            for p in projs_resp.json():
                cid = str(p.get("client_id") or "")
                pid = str(p.get("id") or "")
                if pid and cid and cid not in seen_clients:
                    seen_clients.add(cid)
                    target_pids.append(pid)

            existing_resp = await client.get(
                f"{base}/rest/v1/project_members",
                headers=headers,
                params={"user_id": f"eq.{user_id}", "select": "project_id"},
            )
            existing_pids = {
                str(r["project_id"])
                for r in (existing_resp.json() if existing_resp.status_code == 200 else [])
                if r.get("project_id")
            }

            for pid in target_pids:
                if pid in existing_pids:
                    continue
                ins = await client.post(
                    f"{base}/rest/v1/project_members",
                    headers=headers,
                    json={
                        "project_id": pid,
                        "user_id": user_id,
                        "member_role": "freelancer",
                        "invitation_status": "accepted",
                    },
                )
                if ins.status_code in (200, 201):
                    summary["memberships_created"] += 1
            return summary

        # role == "client": create realistic starter projects owned by the new client
        # and connect designated demo freelancers via accepted project_members.
        f_resp = await client.get(
            f"{base}/rest/v1/profiles",
            headers=headers,
            params={
                "username": f"in.({','.join(DESIGNATED_DEMO_FREELANCER_USERNAMES)})",
                "role": "eq.freelancer",
                "select": "id,username",
            },
        )
        demo_f_by_username = {
            str(r["username"]): str(r["id"])
            for r in (f_resp.json() if f_resp.status_code == 200 else [])
            if r.get("username") and r.get("id")
        }

        existing_p_resp = await client.get(
            f"{base}/rest/v1/projects",
            headers=headers,
            params={"client_id": f"eq.{user_id}", "select": "id,project_title"},
        )
        existing_by_title = {
            str(r.get("project_title") or ""): str(r["id"])
            for r in (existing_p_resp.json() if existing_p_resp.status_code == 200 else [])
            if r.get("id")
        }

        for template in STARTER_CLIENT_PROJECTS:
            title = template["project_title"]
            pid = existing_by_title.get(title)
            if not pid:
                create_resp = await client.post(
                    f"{base}/rest/v1/projects",
                    headers=headers,
                    json={
                        "client_id": user_id,
                        "project_title": title,
                        "description": template["description"],
                        "category": template["category"],
                        "status": template["status"],
                        "budget_min": template["budget_min"],
                        "budget_max": template["budget_max"],
                        "currency": template["currency"],
                    },
                )
                if create_resp.status_code in (200, 201):
                    body = create_resp.json()
                    row = body[0] if isinstance(body, list) and body else body
                    pid = str(row.get("id") or "") if isinstance(row, dict) else ""
                    if pid:
                        summary["projects_created"] += 1
                        existing_by_title[title] = pid
            if not pid:
                continue

            pm_existing_resp = await client.get(
                f"{base}/rest/v1/project_members",
                headers=headers,
                params={"project_id": f"eq.{pid}", "select": "user_id"},
            )
            existing_uids = {
                str(r["user_id"])
                for r in (pm_existing_resp.json() if pm_existing_resp.status_code == 200 else [])
                if r.get("user_id")
            }
            for f_uname in template["freelancers"]:
                f_uid = demo_f_by_username.get(f_uname)
                if not f_uid or f_uid in existing_uids:
                    continue
                ins = await client.post(
                    f"{base}/rest/v1/project_members",
                    headers=headers,
                    json={
                        "project_id": pid,
                        "user_id": f_uid,
                        "member_role": "freelancer",
                        "invitation_status": "accepted",
                    },
                )
                if ins.status_code in (200, 201):
                    summary["memberships_created"] += 1
        return summary

    try:
        if http_client is not None:
            return await _run(http_client)
        async with httpx.AsyncClient(timeout=15.0) as client:
            return await _run(client)
    except Exception as exc:
        logger.warning("Prototype demo auto-seed skipped (role=%s): %s", role, type(exc).__name__)
        return summary
