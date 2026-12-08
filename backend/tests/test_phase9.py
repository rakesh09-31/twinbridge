from typing import Any
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings
from app.main import app
from app.schemas.ai_twin import AiHealthResponse
from app.schemas.auth import AuthenticatedUser
from app.services.autonomy_sync_service import (
    PERMANENTLY_FORBIDDEN_AI_ACTIONS,
    evaluate_autonomy_action,
)
from app.services.dual_agent_service import DualAgentService

client = TestClient(app)

PROJECT_ID = "11111111-1111-1111-1111-111111111111"
PROP_CLIENT_ID = "22222222-2222-2222-2222-222222222222"
PROP_FREE_ID = "33333333-3333-3333-3333-333333333333"

CLIENT_ALPHA = AuthenticatedUser(id="client-a", username="client_a", email="ca@example.com", role="client")
CLIENT_BETA = AuthenticatedUser(id="client-b", username="client_b", email="cb@example.com", role="client")
FREE_ALPHA = AuthenticatedUser(id="free-a", username="free_a", email="fa@example.com", role="freelancer")
FREE_BETA = AuthenticatedUser(id="free-b", username="free_b", email="fb@example.com", role="freelancer")


def test_autonomy_levels_and_permanently_restricted_actions() -> None:
    # 13 & 14. Default Level 1 allows drafting but blocks direct application/restricted actions
    assert evaluate_autonomy_action(autonomy_level=1, action_category="draft_proposal").allowed is True
    assert evaluate_autonomy_action(autonomy_level=1, action_category="sync_context").allowed is False

    # Level 0 allows only analyze/recommend
    assert evaluate_autonomy_action(autonomy_level=0, action_category="recommend").allowed is True
    assert evaluate_autonomy_action(autonomy_level=0, action_category="draft_proposal").allowed is False

    # Level 2 allows only explicitly configured reversible actions
    assert evaluate_autonomy_action(autonomy_level=2, action_category="sync_context", allowed_automated_actions=["sync_context"]).allowed is True
    assert evaluate_autonomy_action(autonomy_level=2, action_category="sync_context", allowed_automated_actions=[]).allowed is False

    # Level 3 allows only respond_on_request
    assert evaluate_autonomy_action(autonomy_level=3, action_category="respond_on_request").allowed is True
    assert evaluate_autonomy_action(autonomy_level=3, action_category="recommend").allowed is False

    # 4 & 14. Permanently forbidden AI actions are ALWAYS blocked across all levels (0-3)
    for lvl in (0, 1, 2, 3):
        for action in PERMANENTLY_FORBIDDEN_AI_ACTIONS:
            res = evaluate_autonomy_action(
                autonomy_level=lvl,
                action_category=action,
                allowed_automated_actions=[action],
            )
            assert res.allowed is False
            assert res.execution_status == "blocked"


