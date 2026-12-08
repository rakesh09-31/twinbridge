-- TwinBridge AI — Fresh Database Setup (Step 1 of 3): Complete 18-Table Schema
-- Execute in Supabase Dashboard -> SQL Editor on a fresh/empty database.
-- Non-destructive: uses CREATE TABLE IF NOT EXISTS and IF NOT EXISTS index/constraint guards.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

-- 1. profiles (linked 1:1 with auth.users; not restricted to a single global role)
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
    email TEXT NOT NULL UNIQUE,
    avatar_url TEXT,
    bio TEXT NOT NULL DEFAULT '',
    skills TEXT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
    origin_channel TEXT NOT NULL DEFAULT 'web' CHECK (
        origin_channel IN ('web', 'whatsapp', 'email')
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

-- 4. conversations (unified 7-channel communication + visibility scopes)
CREATE TABLE IF NOT EXISTS public.conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    title TEXT,
    channel_type TEXT NOT NULL CHECK (
        channel_type IN (
            'human_to_human',
            'client_to_client_ai',
            'client_to_freelancer_ai',
            'freelancer_to_client_ai',
            'freelancer_to_freelancer_ai',
            'ai_to_ai',
            'external_enquiry'
        )
    ),
    visibility_scope TEXT NOT NULL DEFAULT 'shared_project' CHECK (
        visibility_scope IN ('shared_project', 'client_private', 'freelancer_private')
    ),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_project_id ON public.conversations(project_id);
CREATE INDEX IF NOT EXISTS idx_conversations_channel_type ON public.conversations(channel_type);
CREATE INDEX IF NOT EXISTS idx_conversations_visibility_scope ON public.conversations(visibility_scope);

-- 5. messages (preserves original authorship, AI flag, source channel, and timestamps)
CREATE TABLE IF NOT EXISTS public.messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    sender_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    sender_actor_type TEXT NOT NULL CHECK (
        sender_actor_type IN (
            'client',
            'client_ai_twin',
            'freelancer',
            'freelancer_ai_assistant',
            'external_contact',
            'system'
        )
    ),
    is_ai_generated BOOLEAN NOT NULL DEFAULT FALSE,
    source_channel TEXT NOT NULL DEFAULT 'in_app' CHECK (
        source_channel IN ('in_app', 'voice', 'email', 'whatsapp')
    ),
    reply_to_message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
    content TEXT NOT NULL CHECK (char_length(trim(content)) >= 1),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_messages_ai_flag_consistency CHECK (
        is_ai_generated = (sender_actor_type IN ('client_ai_twin', 'freelancer_ai_assistant'))
    )
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_id ON public.messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_project_id ON public.messages(project_id);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON public.messages(created_at);
CREATE INDEX IF NOT EXISTS idx_messages_sender_actor_type ON public.messages(sender_actor_type);

-- 6. agent_messages (structured AI-to-AI coordination protocol)
CREATE TABLE IF NOT EXISTS public.agent_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
    linked_message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
    sender_agent TEXT NOT NULL CHECK (sender_agent IN ('client_ai_twin', 'freelancer_ai_assistant')),
    recipient_agent TEXT NOT NULL CHECK (recipient_agent IN ('client_ai_twin', 'freelancer_ai_assistant')),
    intent_type TEXT NOT NULL CHECK (
        intent_type IN (
            'context_share',
            'clarification_request',
            'clarification_response',
            'tech_recommendation',
            'conflict_flag',
            'sync_update'
        )
    ),
    correlation_id UUID NOT NULL DEFAULT gen_random_uuid(),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    confidence_level TEXT NOT NULL DEFAULT 'confirmed' CHECK (
        confidence_level IN ('confirmed', 'inferred', 'pending_unknown')
    ),
    status TEXT NOT NULL DEFAULT 'sent' CHECK (
        status IN ('sent', 'processed', 'conflict_detected', 'escalated_to_human', 'failed')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_messages_project_id ON public.agent_messages(project_id);
CREATE INDEX IF NOT EXISTS idx_agent_messages_conversation_id ON public.agent_messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_agent_messages_correlation_id ON public.agent_messages(correlation_id);

-- 7. voice_transcripts
CREATE TABLE IF NOT EXISTS public.voice_transcripts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    client_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
    message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
    audio_storage_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    duration_seconds NUMERIC(8, 2) CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
    transcript_text TEXT,
    extracted_facts JSONB NOT NULL DEFAULT '[]'::jsonb,
    confirmation_status TEXT NOT NULL DEFAULT 'pending_transcription' CHECK (
        confirmation_status IN (
            'pending_transcription',
            'transcribed',
            'awaiting_client_confirmation',
            'confirmed',
            'rejected'
        )
    ),
    confirmed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_voice_transcripts_project_id ON public.voice_transcripts(project_id);
CREATE INDEX IF NOT EXISTS idx_voice_transcripts_client_id ON public.voice_transcripts(client_id);

-- 8. external_channel_accounts (never stores raw API secrets or tokens)
CREATE TABLE IF NOT EXISTS public.external_channel_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email')),
    display_name TEXT NOT NULL CHECK (char_length(trim(display_name)) >= 2),
    external_address_or_number TEXT NOT NULL CHECK (char_length(trim(external_address_or_number)) >= 3),
    provider TEXT NOT NULL CHECK (provider IN ('whatsapp_cloud', 'resend')),
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    config_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_external_channel_account UNIQUE (channel, external_address_or_number),
    CONSTRAINT chk_external_config_no_secrets CHECK (
        NOT (config_metadata ?| ARRAY['api_key', 'secret', 'access_token', 'service_role_key', 'webhook_secret'])
    )
);

CREATE INDEX IF NOT EXISTS idx_external_channel_accounts_owner ON public.external_channel_accounts(owner_user_id);

-- 9. external_message_events
CREATE TABLE IF NOT EXISTS public.external_message_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_account_id UUID REFERENCES public.external_channel_accounts(id) ON DELETE SET NULL,
    project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
    client_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
    message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
    channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email')),
    direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
    external_event_id TEXT,
    sender_identifier TEXT NOT NULL,
    recipient_identifier TEXT NOT NULL,
    subject TEXT,
    body_text TEXT NOT NULL,
    raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    delivery_status TEXT NOT NULL DEFAULT 'received' CHECK (
        delivery_status IN ('received', 'linked', 'sent', 'simulated', 'failed')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_external_message_events_idempotency
    ON public.external_message_events(channel, external_event_id)
    WHERE external_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_external_message_events_project_id ON public.external_message_events(project_id);
CREATE INDEX IF NOT EXISTS idx_external_message_events_account_id ON public.external_message_events(channel_account_id);

-- 10. design_references
CREATE TABLE IF NOT EXISTS public.design_references (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
    suggested_by_agent TEXT NOT NULL DEFAULT 'client_ai_twin' CHECK (
        suggested_by_agent IN ('client_ai_twin', 'freelancer_ai_assistant')
    ),
    title TEXT NOT NULL CHECK (char_length(trim(title)) >= 2),
    category TEXT NOT NULL DEFAULT 'layout',
    reference_url TEXT,
    preview_image_url TEXT,
    style_tags TEXT[] NOT NULL DEFAULT '{}',
    explanation TEXT NOT NULL,
    design_attributes JSONB NOT NULL DEFAULT '{}'::jsonb,
    selection_status TEXT NOT NULL DEFAULT 'suggested' CHECK (
        selection_status IN ('suggested', 'shortlisted', 'selected', 'rejected')
    ),
    client_notes TEXT,
    selected_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    selected_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_design_references_project_id ON public.design_references(project_id);
CREATE INDEX IF NOT EXISTS idx_design_references_status ON public.design_references(selection_status);

-- 11. client_memory (structured facts only, linked to source messages/transcripts)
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
            'pending_question',
            'design_preference'
        )
    ),
    source_type TEXT NOT NULL DEFAULT 'text_message' CHECK (
        source_type IN ('text_message', 'voice_transcript', 'design_reference', 'external_enquiry', 'approval')
    ),
    source_message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
    source_voice_transcript_id UUID REFERENCES public.voice_transcripts(id) ON DELETE SET NULL,
    content TEXT NOT NULL CHECK (char_length(trim(content)) >= 1),
    is_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
    is_shareable_with_freelancer BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_memory_project_id ON public.client_memory(project_id);
CREATE INDEX IF NOT EXISTS idx_client_memory_client_id ON public.client_memory(client_id);
CREATE INDEX IF NOT EXISTS idx_client_memory_type ON public.client_memory(memory_type);

-- 12. requirements (deferred FK to ai_suggestions added right after ai_suggestions is created)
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
    source_suggestion_id UUID,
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

-- 13. ai_suggestions (kept separate from approved requirements)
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

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_requirements_source_suggestion'
    ) THEN
        ALTER TABLE public.requirements
            ADD CONSTRAINT fk_requirements_source_suggestion
            FOREIGN KEY (source_suggestion_id)
            REFERENCES public.ai_suggestions(id)
            ON DELETE SET NULL
            DEFERRABLE INITIALLY DEFERRED;
    END IF;
