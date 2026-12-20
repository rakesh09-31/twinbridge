-- TwinBridge AI — Phase 2 Initial Database Schema
-- Creates all 13 core collaboration tables with UUID PKs, constraints, indexes, and timestamps.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Shared updated_at trigger helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

-- 1. profiles (linked 1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
    email TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('client', 'freelancer')),
    avatar_url TEXT,
    bio TEXT NOT NULL DEFAULT '',
    skills TEXT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles(email);

-- 2. projects
CREATE TABLE IF NOT EXISTS public.projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(trim(title)) >= 3),
    description TEXT NOT NULL CHECK (char_length(trim(description)) >= 10),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (
        status IN ('draft', 'clarifying', 'in_review', 'active', 'completed', 'archived')
    ),
    budget_min NUMERIC(12, 2) CHECK (budget_min IS NULL OR budget_min >= 0),
    budget_max NUMERIC(12, 2) CHECK (budget_max IS NULL OR budget_max >= 0),
    currency TEXT NOT NULL DEFAULT 'USD' CHECK (char_length(trim(currency)) = 3),
    target_deadline DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_projects_budget_range CHECK (
        budget_min IS NULL OR budget_max IS NULL OR budget_max >= budget_min
    )
);

CREATE INDEX IF NOT EXISTS idx_projects_client_id ON public.projects(client_id);
CREATE INDEX IF NOT EXISTS idx_projects_status ON public.projects(status);

