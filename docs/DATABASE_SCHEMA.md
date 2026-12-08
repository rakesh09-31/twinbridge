# TwinBridge AI — Database Schema

## Complete Supabase PostgreSQL Schema & Storage Architecture

Ordered, non-destructive SQL migrations live under `supabase/migrations/`:
1. `001_twinbridge_schema.sql` — Base collaboration tables (`profiles`, `projects`, `project_members`, `conversations`, `messages`, `agent_messages`, `voice_transcripts`, `external_channel_accounts`, `external_message_events`, `design_references`, `client_memory`, `requirements`, `ai_suggestions`, `approvals`, `agent_permissions`, `project_decisions`, `notifications`, `project_reports`).
2. `002_twinbridge_triggers.sql` — `auth.users` trigger, profile/member guards, and `validate_message_project_match()`.
3. `003_twinbridge_rls_policies.sql` — Non-recursive `SECURITY DEFINER` helpers (`is_project_owner`, `is_project_member`, `is_accepted_freelancer`, `has_project_access`, `can_access_conversation`) and RLS policies.
4. `004_twinbridge_auth_profiles.sql` — Mandatory lowercase `username` (`NOT NULL`, `UNIQUE`, `^[a-z0-9][a-z0-9_]{2,29}$`), `mobile_number`, `role` (`client` | `freelancer`), `primary_skill`, `email_verified`, `phone_verified`, `sync_auth_user_verification()`, and immutable `username` / `role` guards.
5. `005_twinbridge_domain_completion.sql` — Completes domain entities (`freelancer_skills`, `client_profiles`, `project_requirements`, `message_attachments`, `voice_messages`, `client_ai_twins`, `freelancer_ai_assistants`, `ai_conversations`, `project_approvals`, `external_integrations`, `activity_logs`, plus aligned columns on `profiles`, `projects`, `project_members`, `conversations`, `messages`, `ai_suggestions`, `notifications`), `compute_profile_completion_trigger()`, and non-recursive RLS policies.
6. `006_twinbridge_storage.sql` — Creates 4 private Supabase Storage buckets (`profile-avatars`, `project-attachments`, `voice-messages`, `portfolio-media`) and scoped `storage.objects` RLS policies.
7. `007_twinbridge_security_hardening.sql` — Revokes `PUBLIC`/`anon` `EXECUTE` privileges on `SECURITY DEFINER` helpers, enforces `p_user_id = auth.uid()` guards inside helpers, restricts Auth trigger execution, and pins `SET search_path = public` on all helper/trigger functions.
8. `008_phase3_portal_support.sql` — Adds `is_invited_project_member()` + updates `projects_select_authorized` to allow `visibility = 'public'` and pending invited project discovery while preserving `private` isolation; adds `freelancer_skills_update_own`; creates `freelancer_portfolio` table with freelancer-only RLS.
9. `009_phase4_unified_chat.sql` — Prevents duplicate active `human_to_human` shared project threads (`uq_conversations_project_human_active`), hardens `messages_insert_scoped` against cross-role `sender_type` spoofing, adds `touch_conversation_updated_at()`, creates `conversation_read_states` with participant RLS, and enables `supabase_realtime` on `conversations`, `messages`, `message_attachments`, and `conversation_read_states`.
10. `supabase/verify_setup.sql` — Non-destructive `PASS`/`FAIL` verification script for core tables, constraints, functions, triggers, policies, and storage buckets.

---

## Domain Tables & Relationships (31 `public` Tables)

- **Identity & Portals (Phase 3 Active):** `profiles` (1:1 `auth.users`) → `client_profiles` (1:1), `freelancer_skills` (1:N), `freelancer_portfolio` (1:N), `projects` (`client_id` → `profiles`) → `project_members` (`invitation_status`, `joined_at`), `project_requirements`, `activity_logs`.
- **Unified Human Chat (Phase 4 Active, Realtime Enabled):** `conversations` (`human_to_human` / `shared_project`), `messages`, `message_attachments`, `conversation_read_states`.
- **Phase 5+ Governance & AI Tables (Ready):** `client_ai_twins`, `freelancer_ai_assistants`, `ai_conversations`, `ai_suggestions`, `project_approvals`, `external_integrations`, `notifications`, `client_memory`, `agent_messages`, `agent_permissions`, `project_decisions`, `project_reports`, `design_references`, `voice_transcripts`, `external_channel_accounts`, `external_message_events`, `voice_messages`.


## Phase 5 Tables (`010_phase5_communications.sql`)
- `public.notification_preferences` — per-user channel & event notification toggles (RLS-protected).
- `public.voice_extracted_facts` — AI-extracted facts stored separately from original recordings/transcriptions, defaulting to `confirmation_status = 'unconfirmed'` and requiring client confirmation.
- `uq_external_message_events_channel_event_id` — unique deduplication index on `(channel, external_event_id)`.


