-- TwinBridge AI — Migration 005: Complete Domain Tables, Columns, Triggers & Non-Recursive RLS
-- Non-destructive migration: preserves existing tables/data and completes all 18 requested domain entities.
-- Execute in Supabase Dashboard -> SQL Editor AFTER 001, 002, 003, and 004.

-- ============================================================================
-- 1. PROFILES: Add location & profile_completion with auto-calculation trigger
-- ============================================================================
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS profile_completion INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_completion_range') THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT chk_profiles_completion_range
            CHECK (profile_completion BETWEEN 0 AND 100);
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.compute_profile_completion_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    total_checks INTEGER := 5;
    passed_checks INTEGER := 0;
BEGIN
    IF char_length(trim(COALESCE(NEW.full_name, ''))) >= 2 THEN passed_checks := passed_checks + 1; END IF;
    IF char_length(trim(COALESCE(NEW.username, ''))) >= 3 THEN passed_checks := passed_checks + 1; END IF;
    IF COALESCE(NEW.email_verified, FALSE) THEN passed_checks := passed_checks + 1; END IF;
    IF char_length(trim(COALESCE(NEW.mobile_number, ''))) >= 8 THEN passed_checks := passed_checks + 1; END IF;
    IF char_length(trim(COALESCE(NEW.bio, ''))) >= 1 THEN passed_checks := passed_checks + 1; END IF;

    IF NEW.role = 'freelancer' THEN
        total_checks := 6;
        IF char_length(trim(COALESCE(NEW.primary_skill, ''))) >= 2 THEN passed_checks := passed_checks + 1; END IF;
    END IF;

    NEW.profile_completion := round((passed_checks::numeric / total_checks::numeric) * 100)::integer;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_compute_completion ON public.profiles;
CREATE TRIGGER trg_profiles_compute_completion
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.compute_profile_completion_trigger();

-- ============================================================================
-- 2. FREELANCER_SKILLS & CLIENT_PROFILES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.freelancer_skills (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    freelancer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    skill_name TEXT NOT NULL CHECK (char_length(trim(skill_name)) >= 1),
    skill_level TEXT NOT NULL DEFAULT 'intermediate' CHECK (
        skill_level IN ('beginner', 'intermediate', 'advanced', 'expert')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_freelancer_skills_user_skill UNIQUE (freelancer_id, skill_name)
);

CREATE INDEX IF NOT EXISTS idx_freelancer_skills_freelancer_id ON public.freelancer_skills(freelancer_id);

CREATE TABLE IF NOT EXISTS public.client_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
    company_name TEXT NOT NULL DEFAULT '',
    company_description TEXT NOT NULL DEFAULT '',
    website TEXT,
    industry TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_profiles_client_id ON public.client_profiles(client_id);

-- ============================================================================
-- 3. PROJECTS & PROJECT_MEMBERS ALIGNMENT
-- ============================================================================
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'title'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'project_title'
    ) THEN
        ALTER TABLE public.projects RENAME COLUMN title TO project_title;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'target_deadline'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'deadline'
    ) THEN
        ALTER TABLE public.projects RENAME COLUMN target_deadline TO deadline;
    END IF;
END $$;

ALTER TABLE public.projects
    ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'general',
    ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'private';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_projects_visibility') THEN
        ALTER TABLE public.projects
            ADD CONSTRAINT chk_projects_visibility
            CHECK (visibility IN ('private', 'invited', 'public'));
    END IF;
END $$;

-- Align project_members: status -> invitation_status + joined_at
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'project_members' AND column_name = 'status'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'project_members' AND column_name = 'invitation_status'
    ) THEN
        ALTER TABLE public.project_members RENAME COLUMN status TO invitation_status;
    END IF;
END $$;

ALTER TABLE public.project_members
    ADD COLUMN IF NOT EXISTS joined_at TIMESTAMPTZ;

DROP INDEX IF EXISTS public.idx_project_members_status;
CREATE INDEX IF NOT EXISTS idx_project_members_invitation_status ON public.project_members(invitation_status);

-- Update helper functions to reference invitation_status cleanly
CREATE OR REPLACE FUNCTION public.is_project_member(p_project_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.project_members pm
        WHERE pm.project_id = p_project_id
          AND pm.user_id = p_user_id
          AND pm.invitation_status = 'accepted'
    );
$$;