END $$;

-- 14. approvals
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
            'design_approval',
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

-- 15. agent_permissions (mandatory non-bypassable human approval gates)
CREATE TABLE IF NOT EXISTS public.agent_permissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    client_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    can_explain_confirmed_requirements BOOLEAN NOT NULL DEFAULT TRUE,
    can_answer_routine_questions BOOLEAN NOT NULL DEFAULT TRUE,
    can_share_approved_info BOOLEAN NOT NULL DEFAULT TRUE,
    can_provide_technical_suggestions BOOLEAN NOT NULL DEFAULT TRUE,
    can_present_design_references BOOLEAN NOT NULL DEFAULT TRUE,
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

-- 16. project_decisions (append-only decision audit log)
CREATE TABLE IF NOT EXISTS public.project_decisions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    approval_id UUID REFERENCES public.approvals(id) ON DELETE SET NULL,
    decision_type TEXT NOT NULL,
    title TEXT NOT NULL CHECK (char_length(trim(title)) >= 2),
    rationale TEXT NOT NULL,
    decided_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_decisions_project_id ON public.project_decisions(project_id);

-- 17. notifications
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
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON public.notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_project_id ON public.notifications(project_id);
CREATE INDEX IF NOT EXISTS idx_notifications_is_read ON public.notifications(is_read);

-- 18. project_reports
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

-- Attach updated_at triggers to all mutable tables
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
        'agent_messages',
        'voice_transcripts',
        'external_channel_accounts',
        'external_message_events',
        'design_references',
        'client_memory',
        'requirements',
        'ai_suggestions',
        'approvals',
        'agent_permissions',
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
