"""Phase 11: Reports, PDF Export, Progress Tracking, Notifications & Security Tests."""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.schemas.auth import AuthenticatedUser
from app.schemas.phase11 import NotificationEventInput
from app.services.notification_engine import emit_notification_event
from app.services.pdf_service import generate_project_report_pdf
from app.services.report_service import compute_project_progress

client = TestClient(app)

PROJECT_ID = "11111111-1111-1111-1111-111111111111"
REPORT_ID = "22222222-2222-2222-2222-222222222222"
NOTIF_ID = "33333333-3333-3333-3333-333333333333"

CLIENT_ALPHA = AuthenticatedUser(
    id="client-a", username="client_a", email="ca@example.com", role="client"
)
CLIENT_BETA = AuthenticatedUser(
    id="client-b", username="client_b", email="cb@example.com", role="client"
)


def _override_user(user: AuthenticatedUser):
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_bearer_token] = lambda: "test-token"


def test_progress_calculation_uses_real_data_and_never_invents_metrics() -> None:
    import asyncio

    settings = Settings()

    async def fake_supabase(method: str, table: str, token: str, s: Settings, **kwargs: Any):
        if table == "project_milestones":
            return [{"status": "completed"}, {"status": "pending"}]
        if table == "project_requirements":
            return [{"status": "approved"}, {"status": "approved"}, {"status": "pending"}]
        return []

    with patch("app.services.report_service.supabase_user_request", side_effect=fake_supabase):
        metrics = asyncio.run(
            compute_project_progress(
                project={"id": PROJECT_ID, "status": "in_progress"},
                token="tok",
                settings=settings,
            )
        )
    assert metrics.total_milestones == 2
    assert metrics.completed_milestones == 1
    assert metrics.milestone_completion_pct == 50.0
    assert metrics.approved_requirements == 2
    assert metrics.total_requirements == 3

    # Empty project: must NOT fabricate 100% or fake tasks
    with patch("app.services.report_service.supabase_user_request", new=AsyncMock(return_value=[])):
        empty_metrics = asyncio.run(
            compute_project_progress(
                project={"id": PROJECT_ID, "status": "open"},
                token="tok",
                settings=settings,
            )
        )
    assert empty_metrics.total_milestones == 0
    assert empty_metrics.milestone_completion_pct is None


def test_reportlab_pdf_generation_produces_valid_pdf_bytes() -> None:
    pdf_bytes = generate_project_report_pdf(
        {
            "report_type": "complete_project",
            "report_type_label": "Complete Project Report",
            "generated_at": "2026-12-06T08:00:00Z",
            "overview": {
                "title": "TwinBridge Demo Project",
                "status": "in_progress",
                "progress": {
                    "overall_status": "in_progress",
                    "completed_milestones": 2,
                    "total_milestones": 4,
                    "milestone_completion_pct": 50.0,
                    "approved_requirements": 3,
                    "total_requirements": 4,
                    "requirement_approval_pct": 75.0,
                    "pending_approvals": 1,
                    "open_conflicts": 0,
                    "sync_health": "synced",
                },
            },
            "requirements": {"approved": [1, 2, 3], "confirmed": [], "pending": [4], "rejected": []},
            "communication": {"human_threads_count": 2, "approved_decisions": [], "note": "Safe summary"},
            "ai_activity": {"dual_agent_proposals_count": 1, "audit_logs": [], "note": "No private reasoning"},
            "solution_discovery": {"top_references": []},
            "approval_governance": {"pending_approvals": [{}], "approved_proposals": [], "rejected_proposals": []},
            "completion": {"completed_milestones": [1, 2], "remaining_milestones": [3, 4], "final_project_status": "in_progress"},
        }
    )
    assert pdf_bytes.startswith(b"%PDF-")
    assert len(pdf_bytes) > 1000


def test_report_generation_download_and_unauthorized_isolation() -> None:
    _override_user(CLIENT_ALPHA)
    test_settings = Settings()
    app.dependency_overrides[get_settings] = lambda: test_settings

    async def fake_supabase(method: str, table: str, token: str, s: Settings, **kwargs: Any):
        if method == "GET" and table == "projects":
            return [{"id": PROJECT_ID, "title": "Alpha Project", "status": "open", "client_id": "client-a"}]
        if method == "GET" and table == "project_reports":
            return [
                {
                    "id": REPORT_ID,
                    "project_id": PROJECT_ID,
                    "version": 1,
                    "report_type": "complete_project",
                    "title": "Complete Project Report v1",
                    "status": "finalized",
                    "report_data": {
                        "report_type": "complete_project",
                        "report_type_label": "Complete Project Report",
                        "generated_at": "2026-12-06T08:00:00Z",
                        "overview": {"title": "Alpha Project", "status": "open", "progress": {}},
                    },
                }
            ]
        if method == "POST" and table == "project_reports":
            return [{"id": REPORT_ID, **kwargs["json_body"]}]
        if method == "POST" and table == "notifications":
            return [{"id": NOTIF_ID, **kwargs["json_body"]}]
        return []

    try:
        with (
            patch("app.api.routes.dual_agent.supabase_user_request", side_effect=fake_supabase),
            patch("app.api.routes.phase11_reports.supabase_user_request", side_effect=fake_supabase),
            patch("app.services.report_service.supabase_user_request", side_effect=fake_supabase),
            patch("app.services.notification_engine.supabase_user_request", side_effect=fake_supabase),
        ):
            gen = client.post(
                f"/api/reports/projects/{PROJECT_ID}/generate",
                json={"report_type": "complete_project"},
            )
            assert gen.status_code == 200
            assert gen.json()["pdf_size_bytes"] > 500

            dl = client.get(f"/api/reports/{REPORT_ID}/download")
            assert dl.status_code == 200
            assert dl.headers["content-type"] == "application/pdf"
            assert dl.content.startswith(b"%PDF-")

            # Cross-client isolation: CLIENT_BETA cannot download CLIENT_ALPHA's report
            _override_user(CLIENT_BETA)
            blocked = client.get(f"/api/reports/{REPORT_ID}/download")
            assert blocked.status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_notification_engine_idempotency_preferences_and_unconfigured_providers() -> None:
    import asyncio

    settings = Settings(resend_api_key="", email_from_address="", whatsapp_access_token="")
    inserted: list[dict[str, Any]] = []

    async def fake_db(method: str, table: str, token: str, s: Settings, **kwargs: Any):
        if method == "GET" and table == "notifications":
            return inserted
        if method == "GET" and table == "notification_preferences":
            return [{"user_id": "client-a", "in_app_enabled": True, "email_enabled": True, "whatsapp_enabled": False, "notify_reports": True}]
        if method == "POST" and table == "notifications":
            row = {"id": NOTIF_ID, **kwargs["json_body"]}
            inserted.append(row)
            return [row]
        return []

    event = NotificationEventInput(
        event_type="report_generated",
        category="report",
        project_id=PROJECT_ID,
        recipient_user_id="client-a",
        title="Report Ready",
        message="Your PDF report is ready.",
        idempotency_key="rep-123",
    )

    with patch("app.services.notification_engine.supabase_user_request", side_effect=fake_db):
        first = asyncio.run(
            emit_notification_event(event=event, token="tok", settings=settings, recipient_email="ca@example.com")
        )
        assert first["duplicate"] is False
        deliveries = {d["channel"]: d["status"] for d in first["deliveries"]}
        assert deliveries["in_app"] == "sent"
        assert deliveries["email"] == "skipped_unconfigured"
        assert deliveries["whatsapp"] == "skipped_disabled"

        # Second call with same idempotency_key must be deduplicated
        second = asyncio.run(
            emit_notification_event(event=event, token="tok", settings=settings, recipient_email="ca@example.com")
        )
        assert second["duplicate"] is True


def test_notifications_cross_user_isolation_and_delivery_status() -> None:
    _override_user(CLIENT_BETA)
    app.dependency_overrides[get_settings] = lambda: Settings()
    try:
        with patch("app.api.routes.phase11_notifications.supabase_user_request", new=AsyncMock(return_value=[])):
            # Cross-user mark read returns 404 because query scopes user_id=eq.client-b
            res = client.patch(f"/api/notifications/{NOTIF_ID}/read")
            assert res.status_code == 404

            status_res = client.get("/api/notifications/delivery-status")
            assert status_res.status_code == 200
            providers = status_res.json()["providers"]
            assert providers["email"]["status"] == "not_configured"
            assert providers["whatsapp"]["status"] == "not_configured"
    finally:
        app.dependency_overrides.clear()