-- 3. project_members
CREATE TABLE IF NOT EXISTS public.project_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    member_role TEXT NOT NULL CHECK (member_role IN ('client', 'freelancer', 'reviewer')),
    status TEXT NOT NULL DEFAULT 'invited' CHECK (
        status IN ('invited', 'accepted', 'declined', 'removed')
    ),
    invited_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_project_members_project_user UNIQUE (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_project_members_project_id ON public.project_members(project_id);
CREATE INDEX IF NOT EXISTS idx_project_members_user_id ON public.project_members(user_id);
CREATE INDEX IF NOT EXISTS idx_project_members_status ON public.project_members(status);

-- 4. conversations
CREATE TABLE IF NOT EXISTS public.conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    agent_type TEXT NOT NULL CHECK (
        agent_type IN ('client_twin', 'freelancer_assistant', 'dual_agent', 'human_collaboration')
    ),
    title TEXT,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_project_id ON public.conversations(project_id);
CREATE INDEX IF NOT EXISTS idx_conversations_agent_type ON public.conversations(agent_type);

-- 5. messages
CREATE TABLE IF NOT EXISTS public.messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    sender_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    sender_type TEXT NOT NULL CHECK (
        sender_type IN ('client_human', 'freelancer_human', 'client_ai_twin', 'freelancer_ai_assistant', 'system')
    ),
    content TEXT NOT NULL CHECK (char_length(trim(content)) >= 1),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_id ON public.messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_project_id ON public.messages(project_id);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON public.messages(created_at);

-- 6. client_memory (private to project-owning client)
CREATE TABLE IF NOT EXISTS public.client_memory (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    client_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    memory_type TEXT NOT NULL CHECK (
        memory_type IN (
            'original_statement',
            'confirmed_preference',
            'approved_requirement',
            'inferred_information',
            'pending_question'
        )
    ),
    content TEXT NOT NULL CHECK (char_length(trim(content)) >= 1),
    source_message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
    is_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_memory_project_id ON public.client_memory(project_id);
CREATE INDEX IF NOT EXISTS idx_client_memory_client_id ON public.client_memory(client_id);
CREATE INDEX IF NOT EXISTS idx_client_memory_type ON public.client_memory(memory_type);

-- 7. requirements
-- Enforces explicit separation between draft/pending_clarification/proposed/approved/rejected/implemented.
CREATE TABLE IF NOT EXISTS public.requirements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    title TEXT NOT NULL CHECK (char_length(trim(title)) >= 2),
    description TEXT NOT NULL CHECK (char_length(trim(description)) >= 1),
    category TEXT NOT NULL DEFAULT 'functional' CHECK (
        category IN ('functional', 'non_functional', 'constraint', 'deliverable', 'preference')
    ),
    priority TEXT NOT NULL DEFAULT 'medium' CHECK (
        priority IN ('low', 'medium', 'high', 'critical')
    ),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (
        status IN ('draft', 'pending_clarification', 'proposed', 'approved', 'rejected', 'implemented')
    ),
    approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_requirements_human_approval CHECK (
        status <> 'approved' OR approved_by IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_requirements_project_id ON public.requirements(project_id);
CREATE INDEX IF NOT EXISTS idx_requirements_status ON public.requirements(status);

-- 8. ai_suggestions
-- Distinct from approved requirements; AI suggestions must never auto-approve into requirements.
CREATE TABLE IF NOT EXISTS public.ai_suggestions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    agent_type TEXT NOT NULL CHECK (agent_type IN ('client_ai_twin', 'freelancer_ai_assistant')),
    target_requirement_id UUID REFERENCES public.requirements(id) ON DELETE SET NULL,
    title TEXT NOT NULL CHECK (char_length(trim(title)) >= 2),
    problem_addressed TEXT,
    recommended_solution TEXT NOT NULL CHECK (char_length(trim(recommended_solution)) >= 1),
    alternatives JSONB NOT NULL DEFAULT '[]'::jsonb,
    advantages TEXT[] NOT NULL DEFAULT '{}',
    limitations TEXT[] NOT NULL DEFAULT '{}',
    estimated_complexity TEXT CHECK (
        estimated_complexity IS NULL OR estimated_complexity IN ('low', 'medium', 'high', 'very_high')
    ),
    supporting_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (
        status IN ('pending', 'accepted', 'rejected', 'modified')
    ),
    reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_suggestions_project_id ON public.ai_suggestions(project_id);
CREATE INDEX IF NOT EXISTS idx_ai_suggestions_status ON public.ai_suggestions(status);

-- 9. approvals
CREATE TABLE IF NOT EXISTS public.approvals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    requested_by_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    requested_by_agent TEXT CHECK (
        requested_by_agent IS NULL OR requested_by_agent IN ('client_ai_twin', 'freelancer_ai_assistant', 'human')
    ),
    approval_type TEXT NOT NULL CHECK (
        approval_type IN (
            'new_feature',
            'scope_change',
            'budget_change',
            'deadline_change',
            'legal_commitment',
            'requirement_approval',
            'final_project_approval'
        )
    ),
    entity_type TEXT NOT NULL,
    entity_id UUID,
    summary TEXT NOT NULL CHECK (char_length(trim(summary)) >= 1),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (
        status IN ('pending', 'approved', 'rejected', 'modification_requested')
    ),
    decided_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    decision_note TEXT,
    decided_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_approvals_human_decision CHECK (
        status = 'pending' OR decided_by IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_approvals_project_id ON public.approvals(project_id);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON public.approvals(status);

-- 10. agent_permissions
CREATE TABLE IF NOT EXISTS public.agent_permissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    client_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    can_explain_confirmed_requirements BOOLEAN NOT NULL DEFAULT TRUE,
    can_answer_routine_questions BOOLEAN NOT NULL DEFAULT TRUE,
    can_share_approved_info BOOLEAN NOT NULL DEFAULT TRUE,
    can_provide_technical_suggestions BOOLEAN NOT NULL DEFAULT TRUE,
    can_send_routine_updates BOOLEAN NOT NULL DEFAULT FALSE,
    require_human_approval_scope BOOLEAN NOT NULL DEFAULT TRUE CHECK (require_human_approval_scope = TRUE),
    require_human_approval_budget BOOLEAN NOT NULL DEFAULT TRUE CHECK (require_human_approval_budget = TRUE),
    require_human_approval_deadline BOOLEAN NOT NULL DEFAULT TRUE CHECK (require_human_approval_deadline = TRUE),
    require_human_approval_legal BOOLEAN NOT NULL DEFAULT TRUE CHECK (require_human_approval_legal = TRUE),
    require_human_approval_final_report BOOLEAN NOT NULL DEFAULT TRUE CHECK (require_human_approval_final_report = TRUE),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_agent_permissions_project UNIQUE (project_id)
);

CREATE INDEX IF NOT EXISTS idx_agent_permissions_client_id ON public.agent_permissions(client_id);

-- 11. project_decisions
CREATE TABLE IF NOT EXISTS public.project_decisions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    approval_id UUID REFERENCES public.approvals(id) ON DELETE SET NULL,
    decision_type TEXT NOT NULL,
    title TEXT NOT NULL CHECK (char_length(trim(title)) >= 2),
    rationale TEXT NOT NULL,
    decided_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_decisions_project_id ON public.project_decisions(project_id);

-- 12. notifications
CREATE TABLE IF NOT EXISTS public.notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app', 'email', 'whatsapp')),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    delivery_status TEXT NOT NULL DEFAULT 'unread' CHECK (
        delivery_status IN ('unread', 'read', 'sent', 'simulated', 'failed')
    ),
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON public.notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_project_id ON public.notifications(project_id);
CREATE INDEX IF NOT EXISTS idx_notifications_is_read ON public.notifications(is_read);

-- 13. project_reports
CREATE TABLE IF NOT EXISTS public.project_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    generated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (
        status IN ('draft', 'pending_approval', 'finalized')
    ),
    report_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    pdf_path TEXT,
    approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_project_reports_project_version UNIQUE (project_id, version),
    CONSTRAINT chk_project_reports_final_approval CHECK (
        status <> 'finalized' OR approved_by IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_project_reports_project_id ON public.project_reports(project_id);

-- Attach updated_at triggers to all 13 tables
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'profiles',
        'projects',
        'project_members',
        'conversations',
        'messages',
        'client_memory',
        'requirements',
        'ai_suggestions',
        'approvals',
        'agent_permissions',
        'project_decisions',
        'notifications',
        'project_reports'
    ]
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
            tbl,
            tbl
        );
    END LOOP;
END $$;
