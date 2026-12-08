# TwinBridge AI — Architecture

## Two-Sided Human + AI Communication Platform (Phase 4: Unified Chat & Communication)

TwinBridge AI connects **four participants**—Client, Client AI Twin, Freelancer, and Freelancer AI Assistant—over a shared project intelligence and Supabase RLS layer:

```text
[React + TypeScript + Vite Frontend]  (http://localhost:5173)
       |                              \
       | Supabase JS SDK (Auth/Session)\  Authorization: Bearer <JWT>
       v                                v
[Supabase Auth, Storage & Postgres RLS] <--- [FastAPI + Pydantic + HTTPX Backend] (http://localhost:8000)
```

### Phase 3 Portal & Storage Architecture
- **Role-Protected React Portals:** `ProtectedRoute` enforces strict `client` vs `freelancer` routing across `/client/*` (`dashboard`, `profile`, `projects/new`, `projects`, `projects/:id`, `settings`) and `/freelancer/*` (`dashboard`, `profile`, `portfolio`, `explore`, `work`, `settings`).
- **RLS-Preserving Backend Proxy:** FastAPI validates every user JWT via `/auth/v1/user` and `public.profiles`, enforces Pydantic + `require_role(...)` guards, and forwards the caller's `Authorization: Bearer <token>` to Supabase PostgREST and Storage so database RLS applies to all reads, writes, uploads, and signed URLs.
- **Controlled Service-Role Lookup:** `SUPABASE_SECRET_KEY` is restricted strictly to the server-side FastAPI backend for username login resolution (`POST /api/auth/login`), registration availability checks (`GET /api/auth/username-availability`), and owner-verified `@username` freelancer invitations (`POST /api/projects/{project_id}/invitations`).
- **Private Storage Buckets:** `profile-avatars`, `project-attachments`, and `portfolio-media` remain `public = false` and are accessed exclusively via short-lived signed URLs scoped by `storage.objects` RLS policies.

### Authentication & Profile Architecture
- Users register manually with a unique lowercase `username`, verified role (`client` or `freelancer`), mobile number, and password (stored strictly in Supabase Auth, never in `public.profiles`).
- `handle_new_user()` creates `public.profiles` automatically, `sync_auth_user_verification()` tracks verification flags, and `guard_profile_update()` keeps `id`, `username`, `role`, `email_verified`, and `phone_verified` immutable for standard users.

### Phase 4 Unified Human Chat & Realtime Architecture
- **Project-Scoped Conversations:** `POST /api/conversations` creates or retrieves one canonical `human_to_human` (`shared_project`) thread per project (`uq_conversations_project_human_active`), strictly requiring ownership (`client_id`) or accepted `project_members` participation.
- **Anti-Spoofing & Immutable Authorship:** FastAPI derives `sender_id` and `sender_type` solely from verified Supabase JWTs (`is_ai_generated = false`), and `messages_insert_scoped` RLS additionally verifies `profiles.role = messages.sender_type` at the database boundary.
- **Supabase Realtime (RLS-Scoped WebSockets):** `conversations`, `messages`, `message_attachments`, and `conversation_read_states` are published in `supabase_realtime`, so Postgres RLS `SELECT` policies (`can_access_conversation`) gate every Realtime `postgres_changes` event per authenticated client JWT.
- **Honest Delivery & Read Receipts:** `conversation_read_states` tracks `last_delivered_at` separately from explicit `last_read_at` / `last_read_message_id` updates (`PATCH /api/conversations/{id}/read`).

### Core AI & Governance Services (Scheduled for Phase 5+)
- `conversations`, `messages`, `agent_messages`, `client_ai_twins`, `freelancer_ai_assistants`, `ai_conversations`, `ai_suggestions`, `project_approvals`, `client_memory`, `voice_transcripts`, `external_channel_accounts`, `external_message_events`, `design_references`, `agent_permissions`, `project_decisions`, `project_reports`.


## Phase 5 Architecture: Multi-Channel Communications
- **Provider Abstraction (`backend/app/services/communications.py`):** Decouples Meta WhatsApp Business Cloud API, Resend Email, and optional audio transcription from core Phase 4 chat.
- **Private Voice Pipeline:** Browser `MediaRecorder` -> authenticated `POST /api/voice/upload` -> private `voice-messages` bucket -> short-lived signed URL playback (`GET /api/voice/{voice_id}`) -> optional transcription & `unconfirmed` fact staging.


## Phase 6 Architecture: Client AI Twin
- **Orchestration:** FastAPI `OllamaProvider` (`http://localhost:11434`, `qwen3:4b`) with sanitized project context; frontend never calls Ollama directly.
- **Isolation:** Private Client AI Twin conversations (`client_ai_conversations`/`client_ai_messages`) and `client_memory` are strictly client-owner only; freelancers can only query confirmed facts via `/freelancer-answer`.

## Phase 7 Architecture: Freelancer AI Assistant
- **Dedicated Service (`backend/app/services/freelancer_ai_service.py`):** Uses shared `OllamaProvider` (`qwen3:4b`) and Pydantic output validation without sharing memory or permissions with `ClientAiTwinService`.
- **Project-Scoped RAG & Data Classification:** Accessible data is limited to the freelancer's own profile/skills/portfolio, accepted projects, approved requirements, approved decisions, confirmed+shareable `client_memory`, authorized project messages, and the freelancer's own `freelancer_ai_memory`. Private Client AI Twin conversations, unconfirmed client facts, and unapproved design suggestions are never retrieved.
- **Human-in-the-Loop Safety:** AI outputs cannot accept/reject invitations, approve requirements/budgets, alter official deadlines/scope, or auto-send client messages.

