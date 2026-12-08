"""
Live verification of Dual-Agent Messaging, Governance Proposal Review,
and Governance Synchronization against live development Supabase.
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
from app.services.autonomy_sync_service import evaluate_autonomy_action

CREDS_FILE = Path(__file__).resolve().parent / ".demo_credentials.local.json"


async def run_verification() -> dict[str, Any]:
    creds = json.loads(CREDS_FILE.read_text(encoding="utf-8"))["users"]
    transport = httpx.ASGITransport(app=app)
    out: dict[str, Any] = {}

    async with httpx.AsyncClient(transport=transport, base_url="http://demo.local", timeout=60.0) as c:
        tokens: dict[str, str] = {}
        for uname in ["rohan_client", "ananya_client", "arjun_dev", "rahul_fullstack"]:
            r = await c.post("/api/auth/login", json={"identifier": uname, "password": creds[uname]["password"]})
            assert r.status_code == 200, r.text
            tokens[uname] = r.json()["access_token"]

        projs = (await c.get("/api/projects", headers={"Authorization": f"Bearer {tokens['rohan_client']}"})).json()
        rohan_proj = next(p for p in projs if (p.get("title") or p.get("project_title")) == "E-commerce Website")
        pid = str(rohan_proj["id"])
        out["project_id"] = pid

        # --- 1. Dual-Agent Messaging ---
        start_res = await c.post(
            f"/api/dual-agent/projects/{pid}/start",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            json={"initial_topic": "E-commerce storefront architecture"},
        )
        msg1 = await c.post(
            f"/api/dual-agent/projects/{pid}/messages",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            json={
                "message_type": "requirement_clarification",
                "message_content": f"Client AI Twin: Modern e-commerce cart & checkout needed ({uuid.uuid4().hex[:6]}).",
            },
        )
        msg2 = await c.post(
            f"/api/dual-agent/projects/{pid}/messages",
            headers={"Authorization": f"Bearer {tokens['arjun_dev']}"},
            json={
                "message_type": "technical_proposal",
                "message_content": f"Freelancer AI Assistant: Recommend React + FastAPI + Supabase ({uuid.uuid4().hex[:6]}).",
            },
        )
        ov_res = await c.get(
            f"/api/dual-agent/projects/{pid}/overview",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
        )
        msgs = ov_res.json().get("messages", []) if ov_res.status_code == 200 else []
        unauth_read = await c.get(
            f"/api/dual-agent/projects/{pid}/overview",
            headers={"Authorization": f"Bearer {tokens['ananya_client']}"},
        )
        unauth_send = await c.post(
            f"/api/dual-agent/projects/{pid}/messages",
            headers={"Authorization": f"Bearer {tokens['rahul_fullstack']}"},
            json={"message_type": "technical_question", "message_content": "Unauthorized message attempt"},
        )
        out["dual_agent_messaging"] = {
            "start_status": start_res.status_code,
            "client_message_status": msg1.status_code,
            "freelancer_message_status": msg2.status_code,
            "overview_status": ov_res.status_code,
            "persisted_message_count": len(msgs),
            "senders_present": sorted({m.get("sender_agent") for m in msgs if m.get("sender_agent")}),
            "timestamps_present": all(bool(m.get("created_at")) for m in msgs),
            "unauthorized_client_read_status": unauth_read.status_code,
            "unauthorized_freelancer_send_status": unauth_send.status_code,
        }

        # --- 2. Governance Proposal Review ---
        p1_create = await c.post(
            f"/api/governance/projects/{pid}/proposals",
            headers={"Authorization": f"Bearer {tokens['arjun_dev']}"},
            json={
                "title": f"Approve React + FastAPI Stack {uuid.uuid4().hex[:6]}",
                "description": "Use React 19 + FastAPI + Supabase for storefront.",
                "category": "technical_proposal",
                "required_approver": "client",
                "idempotency_key": f"gov-p1-{uuid.uuid4().hex[:8]}",
            },
        )
        p1_id = p1_create.json().get("proposal", {}).get("id")
        # Freelancer cannot approve a client-required proposal
        self_approve = await c.post(
            f"/api/governance/proposals/{p1_id}/review",
            headers={"Authorization": f"Bearer {tokens['arjun_dev']}"},
            json={"decision": "approved", "review_comments": "Self-approval attempt"},
        )
        # Unrelated client cannot approve
        unauth_approve = await c.post(
            f"/api/governance/proposals/{p1_id}/review",
            headers={"Authorization": f"Bearer {tokens['ananya_client']}"},
            json={"decision": "approved", "review_comments": "Unauthorized client"},
        )
        # Authorized client approves
        client_approve = await c.post(
            f"/api/governance/proposals/{p1_id}/review",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            json={"decision": "approved", "review_comments": "Approved by Rohan", "expected_version": 1},
        )

        # Separate proposal for changes_requested / rejection
        p2_create = await c.post(
            f"/api/governance/projects/{pid}/proposals",
            headers={"Authorization": f"Bearer {tokens['arjun_dev']}"},
            json={
                "title": f"Payment Gateway Choice {uuid.uuid4().hex[:6]}",
                "description": "Propose Stripe Checkout integration.",
                "category": "technical_proposal",
                "required_approver": "client",
                "idempotency_key": f"gov-p2-{uuid.uuid4().hex[:8]}",
            },
        )
        p2_id = p2_create.json().get("proposal", {}).get("id")
        client_changes = await c.post(
            f"/api/governance/proposals/{p2_id}/review",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            json={"decision": "changes_requested", "review_comments": "Also compare Razorpay", "expected_version": 1},
        )
        decisions_res = await c.get(
            f"/api/governance/projects/{pid}/decisions",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
        )
        ai_own_check = evaluate_autonomy_action(autonomy_level=2, action_category="approve_own_proposal")
        out["governance_review"] = {
            "p1_create_status": p1_create.status_code,
            "freelancer_self_approve_status": self_approve.status_code,
            "unauthorized_client_approve_status": unauth_approve.status_code,
            "authorized_client_approve_status": client_approve.status_code,
            "p1_final_status": client_approve.json().get("proposal", {}).get("approval_status") if client_approve.status_code == 200 else None,
            "p2_changes_requested_status": client_changes.status_code,
            "p2_final_status": client_changes.json().get("proposal", {}).get("approval_status") if client_changes.status_code == 200 else None,
            "decisions_status": decisions_res.status_code,
            "decisions_count": len(decisions_res.json().get("decisions", [])) if decisions_res.status_code == 200 else 0,
            "ai_approve_own_proposal_allowed": ai_own_check.allowed,
        }

        # --- 3. Governance Synchronization ---
        sync_key = f"live-sync-{uuid.uuid4().hex[:8]}"
        sync1 = await c.post(
            f"/api/governance/projects/{pid}/sync",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            json={"idempotency_key": sync_key, "force": False},
        )
        sync_get = await c.get(
            f"/api/governance/projects/{pid}/sync",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
        )
        sync2 = await c.post(
            f"/api/governance/projects/{pid}/sync",
            headers={"Authorization": f"Bearer {tokens['rohan_client']}"},
            json={"idempotency_key": sync_key, "force": False},
        )
        unauth_sync = await c.post(
            f"/api/governance/projects/{pid}/sync",
            headers={"Authorization": f"Bearer {tokens['ananya_client']}"},
            json={"idempotency_key": "unauth-sync", "force": False},
        )
        snapshot = sync1.json().get("sync_state", {}).get("sync_snapshot", {}) if sync1.status_code == 200 else {}
        out["governance_sync"] = {
            "sync_status_code": sync1.status_code,
            "sync_state_status": sync1.json().get("sync_state", {}).get("sync_status") if sync1.status_code == 200 else None,
            "snapshot_categories": sorted(snapshot.keys()),
            "get_sync_status_code": sync_get.status_code,
            "retry_status_code": sync2.status_code,
            "retry_duplicate_sync": sync2.json().get("duplicate_sync") if sync2.status_code == 200 else None,
            "unauthorized_sync_status": unauth_sync.status_code,
        }

    return out


if __name__ == "__main__":
    print(json.dumps(asyncio.run(run_verification()), indent=2))
