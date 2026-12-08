-- TwinBridge AI — Migration 018: Phase 13 Autonomous Personal Learning & Continuous Discovery
-- Additive, non-destructive migration preserving migrations 001-017 and existing data/RLS.

-- ============================================================================
-- 1. Extend public.client_memory with structured learning metadata
-- ============================================================================
ALTER TABLE public.client_memory
    ALTER COLUMN project_id DROP NOT NULL;

ALTER TABLE public.client_memory
    ADD COLUMN IF NOT EXISTS knowledge_category TEXT NOT NULL DEFAULT 'general',
    ADD COLUMN IF NOT EXISTS source_conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS source_ai_conversation_id UUID REFERENCES public.client_ai_conversations(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS evidence TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS confidence NUMERIC(4, 3) NOT NULL DEFAULT 0.700,
    ADD COLUMN IF NOT EXISTS privacy_status TEXT NOT NULL DEFAULT 'private',
    ADD COLUMN IF NOT EXISTS memory_status TEXT NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS last_observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_client_memory_confidence') THEN
        ALTER TABLE public.client_memory
            ADD CONSTRAINT chk_client_memory_confidence
            CHECK (confidence >= 0 AND confidence <= 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_client_memory_privacy_status') THEN
        ALTER TABLE public.client_memory
            ADD CONSTRAINT chk_client_memory_privacy_status
            CHECK (privacy_status IN ('private', 'project_shareable'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_client_memory_status') THEN
        ALTER TABLE public.client_memory
            ADD CONSTRAINT chk_client_memory_status
            CHECK (memory_status IN ('active', 'rejected', 'archived', 'deleted'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_client_memory_shareable_requires_confirmed') THEN
        ALTER TABLE public.client_memory
            ADD CONSTRAINT chk_client_memory_shareable_requires_confirmed
            CHECK (NOT is_shareable_with_freelancer OR is_confirmed);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_client_memory_client_category_status
    ON public.client_memory (client_id, knowledge_category, memory_status, is_confirmed);

-- Allow client-owned personal memories (with or without project_id) while keeping strict client isolation
DROP POLICY IF EXISTS client_memory_select_client_only ON public.client_memory;
CREATE POLICY client_memory_select_client_only ON public.client_memory
    FOR SELECT TO authenticated
    USING (
        client_id = auth.uid()
        AND (project_id IS NULL OR public.is_project_owner(project_id, auth.uid()))
    );

DROP POLICY IF EXISTS client_memory_insert_client_only ON public.client_memory;
CREATE POLICY client_memory_insert_client_only ON public.client_memory
    FOR INSERT TO authenticated
    WITH CHECK (
        client_id = auth.uid()
        AND (project_id IS NULL OR public.is_project_owner(project_id, auth.uid()))
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
    );

DROP POLICY IF EXISTS client_memory_update_client_only ON public.client_memory;
CREATE POLICY client_memory_update_client_only ON public.client_memory
    FOR UPDATE TO authenticated
    USING (
        client_id = auth.uid()
        AND (project_id IS NULL OR public.is_project_owner(project_id, auth.uid()))
    )
    WITH CHECK (
        client_id = auth.uid()
        AND (project_id IS NULL OR public.is_project_owner(project_id, auth.uid()))
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
    );

DROP POLICY IF EXISTS client_memory_delete_client_only ON public.client_memory;
CREATE POLICY client_memory_delete_client_only ON public.client_memory
    FOR DELETE TO authenticated
    USING (
        client_id = auth.uid()
        AND (project_id IS NULL OR public.is_project_owner(project_id, auth.uid()))
    );

-- ============================================================================
-- 2. Extend public.freelancer_ai_memory with structured learning metadata
-- ============================================================================
ALTER TABLE public.freelancer_ai_memory
    ADD COLUMN IF NOT EXISTS knowledge_category TEXT NOT NULL DEFAULT 'personal_preference',
    ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'conversation',
    ADD COLUMN IF NOT EXISTS source_conversation_id UUID,
    ADD COLUMN IF NOT EXISTS source_message_id UUID,
    ADD COLUMN IF NOT EXISTS evidence TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS confidence NUMERIC(4, 3) NOT NULL DEFAULT 0.700,
    ADD COLUMN IF NOT EXISTS memory_status TEXT NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS last_observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_freelancer_memory_confidence') THEN
        ALTER TABLE public.freelancer_ai_memory
            ADD CONSTRAINT chk_freelancer_memory_confidence
            CHECK (confidence >= 0 AND confidence <= 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_freelancer_memory_status') THEN
        ALTER TABLE public.freelancer_ai_memory
            ADD CONSTRAINT chk_freelancer_memory_status
            CHECK (memory_status IN ('active', 'rejected', 'archived', 'deleted'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_freelancer_ai_memory_category_status
    ON public.freelancer_ai_memory (freelancer_id, knowledge_category, memory_status);

-- ============================================================================
-- 3. Continuous Personal Discovery Interview State (client & freelancer)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.ai_discovery_states (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    owner_role TEXT NOT NULL CHECK (owner_role IN ('client', 'freelancer')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'stopped')),
    answered_categories TEXT[] NOT NULL DEFAULT '{}',
    asked_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
    last_question_category TEXT,
    last_question_text TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_ai_discovery_states_user_role UNIQUE (user_id, owner_role)
);

CREATE INDEX IF NOT EXISTS idx_ai_discovery_states_user
    ON public.ai_discovery_states (user_id, owner_role);

ALTER TABLE public.ai_discovery_states ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_discovery_states_owner_all ON public.ai_discovery_states;
CREATE POLICY ai_discovery_states_owner_all ON public.ai_discovery_states
    FOR ALL TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (
        user_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = owner_role)
    );

DROP TRIGGER IF EXISTS trg_ai_discovery_states_updated_at ON public.ai_discovery_states;
CREATE TRIGGER trg_ai_discovery_states_updated_at
    BEFORE UPDATE ON public.ai_discovery_states
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. Learning Evidence & Pattern Audit Events (strictly owner-private)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.ai_learning_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    owner_role TEXT NOT NULL CHECK (owner_role IN ('client', 'freelancer')),
    project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
    source_type TEXT NOT NULL,
    source_conversation_id UUID,
    source_message_id UUID,
    evidence TEXT NOT NULL DEFAULT '',
    extracted_category TEXT NOT NULL DEFAULT 'general',
    signal_polarity TEXT NOT NULL DEFAULT 'neutral' CHECK (signal_polarity IN ('positive', 'negative', 'neutral')),
    confidence NUMERIC(4, 3) NOT NULL DEFAULT 0.650 CHECK (confidence >= 0 AND confidence <= 1),
    memory_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_learning_events_owner
    ON public.ai_learning_events (owner_user_id, owner_role, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_learning_events_project
    ON public.ai_learning_events (project_id, created_at DESC);

ALTER TABLE public.ai_learning_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_learning_events_owner_all ON public.ai_learning_events;
CREATE POLICY ai_learning_events_owner_all ON public.ai_learning_events
    FOR ALL TO authenticated
    USING (owner_user_id = auth.uid())
    WITH CHECK (
        owner_user_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = owner_role)
    );