## Phase 8 Architecture: Dual-Agent Communication Engine
- **Bounded Coordination (`backend/app/services/dual_agent_service.py`):** Coordinates `client_ai_twin` and `freelancer_ai_assistant` using shared `OllamaProvider` (`qwen3:4b`) with `MAX_EXCHANGES_PER_RUN = 4`, `MAX_MODEL_CALLS_PER_RUN = 8`, `LOW_CONFIDENCE_THRESHOLD = 0.45`, and SHA-256 duplicate detection.
- **Privacy Boundaries:** Client AI Twin shares only approved requirements, approved decisions, and confirmed+shareable memories; Freelancer AI Assistant shares only skills and project technical plans. Private AI conversations never enter shared context.
- **Human Control:** Proposals and conflicts require explicit authenticated human review (`reviewed_by` / `decided_by` enforced at both FastAPI and PostgreSQL `CHECK` constraints).

## Phase 9 Architecture: Autonomy, Approval & Synchronization
- **Controlled Autonomy Levels (0–3):** Level 0 (Advisory), Level 1 (Draft, default), Level 2 (Approved Reversible Automation), Level 3 (Restricted). Permanently restricted actions (`approve_budget`, `change_deadline`, `change_scope`, `accept_contract`, `legal_commitment`, `send_external_message`, `publish_deliverable`, `mark_work_completed`, `approve_own_proposal`) are blocked at all levels.
- **Synchronization Engine:** Produces an idempotent 9-category snapshot (`confirmed_requirements`, `approved_decisions`, `pending_proposals`, `rejected_proposals`, `technical_recommendations`, `project_milestones`, `approved_scope_changes`, `unresolved_questions`, `outdated_information`) across Client AI Twin, Freelancer AI, and Dual-Agent Engine.
- **Version Control & Audit:** Append-only `project_decision_versions` and `ai_action_audit_logs` preserve full change history and AI vs. human authorship.


## Phase 10 Architecture: Intelligent Solution Discovery Engine
- **Web Search Adapter (`backend/app/services/web_search_service.py`):** Provider-independent adapter supporting `tavily` and `brave` via backend-only env vars (`SEARCH_PROVIDER`, `TAVILY_API_KEY`, `BRAVE_SEARCH_API_KEY`, `SEARCH_TIMEOUT`, `SEARCH_MAX_RESULTS`). When unconfigured, returns `provider_status="unconfigured"` and `is_live_web_verified=False` without fabricating live results.
- **Qwen3:4B Discovery Pipeline (`backend/app/services/solution_discovery_service.py`):** Uses `OllamaProvider` (`qwen3:4b`) with `sanitize_untrusted_text` and Pydantic structured JSON schemas to plan category-specific queries, analyze and score references across 9 categories, compare complexity/dependencies, and run single-reference deep evaluations.
- **Governance Integration:** Saving or sharing a reference never auto-approves requirements; converting a discovery result into a proposal routes through Phase 9 `project_proposals` (`approval_status="pending"`) and `ai_action_audit_logs`.


## Phase 11 Architecture: Reports, Progress & Unified Notifications
- **Project Reports & ReportLab PDF Export (`backend/app/services/report_service.py`, `backend/app/services/pdf_service.py`):** Computes real-data progress metrics without fabricating tasks or percentages, excludes private Client AI / Freelancer AI conversations and internal reasoning, and streams multi-page branded ReportLab PDFs behind project-participant authorization.
- **Centralized Notification Engine (`backend/app/services/notification_engine.py`):** Processes typed events with per-user idempotency keys, `notification_preferences` channel/category checks, bounded retries for Resend/WhatsApp, delivery logging (`notification_delivery_logs`), and guaranteed in-app notification preservation.
- **Realtime Notifications:** Frontend `NotificationsPage` subscribes to `public.notifications` filtered by `user_id=eq.<auth_user_id>` with deduplication and unmount cleanup.


## Chat Interface Phase 1: WhatsApp-Inspired Client Home & 3-Tab Workspace
- **Client Home (`/client/dashboard`):** Redesigned as a WhatsApp-style split communication dashboard (`ConnectedFreelancersSidebar` + `FreelancerWorkspacePanel`), listing only accepted project freelancers sorted by recent conversation activity, with search by name/skill, unread badges, and responsive mobile navigation.
- **Three Independent Chat Tabs:**
  1. **Human Chat (`DirectHumanChatTab`):** Reuses `/api/conversations*` + Supabase Realtime `postgres_changes`, read receipts, and attachment/voice links; never routed through AI.
  2. **Freelancer AI (`FreelancerAiTab`):** Connects client to the selected freelancer's AI Assistant (`POST /api/client/freelancer-ai/chat`) using strictly authorized project context (excluding private Client AI Twin transcripts and unconfirmed facts) with explicit AI identity labeling.
  3. **My AI Twin (`ClientAiTwinTab`):** Connects client to their single personal Client AI Twin (`POST /api/client/ai-twin/chat`) with an inline Personal Knowledge & Sharing manager (`GET /api/client/ai-twin/facts/all`, `PATCH/DELETE /api/client/ai-twin/facts/{fact_id}`).