def test_approval_workflow_role_isolation_concurrency_sync_and_audit() -> None:
    app.dependency_overrides[get_bearer_token] = lambda: "fake-token"

    proposals: dict[str, dict[str, Any]] = {
        PROP_CLIENT_ID: {
            "id": PROP_CLIENT_ID,
            "project_id": PROJECT_ID,
            "title": "Add OAuth2 SSO",
            "description": "Support Google SSO login.",
            "category": "project_requirement",
            "created_by": FREE_ALPHA.id,
            "created_by_identity": "freelancer:free_a",
            "version": 1,
            "approval_status": "pending",
            "required_approver": "client",
        },
        PROP_FREE_ID: {
            "id": PROP_FREE_ID,
            "project_id": PROJECT_ID,
            "title": "Confirm Milestone 1 Scope",
            "description": "Confirm backend API milestone.",
            "category": "milestone_change",
            "created_by": CLIENT_ALPHA.id,
            "created_by_identity": "client:client_a",
            "version": 1,
            "approval_status": "pending",
            "required_approver": "freelancer",
        },
    }
    decision_versions: list[dict[str, Any]] = []
    canonical_reqs: list[dict[str, Any]] = []
    sync_states: dict[str, dict[str, Any]] = {}
    audit_logs: list[dict[str, Any]] = []
    notifications: list[dict[str, Any]] = []

    async def fake_dual_agent_supabase(method: str, table: str, _token: str, _settings: Settings, **kwargs: Any) -> Any:
        params = kwargs.get("params") or {}
        body = kwargs.get("json_body") or {}
        if method == "GET" and table == "projects":
            return [{"id": PROJECT_ID, "client_id": CLIENT_ALPHA.id, "title": "Proj A", "status": "active"}]
        if method == "GET" and table == "project_members":
            if params.get("user_id") == f"eq.{FREE_ALPHA.id}":
                return [{"project_id": PROJECT_ID, "user_id": FREE_ALPHA.id, "invitation_status": "accepted"}]
            return []
        if method == "POST" and table == "notifications":
            notifications.append(body)
            return [body]
        return []

    async def fake_phase9_supabase(method: str, table: str, _token: str, _settings: Settings, **kwargs: Any) -> Any:
        params = kwargs.get("params") or {}
        body = kwargs.get("json_body") or {}
        if method == "GET" and table == "project_proposals":
            pid_param = params.get("id")
            if pid_param:
                key = pid_param.replace("eq.", "")
                return [proposals[key]] if key in proposals else []
            return list(proposals.values())
        if method == "PATCH" and table == "project_proposals":
            key = params.get("id", "").replace("eq.", "")
            proposals[key] = {**proposals[key], **body}
            return [proposals[key]]
        if method == "POST" and table == "project_decision_versions":
            row = {"id": f"dv-{len(decision_versions)+1}", "created_at": "2026-12-06T00:00:00Z", **body}
            decision_versions.append(row)
            return [row]
        if method == "GET" and table == "project_decision_versions":
            return decision_versions
        if method == "POST" and table == "requirements":
            row = {"id": f"req-{len(canonical_reqs)+1}", **body}
            canonical_reqs.append(row)
            return [row]
        if method == "GET" and table == "requirements":
            return canonical_reqs
        if method == "GET" and table == "project_sync_states":
            return [sync_states[PROJECT_ID]] if PROJECT_ID in sync_states else []
        if method == "POST" and table == "project_sync_states":
            sync_states[PROJECT_ID] = {"id": "sync-1", **body}
            return [sync_states[PROJECT_ID]]
        if method == "POST" and table == "ai_action_audit_logs":
            row = {"id": f"aud-{len(audit_logs)+1}", "created_at": "2026-12-06T00:00:00Z", **body}
            audit_logs.append(row)
            return [row]
        if method == "GET" and table == "ai_action_audit_logs":
            return audit_logs
        if method == "GET" and table == "project_autonomy_settings":
            return []  # Defaults to Level 1
        return []

    try:
        with (
            patch("app.api.routes.dual_agent.supabase_user_request", side_effect=fake_dual_agent_supabase),
            patch("app.api.routes.phase9.supabase_user_request", side_effect=fake_phase9_supabase),
            patch.object(
                DualAgentService,
                "check_model_health",
                new=AsyncMock(return_value=(AiHealthResponse(configured_model="qwen3:4b", ollama_status="reachable", model_available=True), ["qwen3:4b"])),
            ),
        ):
            # 5. Unauthorized participants receive 403
            app.dependency_overrides[get_current_user] = lambda: CLIENT_BETA
            assert client.get(f"/api/governance/projects/{PROJECT_ID}/approvals").status_code == 403
            app.dependency_overrides[get_current_user] = lambda: FREE_BETA
            assert client.get(f"/api/governance/projects/{PROJECT_ID}/approvals").status_code == 403

            # 13. Autonomy defaults to Level 1; Freelancer cannot change autonomy
            app.dependency_overrides[get_current_user] = lambda: FREE_ALPHA
            aut_get = client.get(f"/api/governance/projects/{PROJECT_ID}/autonomy")
            assert aut_get.status_code == 200
            assert aut_get.json()["autonomy"]["autonomy_level"] == 1
            assert client.put(f"/api/governance/projects/{PROJECT_ID}/autonomy", json={"autonomy_level": 2}).status_code == 403

            # 2. Freelancer cannot approve client-only proposal (403)
            assert client.post(
                f"/api/governance/proposals/{PROP_CLIENT_ID}/review",
                json={"decision": "approved", "review_comments": "Self-approve"},
            ).status_code == 403

            # 3 & 6. Freelancer can reject freelancer-required proposal without modifying canonical requirements
            rej_res = client.post(
                f"/api/governance/proposals/{PROP_FREE_ID}/review",
                json={"decision": "rejected", "review_comments": "Needs revised dates"},
            )
            assert rej_res.status_code == 200
            assert rej_res.json()["proposal"]["approval_status"] == "rejected"
            assert len(canonical_reqs) == 0

            # 1, 7, 8, 11, 12. Client approves requirement proposal -> canonical req + version history + sync + audit + notification
            app.dependency_overrides[get_current_user] = lambda: CLIENT_ALPHA
            app_res = client.post(
                f"/api/governance/proposals/{PROP_CLIENT_ID}/review",
                json={"decision": "approved", "review_comments": "Approved SSO", "expected_version": 1},
            )
            assert app_res.status_code == 200
            assert app_res.json()["proposal"]["reviewed_by"] == CLIENT_ALPHA.id
            assert len(canonical_reqs) == 1
            assert canonical_reqs[0]["status"] == "approved"
            assert len(decision_versions) == 1
            assert sync_states[PROJECT_ID]["sync_status"] == "synced"
            assert len(audit_logs) >= 1
            assert len(notifications) >= 1

            # 9. Concurrent / duplicate approval attempt returns 409 Conflict
            dup_app = client.post(
                f"/api/governance/proposals/{PROP_CLIENT_ID}/review",
                json={"decision": "approved", "review_comments": "Duplicate"},
            )
            assert dup_app.status_code == 409

            # 10. Idempotent sync does not duplicate changes
            s1 = client.post(f"/api/governance/projects/{PROJECT_ID}/sync", json={"idempotency_key": "sync-key-1", "force": False})
            assert s1.status_code == 200
            s2 = client.post(f"/api/governance/projects/{PROJECT_ID}/sync", json={"idempotency_key": "sync-key-1", "force": False})
            assert s2.status_code == 200
            assert s2.json()["duplicate_sync"] is True
    finally:
        app.dependency_overrides.clear()
