"""
TwinBridge AI — Live End-to-End Integration Verification (Migrations 012-016).

Uses existing demo accounts from `.demo_credentials.local.json` against live Supabase
and live Ollama qwen3:4b without modifying demo passwords or deleting demo accounts.
"""

from __future__ import annotations

import asyncio
import json
import sys
import uuid
from pathlib import Path
from typing import Any

import httpx

ROOT_DIR = Path(__file__).resolve().parents[1]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.main import app

CREDS_FILE = Path(__file__).resolve().parent / ".demo_credentials.local.json"


async def run_live_e2e() -> dict[str, Any]:
    creds = json.loads(CREDS_FILE.read_text(encoding="utf-8"))["users"]
    transport = httpx.ASGITransport(app=app)
    results: dict[str, Any] = {}

    async with httpx.AsyncClient(transport=transport, base_url="http://demo.local", timeout=90.0) as client:
        tokens: dict[str, str] = {}
        for uname in ["rohan_client", "ananya_client", "arjun_dev", "rahul_fullstack"]:
            resp = await client.post(
                "/api/auth/login",
                json={"identifier": uname, "password": creds[uname]["password"]},
            )
            assert resp.status_code == 200, f"Login failed for {uname}: {resp.text}"
            tokens[uname] = resp.json()["access_token"]

        # Fetch Rohan's E-commerce project
        proj_res = await client.get("/api/projects", headers={"Authorization": f"Bearer {tokens['rohan_client']}"})
        assert proj_res.status_code == 200
        rohan_proj = next(
            p for p in proj_res.json() if (p.get("title") or p.get("project_title")) == "E-commerce Website"
        )
        pid = str(rohan_proj["id"])
        results["project_id"] = pid

        # 1. Client AI Twin
        c_ai = await client.get(
            f"/api/client/ai-twin/projects/{pid}",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
        )
        results["1_client_ai_twin"] = {"status": c_ai.status_code}

        # 2. Freelancer AI Assistant
        f_ai = await client.get(
            "/api/freelancer/ai/health",
            headers={"Authorization": f"Bearer {tokens['arjun_dev']}"},
        )
        f_ov = await client.get(
            "/api/freelancer/ai/overview",
            headers={"Authorization": f"Bearer {tokens['arjun_dev']}"},
        )
        results["2_freelancer_ai_assistant"] = {"health_status": f_ai.status_code, "overview_status": f_ov.status_code}

        # 3. Dual-Agent Communication Engine
        d_start = await client.post(
            f"/api/dual-agent/projects/{pid}/start",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            json={},
        )
        d_msg = await client.post(
            f"/api/dual-agent/projects/{pid}/messages",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            json={
                "message_type": "requirement_summary",
                "content": "The client needs a modern e-commerce website with product listings, cart and simple checkout.",
            },
        )
        d_ov = await client.get(
            f"/api/dual-agent/projects/{pid}/overview",
            headers={"Authorization": f"Bearer {tokens['arjun_dev']}"},
        )
        results["3_dual_agent_engine"] = {
            "start_status": d_start.status_code,
            "message_status": d_msg.status_code,
            "freelancer_overview_status": d_ov.status_code,
        }

        # 4 & 5. Phase 9 Proposal Creation, Human Approval, Version History & Sync
        prop_create = await client.post(
            f"/api/governance/projects/{pid}/proposals",
            headers={"Authorization": f"Bearer {tokens['arjun_dev']}"},
            json={
                "title": f"Live E2E Architecture {uuid.uuid4().hex[:6]}",
                "description": "Adopt React + FastAPI + Supabase for E-commerce storefront.",
                "category": "technical_proposal",
                "required_approver": "client",
                "idempotency_key": f"e2e-prop-{uuid.uuid4().hex[:8]}",
            },
        )
        prop_id = prop_create.json().get("proposal", {}).get("id") if prop_create.status_code in (200, 201) else None
        prop_review_status = None
        if prop_id:
            rev = await client.post(
                f"/api/governance/proposals/{prop_id}/review",
                headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
                json={"decision": "approved", "comment": "Approved in live E2E check"},
            )
            prop_review_status = rev.status_code
        decisions_res = await client.get(
            f"/api/governance/projects/{pid}/decisions",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
        )
        sync_res = await client.post(
            f"/api/governance/projects/{pid}/sync",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            json={"idempotency_key": f"e2e-sync-{uuid.uuid4().hex[:8]}"},
        )
        results["4_5_governance_sync"] = {
            "proposal_create_status": prop_create.status_code,
            "proposal_review_status": prop_review_status,
            "decisions_status": decisions_res.status_code,
            "sync_status": sync_res.status_code,
        }

        # 6 & 7. Solution Discovery, Bookmark & Share
        disc_health = await client.get(
            "/api/discovery/health",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
        )
        disc_search = await client.post(
            f"/api/discovery/projects/{pid}/search",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            json={
                "problem_statement": "Modern responsive e-commerce cart and checkout architecture",
                "categories": ["similar_websites", "frontend_backend_tech"],
                "max_results_per_category": 2,
            },
        )
        first_result_id = None
        bm_status = None
        share_status = None
        if disc_search.status_code == 200 and disc_search.json().get("results"):
            first_result_id = disc_search.json()["results"][0]["id"]
            bm = await client.post(
                f"/api/discovery/results/{first_result_id}/bookmark",
                headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
                json={"note": "Live E2E bookmark"},
            )
            sh = await client.post(
                f"/api/discovery/results/{first_result_id}/share",
                headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
                json={"target_channel": "dual_agent", "note": "Live E2E share"},
            )
            bm_status = bm.status_code
            share_status = sh.status_code
        results["6_7_solution_discovery"] = {
            "health_status": disc_health.status_code,
            "search_status": disc_search.status_code,
            "is_live_web_verified": disc_search.json().get("session", {}).get("is_live_web_verified") if disc_search.status_code == 200 else None,
            "result_count": len(disc_search.json().get("results", [])) if disc_search.status_code == 200 else 0,
            "bookmark_status": bm_status,
            "share_status": share_status,
        }

        # 8. Progress & ReportLab PDF Download
        prog_res = await client.get(
            f"/api/projects/{pid}/progress",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
        )
        rep_gen = await client.post(
            f"/api/reports/projects/{pid}/generate",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            json={"report_type": "complete_project"},
        )
        rep_id = rep_gen.json().get("report", {}).get("id") if rep_gen.status_code == 200 else None
        rep_dl_status = None
        rep_is_pdf = False
        if rep_id:
            dl = await client.get(
                f"/api/reports/{rep_id}/download",
                headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            )
            rep_dl_status = dl.status_code
            rep_is_pdf = dl.content.startswith(b"%PDF-")
        results["8_reports_pdf"] = {
            "progress_status": prog_res.status_code,
            "generate_status": rep_gen.status_code,
            "download_status": rep_dl_status,
            "valid_pdf": rep_is_pdf,
        }

        # 9. Notifications & Unread Count
        notif_list = await client.get(
            "/api/notifications",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
        )
        notif_unread = await client.get(
            "/api/notifications/unread-count",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
        )
        notif_delivery = await client.get(
            "/api/notifications/delivery-status",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
        )
        results["9_notifications"] = {
            "list_status": notif_list.status_code,
            "count": notif_list.json().get("count") if notif_list.status_code == 200 else 0,
            "unread_status": notif_unread.status_code,
            "unread_count": notif_unread.json().get("unread_count") if notif_unread.status_code == 200 else 0,
            "delivery_status": notif_delivery.status_code,
        }

        # 10. Cross-Client & Cross-Freelancer Isolation
        ananya_rep = await client.get(
            f"/api/reports/{rep_id}/download" if rep_id else f"/api/projects/{pid}/progress",
            headers={"Authorization": f"Bearer {tokens['ananya_client']}"},
        )
        ananya_disc = await client.get(
            f"/api/discovery/projects/{pid}/sessions",
            headers={"Authorization": f"Bearer {tokens['ananya_client']}"},
        )
        rahul_dual = await client.get(
            f"/api/dual-agent/projects/{pid}/overview",
            headers={"Authorization": f"Bearer {tokens['rahul_fullstack']}"},
        )
        results["10_isolation"] = {
            "ananya_download_rohan_report": ananya_rep.status_code,
            "ananya_read_rohan_discovery": ananya_disc.status_code,
            "rahul_read_rohan_dual_agent": rahul_dual.status_code,
        }

    return results


if __name__ == "__main__":
    print(json.dumps(asyncio.run(run_live_e2e()), indent=2))