CREATE OR REPLACE FUNCTION public.is_accepted_freelancer(p_project_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.project_members pm
        WHERE pm.project_id = p_project_id
          AND pm.user_id = p_user_id
          AND pm.member_role = 'freelancer'
          AND pm.invitation_status = 'accepted'
    );
$$;

CREATE OR REPLACE FUNCTION public.guard_project_member_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    is_owner BOOLEAN;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM public.projects p
        WHERE p.id = OLD.project_id AND p.client_id = auth.uid()
    ) INTO is_owner;

    IF NOT is_owner AND current_user NOT IN ('postgres', 'supabase_admin') THEN
        IF NEW.project_id IS DISTINCT FROM OLD.project_id
           OR NEW.user_id IS DISTINCT FROM OLD.user_id
           OR NEW.member_role IS DISTINCT FROM OLD.member_role
           OR NEW.invited_by IS DISTINCT FROM OLD.invited_by THEN
            RAISE EXCEPTION 'Only project owners can modify membership metadata.';
        END IF;

        IF NEW.invitation_status NOT IN ('accepted', 'declined') THEN
            RAISE EXCEPTION 'Invited members can only set invitation_status to accepted or declined.';
        END IF;
    END IF;

    IF NEW.invitation_status = 'accepted' AND OLD.invitation_status IS DISTINCT FROM 'accepted' AND NEW.joined_at IS NULL THEN
        NEW.joined_at := NOW();
    END IF;

    RETURN NEW;
END;
$$;

-- ============================================================================
-- 4. PROJECT_REQUIREMENTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.project_requirements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    requirement_title TEXT NOT NULL CHECK (char_length(trim(requirement_title)) >= 2),
    requirement_description TEXT NOT NULL CHECK (char_length(trim(requirement_description)) >= 1),
    priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
    confirmation_status TEXT NOT NULL DEFAULT 'draft' CHECK (
        confirmation_status IN ('draft', 'pending_clarification', 'proposed', 'approved', 'rejected', 'implemented')
    ),
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_project_requirements_human_approval CHECK (
        confirmation_status <> 'approved' OR approved_by IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_project_requirements_project_id ON public.project_requirements(project_id);
CREATE INDEX IF NOT EXISTS idx_project_requirements_status ON public.project_requirements(confirmation_status);

-- ============================================================================
-- 5. CONVERSATIONS, MESSAGES, MESSAGE_ATTACHMENTS & VOICE_MESSAGES
-- ============================================================================
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'conversations' AND column_name = 'channel_type'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'conversations' AND column_name = 'conversation_type'
    ) THEN
        ALTER TABLE public.conversations RENAME COLUMN channel_type TO conversation_type;
    END IF;
END $$;

DROP INDEX IF EXISTS public.idx_conversations_channel_type;
CREATE INDEX IF NOT EXISTS idx_conversations_type ON public.conversations(conversation_type);

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'messages' AND column_name = 'sender_actor_type'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'messages' AND column_name = 'sender_type'
    ) THEN
        ALTER TABLE public.messages RENAME COLUMN sender_actor_type TO sender_type;
    END IF;
END $$;

ALTER TABLE public.messages
    ADD COLUMN IF NOT EXISTS message_type TEXT NOT NULL DEFAULT 'text',
    ADD COLUMN IF NOT EXISTS attachment_url TEXT,
    ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_messages_message_type') THEN
        ALTER TABLE public.messages
            ADD CONSTRAINT chk_messages_message_type
            CHECK (message_type IN ('text', 'file', 'voice', 'ai_response', 'system'));
    END IF;
END $$;

-- Update messages INSERT policy to reference renamed sender_type column cleanly
DROP POLICY IF EXISTS messages_insert_scoped ON public.messages;
CREATE POLICY messages_insert_scoped ON public.messages
    FOR INSERT TO authenticated
    WITH CHECK (
        public.can_access_conversation(conversation_id, auth.uid())
        AND (
            (is_ai_generated = FALSE AND sender_id = auth.uid() AND sender_type IN ('client', 'freelancer'))
            OR (is_ai_generated = TRUE AND sender_id IS NULL)
        )
    );

CREATE TABLE IF NOT EXISTS public.message_attachments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL CHECK (char_length(trim(file_name)) >= 1),
    file_url TEXT NOT NULL,
    file_type TEXT NOT NULL,
    file_size BIGINT NOT NULL CHECK (file_size >= 0),
    uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_message_attachments_message_id ON public.message_attachments(message_id);

CREATE TABLE IF NOT EXISTS public.voice_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
    sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    audio_url TEXT NOT NULL,
    transcription TEXT,
    transcription_status TEXT NOT NULL DEFAULT 'pending' CHECK (
        transcription_status IN ('pending', 'processing', 'completed', 'confirmed', 'failed')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_voice_messages_project_id ON public.voice_messages(project_id);
CREATE INDEX IF NOT EXISTS idx_voice_messages_sender_id ON public.voice_messages(sender_id);

-- ============================================================================
-- 6. AI TWINS, FREELANCER AI ASSISTANTS, AI CONVERSATIONS & SUGGESTIONS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.client_ai_twins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
    ai_name TEXT NOT NULL DEFAULT 'Client AI Twin',
    ai_preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
    communication_style TEXT NOT NULL DEFAULT 'professional',
    approved_context JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.freelancer_ai_assistants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    freelancer_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
    assistant_name TEXT NOT NULL DEFAULT 'Freelancer AI Assistant',
    skills_context JSONB NOT NULL DEFAULT '{}'::jsonb,
    working_preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
    technical_capabilities JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ai_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
    agent_type TEXT NOT NULL CHECK (
        agent_type IN ('client_ai_twin', 'freelancer_ai_assistant', 'ai_to_ai')
    ),
    message_content TEXT NOT NULL CHECK (char_length(trim(message_content)) >= 1),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_conversations_project_id ON public.ai_conversations(project_id);

ALTER TABLE public.ai_suggestions
    ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS suggestion_type TEXT NOT NULL DEFAULT 'technical',
    ADD COLUMN IF NOT EXISTS suggestion_content TEXT NOT NULL DEFAULT '';

-- ============================================================================
-- 7. PROJECT_APPROVALS, EXTERNAL_INTEGRATIONS, NOTIFICATIONS & ACTIVITY_LOGS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.project_approvals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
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
    approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (
        approval_status IN ('pending', 'approved', 'rejected', 'modification_requested')
    ),
    approval_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_project_approvals_human_decider CHECK (
        approval_status = 'pending' OR approved_by IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_project_approvals_project_id ON public.project_approvals(project_id);
CREATE INDEX IF NOT EXISTS idx_project_approvals_status ON public.project_approvals(approval_status);

CREATE TABLE IF NOT EXISTS public.external_integrations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    integration_type TEXT NOT NULL CHECK (
        integration_type IN ('whatsapp', 'email', 'resend', 'github', 'calendar')
    ),
    external_account_id TEXT NOT NULL,
    connection_status TEXT NOT NULL DEFAULT 'pending' CHECK (
        connection_status IN ('disconnected', 'pending', 'connected', 'error')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_external_integrations_user_type UNIQUE (user_id, integration_type, external_account_id)
);

CREATE INDEX IF NOT EXISTS idx_external_integrations_user_id ON public.external_integrations(user_id);

-- Align notifications column names safely
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'event_type'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'notification_type'
    ) THEN
        ALTER TABLE public.notifications RENAME COLUMN event_type TO notification_type;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'project_id'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'related_project_id'
    ) THEN
        ALTER TABLE public.notifications RENAME COLUMN project_id TO related_project_id;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.activity_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    activity_type TEXT NOT NULL,
    activity_description TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_project_id ON public.activity_logs(project_id);
CREATE INDEX IF NOT EXISTS idx_activity_logs_user_id ON public.activity_logs(user_id);

-- Attach updated_at triggers to new mutable tables
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'client_profiles',
        'project_requirements',
        'client_ai_twins',
        'freelancer_ai_assistants',
        'project_approvals',
        'external_integrations'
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

-- ============================================================================
-- 8. ENABLE RLS & NON-RECURSIVE POLICIES ON ALL NEW TABLES
-- ============================================================================
ALTER TABLE public.freelancer_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_ai_twins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freelancer_ai_assistants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

-- freelancer_skills: strictly managed by owning freelancer; readable by authenticated users for discovery or owner
DROP POLICY IF EXISTS freelancer_skills_select_own ON public.freelancer_skills;
CREATE POLICY freelancer_skills_select_own ON public.freelancer_skills
    FOR SELECT TO authenticated
    USING (freelancer_id = auth.uid());

DROP POLICY IF EXISTS freelancer_skills_insert_own ON public.freelancer_skills;
CREATE POLICY freelancer_skills_insert_own ON public.freelancer_skills
    FOR INSERT TO authenticated
    WITH CHECK (freelancer_id = auth.uid());

DROP POLICY IF EXISTS freelancer_skills_delete_own ON public.freelancer_skills;
CREATE POLICY freelancer_skills_delete_own ON public.freelancer_skills
    FOR DELETE TO authenticated
    USING (freelancer_id = auth.uid());

-- client_profiles: strictly private to owning client
DROP POLICY IF EXISTS client_profiles_select_own ON public.client_profiles;
CREATE POLICY client_profiles_select_own ON public.client_profiles
    FOR SELECT TO authenticated
    USING (client_id = auth.uid());

DROP POLICY IF EXISTS client_profiles_insert_own ON public.client_profiles;
CREATE POLICY client_profiles_insert_own ON public.client_profiles
    FOR INSERT TO authenticated
    WITH CHECK (client_id = auth.uid());

DROP POLICY IF EXISTS client_profiles_update_own ON public.client_profiles;
CREATE POLICY client_profiles_update_own ON public.client_profiles
    FOR UPDATE TO authenticated
    USING (client_id = auth.uid())
    WITH CHECK (client_id = auth.uid());

-- project_requirements: readable by project members; writable/approvable only by owning client
DROP POLICY IF EXISTS project_requirements_select_member ON public.project_requirements;
CREATE POLICY project_requirements_select_member ON public.project_requirements
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

DROP POLICY IF EXISTS project_requirements_insert_owner ON public.project_requirements;
CREATE POLICY project_requirements_insert_owner ON public.project_requirements
    FOR INSERT TO authenticated
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));

DROP POLICY IF EXISTS project_requirements_update_owner ON public.project_requirements;
CREATE POLICY project_requirements_update_owner ON public.project_requirements
    FOR UPDATE TO authenticated
    USING (public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));

DROP POLICY IF EXISTS project_requirements_delete_owner ON public.project_requirements;
CREATE POLICY project_requirements_delete_owner ON public.project_requirements
    FOR DELETE TO authenticated
    USING (public.is_project_owner(project_id, auth.uid()));

-- message_attachments: inherits access from parent message's conversation
DROP POLICY IF EXISTS message_attachments_select_scoped ON public.message_attachments;
CREATE POLICY message_attachments_select_scoped ON public.message_attachments
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.messages m
            WHERE m.id = message_attachments.message_id
              AND public.can_access_conversation(m.conversation_id, auth.uid())
        )
    );

DROP POLICY IF EXISTS message_attachments_insert_scoped ON public.message_attachments;
CREATE POLICY message_attachments_insert_scoped ON public.message_attachments
    FOR INSERT TO authenticated
    WITH CHECK (
        uploaded_by = auth.uid()
        AND EXISTS (
            SELECT 1 FROM public.messages m
            WHERE m.id = message_attachments.message_id
              AND public.can_access_conversation(m.conversation_id, auth.uid())
        )
    );

-- voice_messages: private to sender and project-owning client (or conversation participants)
DROP POLICY IF EXISTS voice_messages_select_scoped ON public.voice_messages;
CREATE POLICY voice_messages_select_scoped ON public.voice_messages
    FOR SELECT TO authenticated
    USING (
        sender_id = auth.uid()
        OR public.is_project_owner(project_id, auth.uid())
    );

DROP POLICY IF EXISTS voice_messages_insert_scoped ON public.voice_messages;
CREATE POLICY voice_messages_insert_scoped ON public.voice_messages
    FOR INSERT TO authenticated
    WITH CHECK (
        sender_id = auth.uid()
        AND public.has_project_access(project_id, auth.uid())
    );

-- client_ai_twins: strictly private to owning client
DROP POLICY IF EXISTS client_ai_twins_select_own ON public.client_ai_twins;
CREATE POLICY client_ai_twins_select_own ON public.client_ai_twins
    FOR SELECT TO authenticated
    USING (client_id = auth.uid());

DROP POLICY IF EXISTS client_ai_twins_insert_own ON public.client_ai_twins;
CREATE POLICY client_ai_twins_insert_own ON public.client_ai_twins
    FOR INSERT TO authenticated
    WITH CHECK (client_id = auth.uid());

DROP POLICY IF EXISTS client_ai_twins_update_own ON public.client_ai_twins;
CREATE POLICY client_ai_twins_update_own ON public.client_ai_twins
    FOR UPDATE TO authenticated
    USING (client_id = auth.uid())
    WITH CHECK (client_id = auth.uid());

