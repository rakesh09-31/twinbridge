"""
TwinBridge AI — Idempotent 100-Account Development Seed (50 Freelancers, 50 Clients,
8+ Rakesh Projects, 8+ Accepted Connections & Real Human Chat Conversations).

Safety:
- Refuses to run unless ENVIRONMENT is development/dev/local.
- Never modifies or overwrites existing accounts (including Rakesh's password).
- Stores generated demo passwords ONLY in gitignored `.demo_credentials.local.json`.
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

from app.core.auth import get_supabase_service_headers
from app.core.config import get_settings
from app.core.rate_limit import login_rate_limiter
from app.main import app

CREDENTIALS_FILE = Path(__file__).resolve().parent / ".demo_credentials.local.json"
REPORT_FILE = Path(__file__).resolve().parent / "demo_100_report.json"

FREELANCER_BLUEPRINTS: list[tuple[str, int, list[str], str]] = [
    ("Full-Stack Developer", 8, ["React", "Node.js", "PostgreSQL", "TypeScript"], "web_development"),
    ("Frontend Developer", 6, ["React", "TypeScript", "Tailwind CSS", "Vite"], "web_development"),
    ("Backend Developer", 5, ["Python", "FastAPI", "PostgreSQL", "REST APIs"], "backend_systems"),
    ("Python Developer", 5, ["Python", "FastAPI", "Pandas", "Automation"], "backend_systems"),
    ("AI/ML Developer", 4, ["Python", "PyTorch", "LLMs", "RAG"], "ai_ml"),
    ("UI/UX Designer", 4, ["Figma", "Wireframing", "Prototyping", "Design Systems"], "ui_ux_design"),
    ("Graphic Designer", 4, ["Brand Identity", "Illustrator", "Photoshop", "Typography"], "graphic_design"),
    ("Video Editor", 4, ["Premiere Pro", "After Effects", "Motion Graphics", "Color Grading"], "video_production"),
    ("Data Analyst", 3, ["SQL", "Python", "Power BI", "Data Visualization"], "data_analytics"),
    ("Digital Marketer", 3, ["SEO", "Content Strategy", "Meta Ads", "Analytics"], "digital_marketing"),
    ("Mobile App Developer", 2, ["React Native", "Flutter", "TypeScript", "Mobile UI"], "mobile_apps"),
    ("Java Developer", 2, ["Java", "Spring Boot", "Microservices", "SQL"], "backend_systems"),
]

FIRST_NAMES = [
    "Aarav", "Vivaan", "Aditya", "Vihaan", "Arjun", "Sai", "Reyansh", "Ayaan", "Krishna", "Ishaan",
    "Diya", "Ananya", "Saanvi", "Aadhya", "Pari", "Myra", "Meera", "Riya", "Kavya", "Neha",
    "Kabir", "Rohan", "Karthik", "Nikhil", "Pranav", "Siddharth", "Varun", "Manish", "Harsh", "Dev",
    "Pooja", "Sneha", "Tanvi", "Nisha", "Shreya", "Aditi", "Priya", "Swati", "Kiran", "Gauri",
    "Tarun", "Suresh", "Deepak", "Yash", "Gautam", "Om", "Nitin", "Ankit", "Rahul", "Ritu",
]
LAST_NAMES = [
    "Sharma", "Verma", "Patel", "Reddy", "Nair", "Iyer", "Gupta", "Mehta", "Joshi", "Kulkarni",
    "Rao", "Das", "Singh", "Mishra", "Chopra", "Bansal", "Kapoor", "Menon", "Bose", "Malhotra",
]

RAKESH_PROJECTS_SPEC = [
    (
        "E-commerce Website",
        "Build a responsive e-commerce storefront with product catalog, cart, checkout, and admin dashboard.",
        "active",
        "web_development",
        "Full-Stack Developer",
        [
            ("client", "Hi! I want to discuss the e-commerce website project."),
            ("freelancer", "Hello Rakesh! Sure. I can help you plan the website structure and features."),
            ("client", "Let's start with the homepage and product listing."),
            ("freelancer", "Sounds good. I'll prepare the initial structure."),
        ],
    ),
    (
        "AI Customer Support Assistant",
        "Develop an intelligent AI customer support assistant with knowledge retrieval and escalation workflows.",
        "active",
        "ai_ml",
        "AI/ML Developer",
        [
            ("client", "Hi! Let's plan the AI customer support assistant architecture."),
            ("freelancer", "Hello Rakesh! I'll outline the retrieval pipeline and confidence thresholds."),
        ],
    ),
    (
        "Business Portfolio Website",
        "Create a sleek responsive business portfolio website showcasing services, case studies, and contact flow.",
        "clarifying",
        "web_development",
        "Frontend Developer",
        [
            ("client", "Hi! Can we finalize the layout for the business portfolio website?"),
            ("freelancer", "Hello Rakesh! Yes, I'll share responsive section wireframes today."),
        ],
    ),
    (
        "Mobile Application UI Design",
        "Design end-to-end mobile application screens, component library, and interactive Figma prototype.",
        "in_review",
        "ui_ux_design",
        "UI/UX Designer",
        [
            ("client", "Hi! Can we review the mobile application UI design screens?"),
            ("freelancer", "Hello! Yes, I can help with the UI/UX design and prototype walkthrough."),
        ],
    ),
    (
        "Social Media Marketing Campaign",
        "Plan and execute a multi-channel product launch marketing campaign with analytics tracking.",
        "draft",
        "digital_marketing",
        "Digital Marketer",
        [
            ("client", "Hi! Looking to kick off our social media marketing campaign plan."),
            ("freelancer", "Hello Rakesh! I'll prepare the content calendar and target audience segments."),
        ],
    ),
    (
        "Video Editing and Branding",
        "Produce polished product demo videos, motion graphics intros, and branded social clips.",
        "active",
        "video_production",
        "Video Editor",
        [
            ("client", "Hi! Let's align on the product demo video editing and branding style."),
            ("freelancer", "Hi Rakesh! I'll send a motion graphics moodboard and timeline."),
        ],
    ),
    (
        "Python Data Analytics Dashboard",
        "Build an interactive Python analytics dashboard with KPI tracking, cohort charts, and CSV exports.",
        "completed",
        "backend_systems",
        "Python Developer",
        [
            ("client", "Hi! I need help with a Python data analytics dashboard."),
            ("freelancer", "Sure Rakesh! The dashboard metrics and export views are ready for final review."),
        ],
    ),
    (
        "Brand Identity and Logo Design",
        "Create a cohesive brand identity kit including logo variations, color palette, and typography guide.",
        "clarifying",
        "graphic_design",
        "Graphic Designer",
        [
            ("client", "Hi! Let's discuss the brand identity and logo design concepts."),
            ("freelancer", "Hello Rakesh! I'm preparing three distinct logo directions for your feedback."),
        ],
    ),
    (
        "Customer Insights Data Pipeline",
        "Analyze user funnel data and build executive reporting dashboards.",
        "active",
        "data_analytics",
        "Data Analyst",
        [
            ("client", "Hi! Can you help analyze our user funnel and retention metrics?"),
            ("freelancer", "Yes Rakesh! I'll structure the SQL queries and KPI dashboard."),
        ],
    ),
]


def _gen_pwd() -> str:
    return f"TbDemo!{secrets.token_urlsafe(9)}9"


def _load_creds() -> dict[str, Any]:
    if CREDENTIALS_FILE.exists():
        try:
            return json.loads(CREDENTIALS_FILE.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


async def run_seed_100() -> dict[str, Any]:
    settings = get_settings()
    env_name = settings.environment.strip().lower()
    if env_name not in {"development", "dev", "local"}:
        raise RuntimeError(f"SAFETY STOP: ENVIRONMENT='{settings.environment}' is not development.")
    if not settings.is_supabase_configured or not settings.effective_secret_key:
        raise RuntimeError("Supabase URL and secret key must be configured in backend/.env.")

    svc_headers = get_supabase_service_headers(settings)
    saved = _load_creds()
    users_creds: dict[str, dict[str, Any]] = saved.get("users", {})

    async with httpx.AsyncClient(timeout=20.0) as sb:
        # 1. Fetch all existing profiles
        p_resp = await sb.get(
            f"{settings.supabase_url}/rest/v1/profiles",
            headers=svc_headers,
            params={"select": "id,full_name,username,email,role,primary_skill,skills"},
        )
        p_resp.raise_for_status()
        existing_profiles: list[dict[str, Any]] = p_resp.json()

        rakesh = next(
            (
                p
                for p in existing_profiles
                if "rakesh" in (p.get("full_name") or "").lower()
                or "rakesh" in (p.get("username") or "").lower()
            ),
            None,
        )
        if not rakesh:
            raise RuntimeError("Rakesh client account not found in profiles.")

        existing_freelancers = [p for p in existing_profiles if p.get("role") == "freelancer"]
        existing_clients = [p for p in existing_profiles if p.get("role") == "client"]
        existing_usernames = {str(p.get("username") or "").lower() for p in existing_profiles}
        existing_emails = {str(p.get("email") or "").lower() for p in existing_profiles}

        # Count existing freelancers by primary_skill
        role_counts: dict[str, int] = {}
        for f in existing_freelancers:
            ps = str(f.get("primary_skill") or "")
            role_counts[ps] = role_counts.get(ps, 0) + 1

        # Map existing skill aliases to our 12 target roles
        alias_map = {
            "Frontend Development": "Frontend Developer",
            "Python Development": "Python Developer",
            "UI/UX Design": "UI/UX Designer",
            "Full-Stack Development": "Full-Stack Developer",
        }
        for f in existing_freelancers:
            mapped = alias_map.get(str(f.get("primary_skill") or ""))
            if mapped:
                role_counts[mapped] = role_counts.get(mapped, 0) + 1

        transport = httpx.ASGITransport(app=app)
        created_freelancers = 0
        created_clients = 0

        async with httpx.AsyncClient(transport=transport, base_url="http://demo.local", timeout=30.0) as api:
            # 2. Seed missing freelancers to reach 50 total
            f_idx = 0
            for role_title, target_cnt, skills_list, _cat in FREELANCER_BLUEPRINTS:
                have_cnt = role_counts.get(role_title, 0)
                needed = max(0, target_cnt - have_cnt)
                created_for_role = 0
                while created_for_role < needed:
                    login_rate_limiter._attempts.clear()
                    f_idx += 1
                    fname = FIRST_NAMES[(f_idx * 3) % len(FIRST_NAMES)]
                    lname = LAST_NAMES[(f_idx * 5) % len(LAST_NAMES)]
                    full_name = f"{fname} {lname}"
                    slug = role_title.split()[0].lower().replace("/", "").replace("-", "")
                    uname = f"demo_{slug}_{f_idx:02d}"
                    while uname in existing_usernames:
                        f_idx += 1
                        uname = f"demo_{slug}_{f_idx:02d}"
                    email = f"{uname}@example.test"
                    while email in existing_emails:
                        f_idx += 1
                        email = f"{uname}_{f_idx}@example.test"

                    pwd = users_creds.get(uname, {}).get("password") or _gen_pwd()
                    reg = await api.post(
                        "/api/auth/register",
                        json={
                            "full_name": full_name,
                            "username": uname,
                            "email": email,
                            "password": pwd,
                            "mobile_number": f"+91910000{f_idx:04d}",
                            "role": "freelancer",
                            "primary_skill": role_title,
                        },
                    )
                    if reg.status_code == 409:
                        existing_usernames.add(uname)
                        existing_emails.add(email)
                        continue
                    if reg.status_code not in (200, 201):
                        raise RuntimeError(f"Failed creating freelancer {uname}: {reg.text}")
                    created_for_role += 1

                    login = await api.post("/api/auth/login", json={"identifier": uname, "password": pwd})
                    if login.status_code != 200:
                        raise RuntimeError(f"Failed login freelancer {uname}: {login.text}")
                    tok = login.json()["access_token"]
                    uid = login.json()["user"]["id"]

                    await api.patch(
                        "/api/auth/profile",
                        headers={"Authorization": f"Bearer {tok}"},
                        json={
                            "skills": skills_list,
                            "bio": f"Experienced {role_title} specializing in {', '.join(skills_list[:3])}.",
                            "location": "Bengaluru, India" if f_idx % 2 == 0 else "Hyderabad, India",
                        },
                    )
                    existing_usernames.add(uname)
                    existing_emails.add(email)
                    users_creds[uname] = {
                        "user_id": uid,
                        "username": uname,
                        "email": email,
                        "role": "freelancer",
                        "primary_skill": role_title,
                        "password": pwd,
                    }
                    CREDENTIALS_FILE.write_text(
                        json.dumps({"environment": env_name, "users": users_creds}, indent=2),
                        encoding="utf-8",
                    )
                    created_freelancers += 1

            # 3. Seed missing clients to reach 50 total
            clients_needed = max(0, 50 - len(existing_clients))
            c_idx = 0
            for _ in range(clients_needed):
                login_rate_limiter._attempts.clear()
                c_idx += 1
                fname = FIRST_NAMES[(c_idx * 7) % len(FIRST_NAMES)]
                lname = LAST_NAMES[(c_idx * 2 + 1) % len(LAST_NAMES)]
                full_name = f"{fname} {lname}"
                uname = f"client_demo_{c_idx:02d}"
                while uname in existing_usernames:
                    c_idx += 1
                    uname = f"client_demo_{c_idx:02d}"
                email = f"{uname}@example.test"
                pwd = users_creds.get(uname, {}).get("password") or _gen_pwd()

                reg = await api.post(
                    "/api/auth/register",
                    json={
                        "full_name": full_name,
                        "username": uname,
                        "email": email,
                        "password": pwd,
                        "mobile_number": f"+91920000{c_idx:04d}",
                        "role": "client",
                    },
                )
                if reg.status_code == 409:
                    existing_usernames.add(uname)
                    existing_emails.add(email)
                    continue
                if reg.status_code not in (200, 201):
                    raise RuntimeError(f"Failed creating client {uname}: {reg.text}")

                login = await api.post("/api/auth/login", json={"identifier": uname, "password": pwd})
                if login.status_code != 200:
                    raise RuntimeError(f"Failed login client {uname}: {login.text}")
                tok = login.json()["access_token"]
                uid = login.json()["user"]["id"]

                await api.patch(
                    "/api/auth/profile",
                    headers={"Authorization": f"Bearer {tok}"},
                    json={
                        "bio": f"Product & technology founder collaborating on TwinBridge AI.",
                        "skills": ["Product Strategy", "Web Platforms", "AI Workflows"],
                        "location": "Mumbai, India" if c_idx % 2 == 0 else "Pune, India",
                    },
                )
                existing_usernames.add(uname)
                existing_emails.add(email)
                users_creds[uname] = {
                    "user_id": uid,
                    "username": uname,
                    "email": email,
                    "role": "client",
                    "password": pwd,
                }
                created_clients += 1

            CREDENTIALS_FILE.write_text(
                json.dumps({"environment": env_name, "users": users_creds}, indent=2),
                encoding="utf-8",
            )

            # 4. Reload all profiles so we can pick 8+ freelancers across roles for Rakesh
            all_p_resp = await sb.get(
                f"{settings.supabase_url}/rest/v1/profiles",
                headers=svc_headers,
                params={"select": "id,full_name,username,email,role,primary_skill,skills"},
            )
            all_profiles: list[dict[str, Any]] = all_p_resp.json()
            all_freelancers = [p for p in all_profiles if p.get("role") == "freelancer"]
            all_clients = [p for p in all_profiles if p.get("role") == "client"]

            # Pick a freelancer for each Rakesh project role
            def _find_freelancer_for_role(role_name: str) -> dict[str, Any]:
                rev_alias = {
                    "Frontend Developer": "Frontend Development",
                    "Python Developer": "Python Development",
                    "UI/UX Designer": "UI/UX Design",
                    "Full-Stack Developer": "Full-Stack Development",
                }.get(role_name, role_name)
                for f in all_freelancers:
                    ps = str(f.get("primary_skill") or "")
                    if ps == role_name or ps == rev_alias:
                        return f
                return all_freelancers[0]

            # Existing Rakesh projects
            rp_resp = await sb.get(
                f"{settings.supabase_url}/rest/v1/projects",
                headers=svc_headers,
                params={"client_id": f"eq.{rakesh['id']}"},
            )
            rakesh_existing_projects: list[dict[str, Any]] = rp_resp.json() if rp_resp.status_code == 200 else []
            by_title = {
                str(p.get("project_title") or p.get("title") or ""): p
                for p in rakesh_existing_projects
            }

            rakesh_projects_summary = []
            total_messages_created = 0

            for title, desc, p_status, cat, target_role, chat_lines in RAKESH_PROJECTS_SPEC:
                freelancer = _find_freelancer_for_role(target_role)
                f_uname = str(freelancer["username"])
                f_id = str(freelancer["id"])

                if title in by_title:
                    proj = by_title[title]
                    proj_created = False
                else:
                    ins = await sb.post(
                        f"{settings.supabase_url}/rest/v1/projects",
                        headers={**svc_headers, "Prefer": "return=representation"},
                        json={
                            "client_id": rakesh["id"],
                            "project_title": title,
                            "description": desc,
                            "category": cat,
                            "status": p_status,
                        },
                    )
                    ins.raise_for_status()
                    proj = ins.json()[0]
                    proj_created = True

                pid = str(proj["id"])

                # Ensure invitation exists in project_members, then accept as freelancer via real API
                pm_check = await sb.get(
                    f"{settings.supabase_url}/rest/v1/project_members",
                    headers=svc_headers,
                    params={"project_id": f"eq.{pid}", "user_id": f"eq.{f_id}"},
                )
                pm_rows = pm_check.json() if pm_check.status_code == 200 else []
                if not pm_rows:
                    await sb.post(
                        f"{settings.supabase_url}/rest/v1/project_members",
                        headers=svc_headers,
                        json={
                            "project_id": pid,
                            "user_id": f_id,
                            "member_role": "freelancer",
                            "invitation_status": "invited",
                            "invited_by": rakesh["id"],
                        },
                    )

                f_pwd = users_creds.get(f_uname, {}).get("password")
                if f_pwd:
                    login_rate_limiter._attempts.clear()
                    f_login = await api.post("/api/auth/login", json={"identifier": f_uname, "password": f_pwd})
                    if f_login.status_code == 200:
                        f_tok = f_login.json()["access_token"]
                        await api.patch(
                            f"/api/projects/{pid}/invitations/respond",
                            headers={"Authorization": f"Bearer {f_tok}"},
                            json={"invitation_status": "accepted"},
                        )

                # Ensure human_to_human conversation exists and seed initial messages if empty
                conv_check = await sb.get(
                    f"{settings.supabase_url}/rest/v1/conversations",
                    headers=svc_headers,
                    params={"project_id": f"eq.{pid}", "conversation_type": "eq.human_to_human"},
                )
                conv_rows = conv_check.json() if conv_check.status_code == 200 else []
                if conv_rows:
                    conv_id = str(conv_rows[0]["id"])
                else:
                    c_ins = await sb.post(
                        f"{settings.supabase_url}/rest/v1/conversations",
                        headers={**svc_headers, "Prefer": "return=representation"},
                        json={
                            "project_id": pid,
                            "conversation_type": "human_to_human",
                            "title": title,
                            "created_by": rakesh["id"],
                        },
                    )
                    c_ins.raise_for_status()
                    conv_id = str(c_ins.json()[0]["id"])

                msg_check = await sb.get(
                    f"{settings.supabase_url}/rest/v1/messages",
                    headers=svc_headers,
                    params={"conversation_id": f"eq.{conv_id}", "select": "id"},
                )
                existing_msgs = msg_check.json() if msg_check.status_code == 200 else []
                if not existing_msgs:
                    for sender_role, text in chat_lines:
                        sender_id = rakesh["id"] if sender_role == "client" else f_id
                        sender_type = "client" if sender_role == "client" else "freelancer"
                        m_ins = await sb.post(
                            f"{settings.supabase_url}/rest/v1/messages",
                            headers=svc_headers,
                            json={
                                "conversation_id": conv_id,
                                "project_id": pid,
                                "sender_id": sender_id,
                                "sender_type": sender_type,
                                "message_type": "text",
                                "content": text,
                            },
                        )
                        if m_ins.status_code in (200, 201):
                            total_messages_created += 1

                rakesh_projects_summary.append(
                    {
                        "project_id": pid,
                        "title": title,
                        "status": p_status,
                        "freelancer_username": f_uname,
                        "freelancer_name": freelancer.get("full_name"),
                        "created_now": proj_created,
                        "conversation_id": conv_id,
                    }
                )

    summary = {
        "environment": env_name,
        "rakesh_account": {
            "id": rakesh["id"],
            "username": rakesh["username"],
            "full_name": rakesh["full_name"],
        },
        "reused_freelancers": len(existing_freelancers),
        "created_freelancers": created_freelancers,
        "total_freelancers": len(all_freelancers),
        "reused_clients": len(existing_clients),
        "created_clients": created_clients,
        "total_clients": len(all_clients),
        "rakesh_projects": rakesh_projects_summary,
        "new_messages_created": total_messages_created,
    }
    REPORT_FILE.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary


if __name__ == "__main__":
    print(json.dumps(asyncio.run(run_seed_100()), indent=2))
