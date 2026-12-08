# TwinBridge AI — API Documentation

Base URL (local development): `http://localhost:8000`

## Health & Auth Endpoints
- `GET /` — Service metadata.
- `GET /api/health` — Backend health check.
- `GET /api/health/supabase` — Safe Supabase connection & publishable key check.
- `GET /api/auth/status` — Backend Supabase Auth status.
- `GET /api/auth/capabilities` — Live Email Auth & `SUPABASE_SECRET_KEY` username-login status.
- `GET /api/auth/username-availability?username=...` — Rate-limited format & availability check.
- `POST /api/auth/register` — Validated Client/Freelancer registration enforcing mandatory lowercase `username`.
- `POST /api/auth/login` — Rate-limited Username or Email + Password login via Supabase Auth.
- `GET /api/auth/me` — Verified authenticated user & profile from Bearer token.
- `GET /api/auth/client-only` & `GET /api/auth/freelancer-only` — Role-enforced endpoints (`403` on mismatch).
- `PATCH /api/auth/profile` — Updates editable profile fields (`full_name`, `bio`, `location`, `primary_skill`, `skills`, `avatar_url`); forbids `username` and `role`.

## Phase 3 Client Portal Endpoints (Bearer Token Required)
- `GET /api/client/dashboard` *(client-only)* — Total/active/completed/draft counts, pending invitations count, recent projects, and `activity_logs`.
- `GET /api/client/company-profile`, `PUT /api/client/company-profile` *(client-only)* — Read/upsert `public.client_profiles`.
- `GET /api/projects` — RLS-scoped projects (`client_id` filter for clients; supports `status` and `search` filters).
- `POST /api/projects` *(client-only)* — Create project (`project_title`, `description`, `category`, `budget_min`, `budget_max`, `currency`, `deadline`, `visibility`, optional `initial_requirements` in `project_requirements`, and `activity_logs` entry).
- `GET /api/projects/{project_id}` — RLS-scoped project details with `requirements` and `members`.
- `PATCH /api/projects/{project_id}`, `DELETE /api/projects/{project_id}` *(client-only)* — Update/archive or delete owned project.
- `GET /api/projects/{project_id}/members`, `POST /api/projects/{project_id}/members` *(client-only)* — Project membership list and direct user invitation.
- `POST /api/projects/{project_id}/invitations` *(client-only)* — Verifies project ownership under caller JWT, resolves freelancer `@username` server-side, creates `project_members` invitation under caller RLS, and logs activity.
- `GET /api/projects/{project_id}/requirements`, `POST /api/projects/{project_id}/requirements` *(client-only)* — List or add `project_requirements`.

## Phase 3 Freelancer Portal Endpoints (Bearer Token Required)
- `GET /api/freelancer/dashboard` *(freelancer-only)* — Active/completed counts, pending invitations, assigned projects, skills/portfolio counts, and activity feed.
- `GET /api/freelancer/projects/explore` *(freelancer-only)* — Browse RLS-authorized projects (`visibility = 'public'`, pending invitations, or accepted memberships) with `search`, `category`, and `my_work_only` filters.
- `PATCH /api/projects/{project_id}/invitations/respond` *(freelancer-only)* — Accept or decline own `project_members` invitation under RLS.
- `GET /api/freelancer/skills`, `POST /api/freelancer/skills`, `PATCH /api/freelancer/skills/{skill_id}`, `DELETE /api/freelancer/skills/{skill_id}` *(freelancer-only)* — Manage `public.freelancer_skills`.
- `GET /api/freelancer/portfolio`, `POST /api/freelancer/portfolio`, `PATCH /api/freelancer/portfolio/{item_id}`, `DELETE /api/freelancer/portfolio/{item_id}` *(freelancer-only)* — Manage `public.freelancer_portfolio` with short-lived signed media URLs.

## Authorized Private Storage Endpoints (Bearer Token Required, RLS Enforced)
- `POST /api/storage/upload?bucket=...&filename=...&project_id=...` — Binary file upload to private `profile-avatars`, `project-attachments`, or `portfolio-media` buckets using caller JWT (never `service_role`).
- `POST /api/storage/signed-url` — Short-lived signed URL generation (`60–86400s`) under caller Storage RLS.
- `GET /api/projects/{project_id}/attachments` — List authorized `project-attachments` objects with signed URLs.
- `DELETE /api/storage/object` — Delete authorized storage object under caller RLS.

