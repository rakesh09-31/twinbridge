"""
TwinBridge AI — Development-Only Idempotent Demo Environment Seed & Verification Script.

Safety guarantees:
- Refuses to run if ENVIRONMENT is production or unrecognized.
- Never overwrites or deletes existing accounts.
- Uses real FastAPI/Supabase Auth registration, login, project creation, invitation,
  acceptance, and messaging APIs via httpx.AsyncClient(ASGITransport(app=app)).
- Stores generated temporary passwords ONLY in gitignored `.demo_credentials.local.json`.
"""

from __future__ import annotations

import asyncio
import json
import secrets
import sys
from pathlib import Path
from typing import Any

import httpx

ROOT_DIR = Path(__file__).resolve().parents[1]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.core.config import get_settings
from app.main import app

CREDENTIALS_FILE = Path(__file__).resolve().parent / ".demo_credentials.local.json"
STATUS_REPORT_FILE = Path(__file__).resolve().parent / "demo_status_report.json"

DEMO_CLIENTS = [
    {
        "full_name": "Rohan Kumar",
        "username": "rohan_client",
        "email": "rohan.client.demo@twinbridge.test",
        "mobile_number": "+919000000101",
        "role": "client",
        "project_interest": "E-commerce website",
    },
    {
        "full_name": "Ananya Patel",
        "username": "ananya_client",
        "email": "ananya.client.demo@twinbridge.test",
        "mobile_number": "+919000000102",
        "role": "client",
        "project_interest": "Business portfolio website",
    },
    {
        "full_name": "Vikram Reddy",
        "username": "vikram_client",
        "email": "vikram.client.demo@twinbridge.test",
        "mobile_number": "+919000000103",
        "role": "client",
        "project_interest": "AI-powered application",
    },
]

DEMO_FREELANCERS = [
    {
        "full_name": "Arjun Sharma",
        "username": "arjun_dev",
        "email": "arjun.freelancer.demo@twinbridge.test",
        "mobile_number": "+919000000201",
        "role": "freelancer",
        "primary_skill": "Frontend Development",
        "skills": ["React", "TypeScript", "UI/UX"],
    },
    {
        "full_name": "Priya Mehta",
        "username": "priya_python",
        "email": "priya.freelancer.demo@twinbridge.test",
        "mobile_number": "+919000000202",
        "role": "freelancer",
        "primary_skill": "Python Development",
        "skills": ["Python", "FastAPI", "AI", "Machine Learning"],
    },
    {
        "full_name": "Kiran Singh",
        "username": "kiran_design",
        "email": "kiran.freelancer.demo@twinbridge.test",
        "mobile_number": "+919000000203",
        "role": "freelancer",
        "primary_skill": "UI/UX Design",
        "skills": ["Figma", "Wireframing", "Prototyping"],
    },
    {
        "full_name": "Rahul Das",
        "username": "rahul_fullstack",
        "email": "rahul.freelancer.demo@twinbridge.test",
        "mobile_number": "+919000000204",
        "role": "freelancer",
        "primary_skill": "Full-Stack Development",
        "skills": ["React", "Node.js", "Supabase", "MongoDB"],
    },
]

