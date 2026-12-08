"""Phase 11: ReportLab PDF Report Generator for TwinBridge AI."""

from __future__ import annotations

from io import BytesIO
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def _draw_page_footer(canvas: Any, doc: Any) -> None:
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(colors.HexColor("#6B7280"))
    canvas.drawString(
        doc.leftMargin,
        24,
        "TwinBridge AI | Team Trikal | Two AI Assistants. One Shared Vision. Better Project Outcomes.",
    )
    canvas.drawRightString(doc.pagesize[0] - doc.rightMargin, 24, f"Page {doc.page}")
    canvas.restoreState()


def _styled_table(data: list[list[str]], col_widths: list[int] | None = None) -> Table:
    table = Table(data, colWidths=col_widths, repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1E1B4B")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    return table


def generate_project_report_pdf(report_data: dict[str, Any]) -> bytes:
    """Render a multi-page branded TwinBridge AI PDF report using ReportLab."""
    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=letter,
        leftMargin=48,
        rightMargin=48,
        topMargin=48,
        bottomMargin=44,
        title=str(report_data.get("report_type_label") or "TwinBridge AI Project Report"),
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "TBTitle",
        parent=styles["Title"],
        textColor=colors.HexColor("#1E1B4B"),
        fontSize=20,
        spaceAfter=6,
    )
    h2_style = ParagraphStyle(
        "TBH2",
        parent=styles["Heading2"],
        textColor=colors.HexColor("#5B21B6"),
        fontSize=13,
        spaceBefore=12,
        spaceAfter=6,
    )
    body_style = styles["BodyText"]

    overview = report_data.get("overview") or {}
    progress = overview.get("progress") or {}
    req = report_data.get("requirements") or {}
    comm = report_data.get("communication") or {}
    ai = report_data.get("ai_activity") or {}
    disc = report_data.get("solution_discovery") or {}
    gov = report_data.get("approval_governance") or {}
    comp = report_data.get("completion") or {}
    report_type = str(report_data.get("report_type") or "complete_project")

    story: list[Any] = [
        Paragraph("TwinBridge AI — Project Report", title_style),
        Paragraph(
            f"<b>Type:</b> {report_data.get('report_type_label', 'Project Report')} &nbsp;|&nbsp; "
            f"<b>Generated:</b> {report_data.get('generated_at', '')[:19]} UTC",
            body_style,
        ),
        Paragraph(
            f"<b>Project:</b> {overview.get('title', 'Untitled Project')} &nbsp;|&nbsp; "
            f"<b>Status:</b> {overview.get('status', 'open')}",
            body_style,
        ),
        Spacer(1, 12),
    ]

    # Overview & Progress Table
    story.append(Paragraph("1. Project Overview & Progress Metrics", h2_style))
    ms_pct = (
        f"{progress.get('milestone_completion_pct')}%"
        if progress.get("milestone_completion_pct") is not None
        else "No milestones recorded"
    )
    req_pct = (
        f"{progress.get('requirement_approval_pct')}%"
        if progress.get('requirement_approval_pct') is not None
        else "No requirements recorded"
    )
    story.append(
        _styled_table(
            [
                ["Metric", "Value"],
                ["Overall Project Status", str(progress.get("overall_status", "open"))],
                [
                    "Milestones (Completed / Total)",
                    f"{progress.get('completed_milestones', 0)} / {progress.get('total_milestones', 0)} ({ms_pct})",
                ],
                [
                    "Requirements (Approved / Total)",
                    f"{progress.get('approved_requirements', 0)} / {progress.get('total_requirements', 0)} ({req_pct})",
                ],
                ["Pending Approvals", str(progress.get("pending_approvals", 0))],
                ["Open Conflicts", str(progress.get("open_conflicts", 0))],
                ["Synchronization Health", str(progress.get("sync_health", "not_synced"))],
            ],
            col_widths=[220, 290],
        )
    )

    if report_type in {"complete_project", "requirements"}:
        story.append(Paragraph("2. Requirements Summary", h2_style))
        story.append(
            _styled_table(
                [
                    ["Category", "Count"],
                    ["Approved", str(len(req.get("approved") or []))],
                    ["Confirmed", str(len(req.get("confirmed") or []))],
                    ["Pending / Draft", str(len(req.get("pending") or []))],
                    ["Rejected", str(len(req.get("rejected") or []))],
                ],
                col_widths=[220, 290],
            )
        )

    if report_type in {"complete_project", "communication_summary"}:
        story.append(Paragraph("3. Communication Summary", h2_style))
        story.append(
            Paragraph(
                f"Active human conversation threads: {comm.get('human_threads_count', 0)}. "
                f"Approved decisions: {len(comm.get('approved_decisions') or [])}. "
                f"{comm.get('note', '')}",
                body_style,
            )
        )

    if report_type in {"complete_project", "ai_activity"}:
        story.append(Paragraph("4. AI Activity & Audit Summary", h2_style))
        story.append(
            Paragraph(
                f"Dual-agent proposals: {ai.get('dual_agent_proposals_count', 0)}. "
                f"Audit events included: {len(ai.get('audit_logs') or [])}. "
                f"{ai.get('note', '')}",
                body_style,
            )
        )

    if report_type in {"complete_project", "solution_discovery"}:
        story.append(Paragraph("5. Solution Discovery References (Suggestions Only)", h2_style))
        refs = disc.get("top_references") or []
        if refs:
            rows = [["Title", "Category", "Verification", "Complexity"]]
            for r in refs[:8]:
                rows.append(
                    [
                        str(r.get("title") or "")[:45],
                        str(r.get("category") or ""),
                        "Live Web" if r.get("is_live_web_verified") else "AI-Only",
                        str(r.get("complexity_level") or "medium"),
                    ]
                )
            story.append(_styled_table(rows, col_widths=[180, 130, 100, 100]))
        else:
            story.append(Paragraph("No solution discovery references recorded for this project.", body_style))

    if report_type in {"complete_project", "approval_decision", "project_completion"}:
        story.append(Paragraph("6. Governance, Approvals & Completion", h2_style))
        story.append(
            _styled_table(
                [
                    ["Governance Item", "Count / Status"],
                    ["Pending Proposals", str(len(gov.get("pending_approvals") or []))],
                    ["Approved Proposals", str(len(gov.get("approved_proposals") or []))],
                    ["Rejected Proposals", str(len(gov.get("rejected_proposals") or []))],
                    ["Completed Milestones", str(len(comp.get("completed_milestones") or []))],
                    ["Remaining Milestones", str(len(comp.get("remaining_milestones") or []))],
                    ["Final Project Status", str(comp.get("final_project_status", "open"))],
                ],
                col_widths=[220, 290],
            )
        )

    doc.build(story, onFirstPage=_draw_page_footer, onLaterPages=_draw_page_footer)
    return buffer.getvalue()
