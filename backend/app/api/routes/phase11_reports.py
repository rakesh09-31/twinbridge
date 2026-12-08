"""Phase 11: Project Reports, PDF Export & Progress Tracking API routes."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.api.routes.domain import _validate_uuid, supabase_user_request
from app.api.routes.dual_agent import _require_authorized_participant
from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser
from app.schemas.phase11 import (
    REPORT_TYPE_LABELS,
    GenerateReportRequest,
    NotificationEventInput,
    ReportType,
)
from app.services.notification_engine import emit_notification_event
from app.services.pdf_service import generate_project_report_pdf
from app.services.report_service import assemble_project_report, compute_project_progress

router = APIRouter(tags=["phase11-reports"])


@router.get("/projects/{project_id}/progress")
async def get_project_progress(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Return real-data project progress metrics for authorized project participants."""
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    metrics = await compute_project_progress(project=project, token=token, settings=settings)
    return {
        "project_id": str(project["id"]),
        "project_title": project.get("title") or "Untitled Project",
        "progress": metrics.model_dump(),
    }


@router.get("/reports/projects/{project_id}")
async def get_project_report_overview(
    project_id: str,
    report_type: ReportType = Query(default="complete_project"),
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Assemble live authorized report preview data and return report history."""
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    pid = str(project["id"])
    report_data = await assemble_project_report(
        project=project,
        report_type=report_type,
        token=token,
        settings=settings,
    )
    try:
        history = await supabase_user_request(
            "GET",
            "project_reports",
            token,
            settings,
            params={"project_id": f"eq.{pid}", "order": "created_at.desc", "limit": "20"},
        )
    except Exception:
        history = []

    return {
        "project_id": pid,
        "report_data": report_data,
        "history": history if isinstance(history, list) else [],
    }


@router.post("/reports/projects/{project_id}/generate")
async def generate_project_report(
    project_id: str,
    payload: GenerateReportRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Generate a structured project report and PDF artifact for authorized participants."""
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    pid = str(project["id"])

    report_data = await assemble_project_report(
        project=project,
        report_type=payload.report_type,
        token=token,
        settings=settings,
    )
    pdf_bytes = generate_project_report_pdf(report_data)

    existing = []
    try:
        existing = await supabase_user_request(
            "GET",
            "project_reports",
            token,
            settings,
            params={"project_id": f"eq.{pid}", "order": "version.desc", "limit": "1"},
        )
    except Exception:
        existing = []
    next_version = (int(existing[0]["version"]) + 1) if isinstance(existing, list) and existing else 1
    report_title = (
        payload.title.strip()
        if payload.title and payload.title.strip()
        else f"{REPORT_TYPE_LABELS.get(payload.report_type, 'Project Report')} v{next_version}"
    )

    pdf_path = f"{pid}/report-v{next_version}-{payload.report_type}.pdf"
    created_rows = await supabase_user_request(
        "POST",
        "project_reports",
        token,
        settings,
        json_body={
            "project_id": pid,
            "version": next_version,
            "generated_by": current_user.id,
            "status": "draft",
            "report_type": payload.report_type,
            "title": report_title,
            "storage_bucket": settings.report_storage_bucket,
            "report_data": report_data,
            "pdf_path": pdf_path,
        },
        prefer="return=representation",
    )
    report_row = created_rows[0] if isinstance(created_rows, list) and created_rows else {}
    report_id = str(report_row.get("id") or uuid.uuid4())

    await emit_notification_event(
        event=NotificationEventInput(
            event_type="report_generated",
            category="report",
            project_id=pid,
            recipient_user_id=current_user.id,
            entity_type="project_report",
            entity_id=report_id,
            title=f"Report Ready: {report_title}",
            message=f"{REPORT_TYPE_LABELS.get(payload.report_type, 'Project Report')} is ready for download.",
            action_url=f"/app/projects/{pid}/reports",
            idempotency_key=f"report-generated-{report_id}-{current_user.id}",
        ),
        token=token,
        settings=settings,
        recipient_email=current_user.email,
    )

    return {
        "report": report_row,
        "pdf_size_bytes": len(pdf_bytes),
    }


@router.get("/reports/projects/{project_id}/history")
async def list_project_reports_history(
    project_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """List saved reports for an authorized project."""
    project = await _require_authorized_participant(project_id, current_user, token, settings)
    pid = str(project["id"])
    rows = await supabase_user_request(
        "GET",
        "project_reports",
        token,
        settings,
        params={"project_id": f"eq.{pid}", "order": "created_at.desc", "limit": "50"},
    )
    return {
        "project_id": pid,
        "reports": rows if isinstance(rows, list) else [],
    }


@router.get("/reports/{report_id}")
async def get_report_detail(
    report_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Fetch a single report after verifying project participant authorization."""
    clean_id = _validate_uuid(report_id, "report_id")
    rows = await supabase_user_request(
        "GET",
        "project_reports",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")
    report_row = rows[0]
    await _require_authorized_participant(str(report_row["project_id"]), current_user, token, settings)
    return {"report": report_row}


@router.get("/reports/{report_id}/download")
async def download_report_pdf(
    report_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Stream an authorized project PDF report generated with ReportLab (never public)."""
    clean_id = _validate_uuid(report_id, "report_id")
    rows = await supabase_user_request(
        "GET",
        "project_reports",
        token,
        settings,
        params={"id": f"eq.{clean_id}", "limit": "1"},
    )
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")
    report_row = rows[0]
    project = await _require_authorized_participant(
        str(report_row["project_id"]), current_user, token, settings
    )

    report_data = report_row.get("report_data") or {}
    if not report_data:
        report_data = await assemble_project_report(
            project=project,
            report_type=report_row.get("report_type") or "complete_project",
            token=token,
            settings=settings,
        )

    pdf_bytes = generate_project_report_pdf(report_data)
    filename = f"twinbridge-report-{clean_id[:8]}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )
