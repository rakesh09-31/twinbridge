-- TwinBridge AI — Migration 019: Phase 16 Independent Personal AI Clones & Memory Isolation
-- Additive, non-destructive migration preserving migrations 001-018 and existing RLS policies.

-- ============================================================================
-- 1. Allow project-independent Personal AI Clone chats for Clients
--    (so every client has a personal AI clone even before creating a project)
-- ============================================================================
ALTER TABLE public.client_ai_conversations
    ALTER COLUMN project_id DROP NOT NULL;

ALTER TABLE public.client_ai_messages
    ALTER COLUMN project_id DROP NOT NULL;

ALTER TABLE public.client_ai_fact_history
    ALTER COLUMN project_id DROP NOT NULL;

DROP POLICY IF EXISTS client_ai_conversations_owner_all ON public.client_ai_conversations;
CREATE POLICY client_ai_conversations_owner_all
    ON public.client_ai_conversations
    FOR ALL TO authenticated
    USING (
        client_id = auth.uid()
        AND (project_id IS NULL OR public.is_project_owner(project_id, auth.uid()))
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
    )
    WITH CHECK (
        client_id = auth.uid()
        AND (project_id IS NULL OR public.is_project_owner(project_id, auth.uid()))
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
    );

DROP POLICY IF EXISTS client_ai_messages_owner_all ON public.client_ai_messages;
CREATE POLICY client_ai_messages_owner_all
    ON public.client_ai_messages
    FOR ALL TO authenticated
    USING (
        client_id = auth.uid()
        AND (project_id IS NULL OR public.is_project_owner(project_id, auth.uid()))
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
        AND EXISTS (
            SELECT 1 FROM public.client_ai_conversations c
            WHERE c.id = conversation_id
              AND c.client_id = auth.uid()
              AND (c.project_id IS NOT DISTINCT FROM project_id)
        )
    )
    WITH CHECK (
        client_id = auth.uid()
        AND (project_id IS NULL OR public.is_project_owner(project_id, auth.uid()))
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
        AND EXISTS (
            SELECT 1 FROM public.client_ai_conversations c
            WHERE c.id = conversation_id
              AND c.client_id = auth.uid()
              AND (c.project_id IS NOT DISTINCT FROM project_id)
        )
    );

DROP POLICY IF EXISTS client_ai_fact_history_owner_select ON public.client_ai_fact_history;
CREATE POLICY client_ai_fact_history_owner_select
    ON public.client_ai_fact_history
    FOR SELECT TO authenticated
    USING (
        client_id = auth.uid()
        AND (project_id IS NULL OR public.is_project_owner(project_id, auth.uid()))
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
    );

DROP POLICY IF EXISTS client_ai_fact_history_owner_insert ON public.client_ai_fact_history;
CREATE POLICY client_ai_fact_history_owner_insert
    ON public.client_ai_fact_history
    FOR INSERT TO authenticated
    WITH CHECK (
        client_id = auth.uid()
        AND changed_by = auth.uid()
        AND (project_id IS NULL OR public.is_project_owner(project_id, auth.uid()))
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
    );

-- ============================================================================
-- 2. Extend public.client_ai_twins & public.freelancer_ai_assistants
--    with personal AI clone identity & communication behaviour attributes
-- ============================================================================
ALTER TABLE public.client_ai_twins
    ADD COLUMN IF NOT EXISTS personal_preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS decision_patterns JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS preferred_response_length TEXT NOT NULL DEFAULT 'balanced',
    ADD COLUMN IF NOT EXISTS preferred_tone TEXT NOT NULL DEFAULT 'balanced',
    ADD COLUMN IF NOT EXISTS preferred_language TEXT NOT NULL DEFAULT 'English',
    ADD COLUMN IF NOT EXISTS preferred_working_hours TEXT NOT NULL DEFAULT '';

ALTER TABLE public.freelancer_ai_assistants
    ADD COLUMN IF NOT EXISTS personal_preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS decision_patterns JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS communication_style TEXT NOT NULL DEFAULT 'professional',
    ADD COLUMN IF NOT EXISTS preferred_response_length TEXT NOT NULL DEFAULT 'balanced',
    ADD COLUMN IF NOT EXISTS preferred_tone TEXT NOT NULL DEFAULT 'balanced',
    ADD COLUMN IF NOT EXISTS preferred_language TEXT NOT NULL DEFAULT 'English',
    ADD COLUMN IF NOT EXISTS preferred_working_hours TEXT NOT NULL DEFAULT '';