## Phase 4 Unified Chat Endpoints (Bearer Token Required, RLS Enforced)
- `GET /api/conversations` — List authorized active `human_to_human` shared project conversations with latest message preview, participant identities, and unread counts.
- `GET /api/conversations/unread-counts` — Total and per-conversation unread message counts computed from `conversation_read_states.last_read_at`.
- `POST /api/conversations` — Idempotently creates or retrieves the project's canonical `human_to_human` conversation after verifying ownership or accepted `project_members` status (`403` for unrelated users, including public project browsers).
- `GET /api/conversations/{conversation_id}` — Conversation details, project summary, participants, and delivery/read states.
- `GET /api/conversations/{conversation_id}/messages` — Chronological paginated message history (`limit`, `before` timestamp cursor, `has_more`), hydrated attachments + signed URLs, delivery status, and non-read delivery ACK.
- `POST /api/conversations/{conversation_id}/messages` — Send validated `text`/`file` messages (`1–5000` chars); derives `sender_id = current_user.id`, `sender_type = current_user.role`, `is_ai_generated = false` strictly from verified JWT; validates attachment ownership.
- `PATCH /api/conversations/{conversation_id}/read` — Explicitly update caller's `conversation_read_states` (`delivered` or `read` + optional `last_read_message_id`).
- `POST /api/conversations/{conversation_id}/attachments/upload?filename=...` — Upload non-audio/video document/image attachments (`<= 25 MB`) to private `project-attachments/<project_id>/...` using caller's JWT.
- `GET /api/conversations/{conversation_id}/attachments/{attachment_id}/url` — Verify attachment belongs to `conversation_id` under RLS and return a short-lived signed URL (`3600s`).

## Phase 5+ Scaffolds (Preserved)
- `/api/projects/{project_id}/conversations`, `/messages`, `/attachments`, `/voice-messages`, `/suggestions`, `/approvals`, `/activity`
- `/api/ai/client-twin`, `/api/ai/freelancer-assistant`, `/api/notifications`


## Phase 5 Endpoints (`/api`)
- `POST /api/integrations/whatsapp/connect`, `GET /api/integrations/whatsapp/status`
- `GET /api/webhooks/whatsapp`, `POST /api/webhooks/whatsapp`
- `GET /api/communications/whatsapp`, `POST /api/communications/whatsapp/send`
- `POST /api/communications/email/send`, `GET /api/communications/email`, `POST /api/webhooks/email`
- `POST /api/voice/upload`, `GET /api/voice/{voice_id}`, `POST /api/voice/{voice_id}/transcribe`, `GET /api/voice/{voice_id}/transcription`, `PATCH /api/voice/facts/{fact_id}/confirm`
- `GET /api/communications`, `GET /api/communications/preferences`, `PUT /api/communications/preferences`


## Phase 6 Endpoints (`/api/client/ai-twin`)
- `GET /api/client/ai-twin`, `GET /api/client/ai-twin/projects/{project_id}`
- `POST /api/client/ai-twin/chat`, `GET /api/client/ai-twin/conversations`, `GET /api/client/ai-twin/conversations/{conversation_id}`
- `GET /api/client/ai-twin/projects/{project_id}/knowledge`, `POST /api/client/ai-twin/projects/{project_id}/facts`, `GET /api/client/ai-twin/projects/{project_id}/facts/history`
- `POST /api/client/ai-twin/projects/{project_id}/requirements/draft`, `GET /api/client/ai-twin/projects/{project_id}/requirements`
- `POST /api/client/ai-twin/projects/{project_id}/suggestions`, `GET /api/client/ai-twin/projects/{project_id}/suggestions`, `PATCH /api/client/ai-twin/suggestions/{suggestion_id}`
- `POST /api/client/ai-twin/approvals`, `GET /api/client/ai-twin/approvals`, `POST /api/client/ai-twin/approvals/{approval_id}/respond`
- `POST /api/client/ai-twin/projects/{project_id}/freelancer-answer`

## Phase 7 Endpoints (`/api/freelancer/ai`)
- `GET /api/freelancer/ai/health` — Freelancer-authenticated Ollama & `qwen3:4b` availability check.
- `GET /api/freelancer/ai/overview` — Dashboard overview (freelancer profile, model health, active/pending/completed projects, deadlines, productivity counts, recent conversations).
- `POST /api/freelancer/ai/chat`, `GET /api/freelancer/ai/conversations`, `GET /api/freelancer/ai/conversations/{conversation_id}`, `DELETE /api/freelancer/ai/conversations/{conversation_id}`
- `GET /api/freelancer/ai/projects/{project_id}/analysis`, `POST /api/freelancer/ai/projects/{project_id}/analyze`
- `GET /api/freelancer/ai/projects/{project_id}/technical-plan`, `POST /api/freelancer/ai/projects/{project_id}/technical-plan`, `PUT /api/freelancer/ai/projects/{project_id}/technical-plan/{plan_id}`
- `POST /api/freelancer/ai/projects/{project_id}/questions`, `POST /api/freelancer/ai/projects/{project_id}/summarize-chat`, `POST /api/freelancer/ai/projects/{project_id}/draft-update`
- `GET /api/freelancer/ai/projects/{project_id}/memory`, `POST /api/freelancer/ai/projects/{project_id}/memory`, `PATCH /api/freelancer/ai/memory/{memory_id}`