DEMO_PROJECTS = [
    {
        "client_username": "rohan_client",
        "title": "E-commerce Website",
        "description": "Build a responsive e-commerce platform with product listings, cart, checkout and admin dashboard.",
        "category": "web_development",
        "invite_usernames": ["arjun_dev", "kiran_design", "rahul_fullstack"],
        "chat_sample": [
            ("client", "Hello Arjun, I need a responsive e-commerce website for my business."),
            ("freelancer", "Hello Rohan! I can help you build it. Do you have a preferred design style?"),
            ("client", "I prefer a modern design with a simple shopping experience."),
            ("freelancer", "Understood. I'll prepare a design and technical approach for discussion."),
        ],
    },
    {
        "client_username": "ananya_client",
        "title": "Business Portfolio Website",
        "description": "Create a professional business website with services, portfolio, contact form and responsive design.",
        "category": "ui_ux_design",
        "invite_usernames": ["kiran_design", "rahul_fullstack"],
        "chat_sample": [
            ("client", "Hi Kiran and Rahul, I need a clean business portfolio website with a contact form."),
            ("freelancer", "Hi Ananya! We can craft a responsive design and deploy the contact workflow cleanly."),
        ],
    },
    {
        "client_username": "vikram_client",
        "title": "AI-Powered Application",
        "description": "Build an AI-powered application with a React frontend, FastAPI backend and intelligent recommendation features.",
        "category": "ai_ml",
        "invite_usernames": ["priya_python", "rahul_fullstack"],
        "chat_sample": [
            ("client", "Hello Priya and Rahul, let's plan the React + FastAPI AI recommendation engine."),
            ("freelancer", "Hi Vikram! I'll outline the FastAPI inference pipeline and recommendation architecture."),
        ],
    },
]


def _generate_temp_password() -> str:
    return f"TbDemo!{secrets.token_urlsafe(9)}9"


def _load_existing_credentials() -> dict[str, Any]:
    if CREDENTIALS_FILE.exists():
        try:
            return json.loads(CREDENTIALS_FILE.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


async def run_demo_seed() -> dict[str, Any]:
    settings = get_settings()
    env_name = settings.environment.strip().lower()
    if env_name not in {"development", "dev", "local"}:
        raise RuntimeError(
            f"SAFETY STOP: ENVIRONMENT is '{settings.environment}', not development/dev/local. "
            "Refusing to create demo accounts."
        )
    if not settings.is_supabase_configured or not settings.is_username_login_configured:
        raise RuntimeError("Supabase URL, publishable key, and secret key must be configured in backend/.env.")

    saved_creds = _load_existing_credentials()
    users_creds: dict[str, dict[str, Any]] = saved_creds.get("users", {})
    report: dict[str, Any] = {
        "environment": env_name,
        "accounts": [],
        "projects": [],
        "chat_tests": [],
        "ai_tests": [],
        "isolation_tests": [],
    }

    transport = httpx.ASGITransport(app=app)
    tokens: dict[str, str] = {}
    user_ids: dict[str, str] = {}

    async with httpx.AsyncClient(transport=transport, base_url="http://demo.local", timeout=60.0) as client:
        all_users = DEMO_CLIENTS + DEMO_FREELANCERS
        for u in all_users:
            uname = u["username"]
            pwd = users_creds.get(uname, {}).get("password") or _generate_temp_password()

            # Try login first (idempotent check)
            login_resp = await client.post(
                "/api/auth/login",
                json={"identifier": uname, "password": pwd},
            )
            if login_resp.status_code == 200:
                ldata = login_resp.json()
                tokens[uname] = ldata["access_token"]
                user_ids[uname] = ldata["user"]["id"]
                status_str = "existing_verified"
            else:
                # Register via real FastAPI registration endpoint
                reg_payload = {
                    "full_name": u["full_name"],
                    "username": uname,
                    "email": u["email"],
                    "password": pwd,
                    "mobile_number": u["mobile_number"],
                    "role": u["role"],
                    "primary_skill": u.get("primary_skill"),
                }
                reg_resp = await client.post("/api/auth/register", json=reg_payload)
                if reg_resp.status_code in (200, 201):
                    login_resp = await client.post(
                        "/api/auth/login",
                        json={"identifier": uname, "password": pwd},
                    )
                    if login_resp.status_code != 200:
                        raise RuntimeError(f"Registered {uname} but login failed: {login_resp.text}")
                    ldata = login_resp.json()
                    tokens[uname] = ldata["access_token"]
                    user_ids[uname] = ldata["user"]["id"]
                    status_str = "created"
                elif reg_resp.status_code == 409:
                    status_str = "skipped_duplicate"
                    report["accounts"].append(
                        {"username": uname, "email": u["email"], "role": u["role"], "status": status_str}
                    )
                    continue
                else:
                    raise RuntimeError(f"Failed to register {uname}: {reg_resp.status_code} {reg_resp.text}")

            # Update freelancer skills/bio via PATCH /api/auth/profile
            if u["role"] == "freelancer" and tokens.get(uname):
                await client.patch(
                    "/api/auth/profile",
                    headers={"Authorization": f"Bearer {tokens[uname]}"},
                    json={
                        "skills": u.get("skills", []),
                        "bio": f"Demo Freelancer — {u.get('primary_skill', '')}",
                    },
                )

            users_creds[uname] = {
                "user_id": user_ids[uname],
                "username": uname,
                "email": u["email"],
                "role": u["role"],
                "password": pwd,
            }
            report["accounts"].append(
                {
                    "username": uname,
                    "email": u["email"],
                    "role": u["role"],
                    "user_id": user_ids[uname],
                    "status": status_str,
                }
            )

        # Save dev-only credentials immediately (never committed to Git)
        CREDENTIALS_FILE.write_text(
            json.dumps({"environment": env_name, "users": users_creds}, indent=2),
            encoding="utf-8",
        )

        # Create demo projects, invite freelancers, accept invitations, and run direct chat
        project_map: dict[str, dict[str, Any]] = {}
        for pdef in DEMO_PROJECTS:
            c_uname = pdef["client_username"]
            c_tok = tokens.get(c_uname)
            if not c_tok:
                continue

            existing_res = await client.get("/api/projects", headers={"Authorization": f"Bearer {c_tok}"})
            existing_list = existing_res.json() if existing_res.status_code == 200 else []
            matched = next(
                (
                    item
                    for item in (existing_list if isinstance(existing_list, list) else [])
                    if (item.get("title") or item.get("project_title")) == pdef["title"]
                ),
                None,
            )
            if matched:
                proj = matched
                p_status = "existing"
            else:
                create_res = await client.post(
                    "/api/projects",
                    headers={"Authorization": f"Bearer {c_tok}"},
                    json={
                        "project_title": pdef["title"],
                        "description": pdef["description"],
                        "category": pdef["category"],
                    },
                )
                if create_res.status_code not in (200, 201):
                    raise RuntimeError(f"Failed creating project {pdef['title']}: {create_res.text}")
                created_data = create_res.json()
                proj = created_data[0] if isinstance(created_data, list) and created_data else created_data
                p_status = "created"

            pid = str(proj["id"])
            project_map[c_uname] = proj
            invite_results = []

            for f_uname in pdef["invite_usernames"]:
                inv_res = await client.post(
                    f"/api/projects/{pid}/invitations",
                    headers={"Authorization": f"Bearer {c_tok}"},
                    json={"freelancer_username": f_uname},
                )
                inv_status = "invited" if inv_res.status_code in (200, 201) else f"status_{inv_res.status_code}"
                f_tok = tokens.get(f_uname)
                acc_status = "skipped"
                if f_tok:
                    acc_res = await client.patch(
                        f"/api/projects/{pid}/invitations/respond",
                        headers={"Authorization": f"Bearer {f_tok}"},
                        json={"invitation_status": "accepted"},
                    )
                    acc_status = "accepted" if acc_res.status_code == 200 else f"status_{acc_res.status_code}"
                invite_results.append({"freelancer": f_uname, "invite": inv_status, "accept": acc_status})

            report["projects"].append(
                {
                    "project_id": pid,
                    "title": pdef["title"],
                    "client": c_uname,
                    "status": p_status,
                    "invitations": invite_results,
                }
            )

            # Direct human-to-human chat test
            lead_f = pdef["invite_usernames"][0]
            f_tok = tokens.get(lead_f)
            if f_tok:
                conv_res = await client.post(
                    "/api/conversations",
                    headers={"Authorization": f"Bearer {c_tok}"},
                    json={"project_id": pid},
                )
                if conv_res.status_code in (200, 201):
                    conv_id = conv_res.json().get("id") or conv_res.json().get("conversation", {}).get("id")
                    if conv_id:
                        existing_msgs_res = await client.get(
                            f"/api/conversations/{conv_id}/messages",
                            headers={"Authorization": f"Bearer {c_tok}"},
                        )
                        existing_contents: set[str] = set()
                        if existing_msgs_res.status_code == 200:
                            em_body = existing_msgs_res.json()
                            em_rows = em_body.get("messages", em_body) if isinstance(em_body, dict) else em_body
                            if isinstance(em_rows, list):
                                existing_contents = {str(m.get("content") or "") for m in em_rows if isinstance(m, dict)}
                        sent_count = 0
                        for sender_role, msg_text in pdef["chat_sample"]:
                            if msg_text in existing_contents:
                                continue
                            s_tok = c_tok if sender_role == "client" else f_tok
                            m_res = await client.post(
                                f"/api/conversations/{conv_id}/messages",
                                headers={"Authorization": f"Bearer {s_tok}"},
                                json={"content": msg_text},
                            )
                            if m_res.status_code in (200, 201):
                                sent_count += 1
                        hist_res = await client.get(
                            f"/api/conversations/{conv_id}/messages",
                            headers={"Authorization": f"Bearer {c_tok}"},
                        )
                        report["chat_tests"].append(
                            {
                                "project": pdef["title"],
                                "conversation_id": conv_id,
                                "messages_sent": sent_count,
                                "history_status": hist_res.status_code,
                            }
                        )

        # AI endpoints probe (Client AI Twin, Freelancer AI, Dual-Agent)
        if "rohan_client" in project_map and "rohan_client" in tokens:
            pid = str(project_map["rohan_client"]["id"])
            c_ai = await client.get(
                "/api/client/ai-twin/overview",
                headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            )
            f_ai = await client.get(
                "/api/freelancer/ai/health",
                headers={"Authorization": f"Bearer {tokens['arjun_dev']}"},
            )
            d_ai = await client.get(
                f"/api/dual-agent/projects/{pid}/overview",
                headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            )
            report["ai_tests"].append(
                {
                    "client_ai_overview": c_ai.status_code,
                    "freelancer_ai_health": f_ai.status_code,
                    "dual_agent_overview": d_ai.status_code,
                }
            )

        # Data isolation checks across demo accounts
        if "ananya_client" in project_map and "rohan_client" in tokens:
            ananya_pid = str(project_map["ananya_client"]["id"])
            cross_proj = await client.get(
                f"/api/projects/{ananya_pid}",
                headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            )
            report["isolation_tests"].append(
                {
                    "check": "rohan_access_ananya_project",
                    "status_code": cross_proj.status_code,
                    "isolated": cross_proj.status_code in (403, 404),
                }
            )
        if "vikram_client" in project_map and "ananya_client" in tokens:
            vikram_pid = str(project_map["vikram_client"]["id"])
            cross_conv = await client.get(
                f"/api/projects/{vikram_pid}/conversations",
                headers={"Authorization": f"Bearer {tokens['ananya_client']}"},
            )
            conv_body = cross_conv.json() if cross_conv.status_code == 200 else []
            report["isolation_tests"].append(
                {
                    "check": "ananya_access_vikram_conversations",
                    "status_code": cross_conv.status_code,
                    "rows_returned": len(conv_body) if isinstance(conv_body, list) else -1,
                    "isolated": cross_conv.status_code in (403, 404) or conv_body == [],
                }
            )
        if "rohan_client" in project_map and "rahul_fullstack" in tokens:
            rohan_pid = str(project_map["rohan_client"]["id"])
            uninvited_f = await client.get(
                f"/api/projects/{rohan_pid}",
                headers={"Authorization": f"Bearer {tokens['rahul_fullstack']}"},
            )
            report["isolation_tests"].append(
                {
                    "check": "rahul_access_rohan_project_without_membership",
                    "status_code": uninvited_f.status_code,
                    "isolated": uninvited_f.status_code in (403, 404),
                }
            )

    STATUS_REPORT_FILE.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


if __name__ == "__main__":
    summary = asyncio.run(run_demo_seed())
    print(json.dumps(summary, indent=2))