-- ============================================================================
-- 3. Extend public.client_memory & public.freelancer_ai_memory for
--    observation merging, conflict linking, and freelancer privacy control
-- ============================================================================
ALTER TABLE public.client_memory
    ADD COLUMN IF NOT EXISTS observation_count INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS conflict_with_memory_id UUID REFERENCES public.client_memory(id) ON DELETE SET NULL;

ALTER TABLE public.freelancer_ai_memory
    ADD COLUMN IF NOT EXISTS privacy_status TEXT NOT NULL DEFAULT 'private',
    ADD COLUMN IF NOT EXISTS confirmation_status TEXT NOT NULL DEFAULT 'unconfirmed',
    ADD COLUMN IF NOT EXISTS observation_count INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS conflict_with_memory_id UUID REFERENCES public.freelancer_ai_memory(id) ON DELETE SET NULL;

UPDATE public.freelancer_ai_memory
SET privacy_status = 'private'
WHERE privacy_status = 'project_shareable' AND is_freelancer_approved = FALSE;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_freelancer_memory_privacy_status') THEN
        ALTER TABLE public.freelancer_ai_memory
            ADD CONSTRAINT chk_freelancer_memory_privacy_status
            CHECK (privacy_status IN ('private', 'project_shareable'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_freelancer_memory_confirmation_status') THEN
        ALTER TABLE public.freelancer_ai_memory
            ADD CONSTRAINT chk_freelancer_memory_confirmation_status
            CHECK (confirmation_status IN ('unconfirmed', 'confirmed', 'rejected'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_freelancer_memory_shareable_requires_approved') THEN
        ALTER TABLE public.freelancer_ai_memory
            ADD CONSTRAINT chk_freelancer_memory_shareable_requires_approved
            CHECK (privacy_status <> 'project_shareable' OR is_freelancer_approved);
    END IF;
END $$;

UPDATE public.freelancer_ai_memory
SET confirmation_status = CASE WHEN is_freelancer_approved THEN 'confirmed' ELSE 'unconfirmed' END
WHERE confirmation_status = 'unconfirmed' AND is_freelancer_approved = TRUE;

CREATE INDEX IF NOT EXISTS idx_freelancer_ai_memory_privacy_approved
    ON public.freelancer_ai_memory (freelancer_id, is_freelancer_approved, privacy_status, memory_status);

-- Strengthen role-scoped RLS on freelancer_ai_memory and personal AI twin identity tables
DROP POLICY IF EXISTS freelancer_ai_memory_owner_all ON public.freelancer_ai_memory;
CREATE POLICY freelancer_ai_memory_owner_all
    ON public.freelancer_ai_memory
    FOR ALL TO authenticated
    USING (
        freelancer_id = auth.uid()
        AND (project_id IS NULL OR public.is_accepted_freelancer(project_id, auth.uid()))
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'freelancer')
    )
    WITH CHECK (
        freelancer_id = auth.uid()
        AND (project_id IS NULL OR public.is_accepted_freelancer(project_id, auth.uid()))
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'freelancer')
    );

DROP POLICY IF EXISTS client_ai_twins_select_own ON public.client_ai_twins;
CREATE POLICY client_ai_twins_select_own ON public.client_ai_twins
    FOR SELECT TO authenticated
    USING (
        client_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
    );

DROP POLICY IF EXISTS client_ai_twins_insert_own ON public.client_ai_twins;
CREATE POLICY client_ai_twins_insert_own ON public.client_ai_twins
    FOR INSERT TO authenticated
    WITH CHECK (
        client_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
    );

DROP POLICY IF EXISTS client_ai_twins_update_own ON public.client_ai_twins;
CREATE POLICY client_ai_twins_update_own ON public.client_ai_twins
    FOR UPDATE TO authenticated
    USING (
        client_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
    )
    WITH CHECK (
        client_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
    );

DROP POLICY IF EXISTS freelancer_ai_assistants_select_own ON public.freelancer_ai_assistants;
CREATE POLICY freelancer_ai_assistants_select_own ON public.freelancer_ai_assistants
    FOR SELECT TO authenticated
    USING (
        freelancer_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'freelancer')
    );

DROP POLICY IF EXISTS freelancer_ai_assistants_insert_own ON public.freelancer_ai_assistants;
CREATE POLICY freelancer_ai_assistants_insert_own ON public.freelancer_ai_assistants
    FOR INSERT TO authenticated
    WITH CHECK (
        freelancer_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'freelancer')
    );

DROP POLICY IF EXISTS freelancer_ai_assistants_update_own ON public.freelancer_ai_assistants;
CREATE POLICY freelancer_ai_assistants_update_own ON public.freelancer_ai_assistants
    FOR UPDATE TO authenticated
    USING (
        freelancer_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'freelancer')
    )
    WITH CHECK (
        freelancer_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'freelancer')
    );