## Phase 8 Endpoints (`/api/dual-agent`)
- `GET /api/dual-agent/health` — Dual-Agent Engine model health check.
- `GET /api/dual-agent/projects/{project_id}/overview` — Coordination overview (conversation, messages, conflicts, proposals, execution limits).
- `POST /api/dual-agent/projects/{project_id}/start` — Initialize project dual-agent coordination session.
- `GET /api/dual-agent/projects/{project_id}/messages`, `POST /api/dual-agent/projects/{project_id}/messages` — List/post role-derived coordination messages with duplicate detection.
- `POST /api/dual-agent/projects/{project_id}/run` — Execute bounded dual-agent exchange (max 4 exchanges / 8 model calls).
- `GET /api/dual-agent/projects/{project_id}/conflicts`, `POST /api/dual-agent/projects/{project_id}/conflicts/detect`, `POST /api/dual-agent/conflicts/{conflict_id}/resolve`
- `GET /api/dual-agent/projects/{project_id}/proposals`, `POST /api/dual-agent/proposals/{proposal_id}/review`
- `GET /api/dual-agent/projects/{project_id}/summary` — Structured coordination summary.

## Phase 9 Endpoints (`/api/governance`)
- `GET /api/governance/projects/{project_id}/approvals`, `POST /api/governance/projects/{project_id}/proposals`, `POST /api/governance/proposals/{proposal_id}/review`
- `GET /api/governance/projects/{project_id}/sync`, `POST /api/governance/projects/{project_id}/sync`
- `GET /api/governance/projects/{project_id}/decisions`
- `GET /api/governance/projects/{project_id}/autonomy`, `PUT /api/governance/projects/{project_id}/autonomy`, `POST /api/governance/projects/{project_id}/autonomy/evaluate`
- `GET /api/governance/projects/{project_id}/audit-logs`


## Phase 10 Endpoints (`/api/discovery`)
- `GET /api/discovery/health` — Search provider configuration status and Qwen3:4B availability (never exposes API keys).
- `POST /api/discovery/projects/{project_id}/search` — Run Qwen3:4B query planning, optional live web search, and synthesis.
- `GET /api/discovery/projects/{project_id}/sessions` — List discovery sessions for an authorized project.
- `GET /api/discovery/projects/{project_id}/results` — List discovery results with session, category, and bookmark filters.
- `GET /api/discovery/results/{result_id}` — Fetch single discovery result details, bookmark state, and share records.
- `POST /api/discovery/results/{result_id}/bookmark` — Toggle bookmark on a discovery result.
- `POST /api/discovery/results/{result_id}/share` — Share a reference into project chat or dual-agent context.
- `POST /api/discovery/results/{result_id}/analyze` — Run Qwen3:4B deep evaluation on a single reference.
- `POST /api/discovery/results/{result_id}/proposal` — Create a Phase 9 pending `project_proposals` entry from a discovery result.


## Phase 11 Endpoints (`/api/reports`, `/api/projects/{project_id}/progress`, `/api/notifications`)
- `GET /api/projects/{project_id}/progress` — Real-data milestone, requirement, approval, conflict, and sync health metrics.
- `GET /api/reports/projects/{project_id}` — Authorized report preview JSON and history.
- `POST /api/reports/projects/{project_id}/generate` — Generate and persist a typed ReportLab PDF report.
- `GET /api/reports/projects/{project_id}/history`, `GET /api/reports/{report_id}`, `GET /api/reports/{report_id}/download` — Report history, detail, and authenticated PDF download.
- `GET /api/notifications`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/{id}/read`, `POST /api/notifications/mark-all-read`, `DELETE /api/notifications/{id}` — Paginated user-scoped notification center APIs.
- `GET /api/notifications/preferences`, `PUT /api/notifications/preferences`, `GET /api/notifications/delivery-status` — Channel/category preferences and provider configuration status.


## Chat Interface Phase 1 Endpoints (`/api/client`)
- `GET /api/client/connected-freelancers` — Lists freelancers connected via accepted `project_members` with project title, last message preview, timestamp, and unread count.
- `POST /api/client/freelancer-ai/chat` — Client queries a connected freelancer's AI Assistant using authorized project context only.
- `GET /api/client/ai-twin/facts/all`, `PATCH /api/client/ai-twin/facts/{fact_id}`, `DELETE /api/client/ai-twin/facts/{fact_id}` — Cross-project personal knowledge viewing, confirmation/rejection, sharing toggle, and deletion with `client_ai_fact_history` audit logging.
