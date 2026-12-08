# TwinBridge AI

**Subtitle:** An Autonomous Dual-Agent Platform for Intelligent Client–Freelancer Collaboration  
**Tagline:** *Two AI Assistants. One Shared Vision. Better Project Outcomes.*  
**Team Name:** Trikal  
**Team Leader:** Palabindela Rakesh  

---

## Overview

TwinBridge AI is a two-sided human + AI collaboration platform connecting four main participants—**Client**, **Client AI Twin**, **Freelancer**, and **Freelancer AI Assistant**—over a shared project intelligence and Supabase RLS layer.

**Current Status:** Phase 11 – Reports, Notifications & Complete System Testing (Backend & Frontend Verified; Migrations 012–016 pending remote Supabase CLI application).

---

## Tech Stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS v4, React Router, Lucide React, `@supabase/supabase-js`
- **Backend:** Python, FastAPI, Pydantic, HTTPX, Uvicorn, PyJWT
- **Database & Auth:** Supabase PostgreSQL, Supabase Auth, Row Level Security (RLS)
- **AI:** Ollama + Qwen3:4B (`qwen3:4b`), Python-based agent orchestration
- **Integrations:** Resend, WhatsApp Business Cloud API, ReportLab PDF export, Tavily/Brave Search adapter (optional)

---

## Getting Started

### 1. Configure Environment Variables

Copy `.env.example` to `.env` in both `backend/` and `frontend/`, and set your Supabase Project URL and Publishable Key (never put a secret or service-role key in `frontend/.env`):

```env
# frontend/.env
VITE_API_BASE_URL=http://localhost:8000
VITE_APP_NAME=TwinBridge AI
VITE_SUPABASE_URL=https://<your-project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<your-publishable-key>
```

```env
# backend/.env
APP_NAME=TwinBridge AI Backend
APP_VERSION=0.1.0
ENVIRONMENT=development
API_HOST=0.0.0.0
API_PORT=8000
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
SUPABASE_URL=https://<your-project-ref>.supabase.co
SUPABASE_PUBLISHABLE_KEY=<your-publishable-key>
# Server-side only (never expose to frontend; required for username login resolution)
SUPABASE_SECRET_KEY=<your-supabase-secret-key>
```

### 2. Apply Supabase SQL Migrations

Open your Supabase Dashboard → **SQL Editor** and run the files under `supabase/` in exact order:
1. `supabase/migrations/001_twinbridge_schema.sql`
2. `supabase/migrations/002_twinbridge_triggers.sql`
3. `supabase/migrations/003_twinbridge_rls_policies.sql`
4. `supabase/migrations/004_twinbridge_auth_profiles.sql`
5. `supabase/migrations/005_twinbridge_domain_completion.sql`
6. `supabase/migrations/006_twinbridge_storage.sql`
7. `supabase/migrations/007_twinbridge_security_hardening.sql`
8. `supabase/migrations/008_phase3_portal_support.sql`
9. `supabase/migrations/009_phase4_unified_chat.sql`
10. `supabase/verify_setup.sql` *(confirm all checks report `PASS`)*

Configure **Authentication → URL Configuration** in the Supabase Dashboard:
- **Site URL:** `http://localhost:5173`
- **Redirect URLs:** `http://localhost:5173/login`, `http://localhost:5173/reset-password`, `http://127.0.0.1:5173/login`, `http://127.0.0.1:5173/reset-password`

### 3. Run Backend & Frontend Locally

```powershell
# Backend
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

# Frontend
cd frontend
npm run dev
```

### 4. Run Tests & Build Checks

```powershell
# Backend tests
cd backend
.\.venv\Scripts\python.exe -m pytest -v

# Frontend typecheck & production build
cd frontend
npm run build
```


## Phase 5: WhatsApp, Email & Voice Communication Integration
- **Unified Communication Hub:** `/client/communications` and `/freelancer/communications` integrating Internal Chat links, WhatsApp Business Cloud API, Resend Email, Voice Recording/Playback (`voice-messages`), and Notification Preferences.
- **Database Migration:** Additive migration `010_phase5_communications.sql` (`notification_preferences`, `voice_extracted_facts`, webhook deduplication index).
- **External Credentials:** Configure `WHATSAPP_*`, `RESEND_API_KEY`, `EMAIL_FROM_ADDRESS`, and `TRANSCRIPTION_API_URL` in `backend/.env` (see `backend/.env.example`). Integrations report `NOT CONFIGURED` until credentials are provided.


## Phase 6: Client AI Twin
- **Routes:** `/client/ai-twin` and `/client/ai-twin/:projectId`
- **Database Migration:** `011_phase6_client_ai_twin.sql` (`client_ai_conversations`, `client_ai_messages`, `client_ai_fact_history`).
- **AI Provider:** Ollama (`OLLAMA_BASE_URL=http://localhost:11434`, `OLLAMA_MODEL=qwen3:4b`). Reports `Ollama Unavailable` honestly when the local Ollama daemon is offline.

## Phase 7: Freelancer AI Assistant
- **Routes:** `/freelancer/ai-assistant` and `/freelancer/ai-assistant/:projectId`
- **Database Migration:** Additive migration `012_phase7_freelancer_ai_assistant.sql` (`freelancer_ai_conversations`, `freelancer_ai_messages`, `freelancer_ai_memory`, `freelancer_project_analyses`, `freelancer_technical_plans`).
- **AI Provider:** Reuses Ollama (`OLLAMA_BASE_URL=http://localhost:11434`, `OLLAMA_MODEL=qwen3:4b`, `OLLAMA_TIMEOUT=60`, `AI_TEMPERATURE=0.3`) via `FreelancerAiService` (`backend/app/services/freelancer_ai_service.py`) with strict project-scoped RAG, 14-point project analysis, 7-phase editable technical plans, grouped client question drafts, and status update drafting.

## Phase 8: Dual-Agent Communication Engine
- **Route:** `/shared/dual-agent/:projectId` (accessible from Client Project Detail and Freelancer Work pages).
- **Database Migration:** Additive migration `013_phase8_dual_agent_engine.sql` (`dual_agent_conversations`, `dual_agent_messages`, `dual_agent_conflicts`, `dual_agent_proposals`).
- **Orchestration:** Connects `Client AI Twin` and `Freelancer AI Assistant` (`qwen3:4b` via `OllamaProvider`) with bounded exchanges (max 4/run, 8 model calls/run), duplicate-hash loop prevention, conflict detection, and mandatory human approval gates.

## Phase 9: Autonomy, Approval & Synchronization Engine
- **Route:** `/app/approvals` (`ApprovalsCenterPage` — Approvals, Synchronization, Decision History, Autonomy & Audit).
- **Database Migration:** Additive migration `014_phase9_autonomy_sync_engine.sql` (`project_autonomy_settings`, `project_proposals`, `project_decision_versions`, `project_sync_states`, `ai_action_audit_logs`).
- **Governance:** Defaults all projects to Autonomy Level 1 (Draft), blocks permanently restricted autonomous actions (budgets, deadlines, scope, legal commitments, self-approval), records append-only versioned decisions, and synchronizes 9-category project state across agents.