-- freelancer_ai_assistants: strictly private to owning freelancer
DROP POLICY IF EXISTS freelancer_ai_assistants_select_own ON public.freelancer_ai_assistants;
CREATE POLICY freelancer_ai_assistants_select_own ON public.freelancer_ai_assistants
    FOR SELECT TO authenticated
    USING (freelancer_id = auth.uid());

DROP POLICY IF EXISTS freelancer_ai_assistants_insert_own ON public.freelancer_ai_assistants;
CREATE POLICY freelancer_ai_assistants_insert_own ON public.freelancer_ai_assistants
    FOR INSERT TO authenticated
    WITH CHECK (freelancer_id = auth.uid());

DROP POLICY IF EXISTS freelancer_ai_assistants_update_own ON public.freelancer_ai_assistants;
CREATE POLICY freelancer_ai_assistants_update_own ON public.freelancer_ai_assistants
    FOR UPDATE TO authenticated
    USING (freelancer_id = auth.uid())
    WITH CHECK (freelancer_id = auth.uid());

-- ai_conversations: scoped by conversation visibility when linked, else project membership
DROP POLICY IF EXISTS ai_conversations_select_scoped ON public.ai_conversations;
CREATE POLICY ai_conversations_select_scoped ON public.ai_conversations
    FOR SELECT TO authenticated
    USING (
        (conversation_id IS NOT NULL AND public.can_access_conversation(conversation_id, auth.uid()))
        OR (conversation_id IS NULL AND public.has_project_access(project_id, auth.uid()))
    );

DROP POLICY IF EXISTS ai_conversations_insert_scoped ON public.ai_conversations;
CREATE POLICY ai_conversations_insert_scoped ON public.ai_conversations
    FOR INSERT TO authenticated
    WITH CHECK (
        (conversation_id IS NOT NULL AND public.can_access_conversation(conversation_id, auth.uid()))
        OR (conversation_id IS NULL AND public.has_project_access(project_id, auth.uid()))
    );

-- project_approvals: members can read & request pending; only project owner can approve/reject
DROP POLICY IF EXISTS project_approvals_select_member ON public.project_approvals;
CREATE POLICY project_approvals_select_member ON public.project_approvals
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

DROP POLICY IF EXISTS project_approvals_insert_member ON public.project_approvals;
CREATE POLICY project_approvals_insert_member ON public.project_approvals
    FOR INSERT TO authenticated
    WITH CHECK (
        public.has_project_access(project_id, auth.uid())
        AND approval_status = 'pending'
        AND approved_by IS NULL
    );

DROP POLICY IF EXISTS project_approvals_update_owner ON public.project_approvals;
CREATE POLICY project_approvals_update_owner ON public.project_approvals
    FOR UPDATE TO authenticated
    USING (public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));

-- external_integrations: strictly owner-only
DROP POLICY IF EXISTS external_integrations_select_own ON public.external_integrations;
CREATE POLICY external_integrations_select_own ON public.external_integrations
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

DROP POLICY IF EXISTS external_integrations_insert_own ON public.external_integrations;
CREATE POLICY external_integrations_insert_own ON public.external_integrations
    FOR INSERT TO authenticated
    WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS external_integrations_update_own ON public.external_integrations;
CREATE POLICY external_integrations_update_own ON public.external_integrations
    FOR UPDATE TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS external_integrations_delete_own ON public.external_integrations;
CREATE POLICY external_integrations_delete_own ON public.external_integrations
    FOR DELETE TO authenticated
    USING (user_id = auth.uid());

-- activity_logs: append-only for authorized project members / own events
DROP POLICY IF EXISTS activity_logs_select_authorized ON public.activity_logs;
CREATE POLICY activity_logs_select_authorized ON public.activity_logs
    FOR SELECT TO authenticated
    USING (
        (project_id IS NOT NULL AND public.has_project_access(project_id, auth.uid()))
        OR (project_id IS NULL AND user_id = auth.uid())
    );

DROP POLICY IF EXISTS activity_logs_insert_authorized ON public.activity_logs;
CREATE POLICY activity_logs_insert_authorized ON public.activity_logs
    FOR INSERT TO authenticated
    WITH CHECK (
        user_id = auth.uid()
        AND (project_id IS NULL OR public.has_project_access(project_id, auth.uid()))
    );