## Phase 6 Tables (`011_phase6_client_ai_twin.sql`)
- `public.client_ai_conversations`, `public.client_ai_messages` — private Client AI Twin sessions strictly scoped to `client_id = auth.uid() AND is_project_owner(project_id, auth.uid())`.
- `public.client_ai_fact_history` — immutable audit history of fact confirmations, changes, and rejections.

## Phase 7 Tables (`012_phase7_freelancer_ai_assistant.sql`)
- `public.freelancer_ai_conversations`, `public.freelancer_ai_messages` — private Freelancer AI Assistant sessions scoped to `freelancer_id = auth.uid()` and accepted project membership (`is_accepted_freelancer`).
- `public.freelancer_ai_memory` — persistent categorized memory (`personal_preference`, `project_context`, `ai_recommendation`, `approved_plan`, `project_summary`, `unresolved_question`, `outdated`).
- `public.freelancer_project_analyses` — saved 14-part structured project analyses per `(freelancer_id, project_id)`.
- `public.freelancer_technical_plans` — editable 7-phase technical implementation plans with `draft`/`approved`/`outdated` status.

## Phase 8 Tables (`013_phase8_dual_agent_engine.sql`)
- `public.dual_agent_conversations` — one coordination session per project (`is_authorized_project_participant` RLS), tracking status, `exchange_count`, and `model_call_count`.
- `public.dual_agent_messages` — structured agent messages with `sender_agent`, `receiver_agent`, `message_type`, `confidence`, `content_hash`, and `approval_status`.
- `public.dual_agent_conflicts` — detected conflicts with `client_ai_position`, `freelancer_ai_position`, `severity`, `suggested_resolution`, and `chk_dual_agent_conflicts_human_resolution`.
- `public.dual_agent_proposals` — AI proposals/clarifications requiring human review (`chk_dual_agent_proposals_human_review`).

## Phase 9 Tables (`014_phase9_autonomy_sync_engine.sql`)
- `public.project_autonomy_settings` — per-project autonomy level (`0`–`3`, default `1`) and reversible automation allowlist.
- `public.project_proposals` — central 9-category approval proposals with `version`, `previous_value`, `proposed_value`, `idempotency_key`, and `chk_project_proposals_human_review`.
- `public.project_decision_versions` — append-only versioned decision history (`SELECT` + `INSERT` RLS only).
- `public.project_sync_states` — agent synchronization status, `last_idempotency_key`, and 9-category `sync_snapshot`.
- `public.ai_action_audit_logs` — immutable AI action audit log (`SELECT` + `INSERT` RLS only).


## Phase 10 Tables (`015_phase10_solution_discovery.sql`)
- `public.discovery_sessions` — project-scoped solution discovery runs with `problem_statement`, `selected_categories`, `generated_queries`, `search_provider`, `is_live_web_verified`, and `provider_status`.
- `public.discovery_search_results` — categorized results (`9` categories), URL/domain, verification flag, relevance score, pros/cons, complexity, effort, dependencies, and `ai_analysis`.
- `public.discovery_recommendations` — synthesized stack and architecture recommendations with tradeoffs and confidence.
- `public.discovery_bookmarks` — per-user saved discovery references (`UNIQUE(project_id, result_id, user_id)`).
- `public.discovery_shared_references` — references shared to project chat, dual-agent context, or converted into Phase 9 `project_proposals`.


## Phase 11 Tables (`016_phase11_reports_notifications.sql`)
- `public.notifications` (extended from `001`) — added `category`, `entity_type`, `entity_id`, `action_url`, `idempotency_key`, `archived_at`, unique `(user_id, idempotency_key)` index, owner RLS, and `supabase_realtime` publication.
- `public.notification_preferences` (extended from `010`) — added `notify_approvals`, `notify_ai_updates`, `notify_reports`, `notify_milestones`.
- `public.project_reports` (extended from `001`) — added `report_type`, `title`, `storage_bucket`, and `is_authorized_project_participant` RLS.
- `public.notification_events` & `public.notification_delivery_logs` — idempotent event log and per-channel delivery status logs with `recipient_user_id = auth.uid()` RLS.
- `storage.buckets` — private `project-reports` bucket (`public = FALSE`).


## Chat Interface Phase 1 Schema Notes
- Reused existing tables with **0 new migrations**: `profiles`, `projects`, `project_members`, `conversations`, `messages`, `client_memory`, `client_ai_fact_history`, `client_ai_conversations`, `client_ai_messages`, `freelancer_technical_plans`.
