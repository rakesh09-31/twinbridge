-- TwinBridge AI — Migration 020: Phase 17 Advanced Personal AI Twins & Reference Analysis
-- Additive, non-destructive migration preserving 001-019 and all existing memories/conversations.
-- DO NOT execute remotely without explicit review & approval.

-- ============================================================================
-- 1. Extend public.client_memory with scope & full memory lifecycle states
-- ============================================================================
ALTER TABLE public.client_memory
    ADD COLUMN IF NOT EXISTS memory_scope TEXT NOT NULL DEFAULT 'permanent_personal';

ALTER TABLE public.client_memory
    DROP CONSTRAINT IF EXISTS chk_client_memory_status;
ALTER TABLE public.client_memory
    ADD CONSTRAINT chk_client_memory_status
    CHECK (memory_status IN ('active', 'observed', 'pending_confirmation', 'confirmed', 'rejected', 'updated', 'archived', 'deleted'));

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_client_memory_scope') THEN
        ALTER TABLE public.client_memory
            ADD CONSTRAINT chk_client_memory_scope
            CHECK (memory_scope IN ('temporary_project', 'permanent_personal', 'project_design'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_client_memory_scope
    ON public.client_memory (client_id, memory_scope, memory_status, is_confirmed);

-- ============================================================================
-- 2. Extend public.freelancer_ai_memory with scope & full memory lifecycle states
-- ============================================================================
ALTER TABLE public.freelancer_ai_memory
    ADD COLUMN IF NOT EXISTS memory_scope TEXT NOT NULL DEFAULT 'permanent_personal';

ALTER TABLE public.freelancer_ai_memory
    DROP CONSTRAINT IF EXISTS chk_freelancer_memory_status;
ALTER TABLE public.freelancer_ai_memory
    ADD CONSTRAINT chk_freelancer_memory_status
    CHECK (memory_status IN ('active', 'observed', 'pending_confirmation', 'confirmed', 'rejected', 'updated', 'archived', 'deleted'));

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_freelancer_memory_scope') THEN
        ALTER TABLE public.freelancer_ai_memory
            ADD CONSTRAINT chk_freelancer_memory_scope
            CHECK (memory_scope IN ('temporary_project', 'permanent_personal', 'project_design', 'general_habit'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_freelancer_ai_memory_scope
    ON public.freelancer_ai_memory (freelancer_id, memory_scope, memory_status, is_freelancer_approved);

-- ============================================================================
-- 3. Authorized Previous-Project & Reference Analysis Records (strictly owner-only)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.project_reference_analyses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    owner_role TEXT NOT NULL CHECK (owner_role IN ('client', 'freelancer')),
    project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
    source_kind TEXT NOT NULL CHECK (
        source_kind IN (
            'website_url',
            'github_repo',
            'source_zip',
            'screenshot',
            'document',
            'project_description',
            'portfolio_link'
        )
    ),
    source_label TEXT NOT NULL CHECK (char_length(trim(source_label)) >= 1),
    source_url TEXT,
    authorized_by_owner BOOLEAN NOT NULL DEFAULT FALSE,
    accessible BOOLEAN NOT NULL DEFAULT FALSE,
    analysis_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    proposed_memory_ids UUID[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_reference_analyses_owner
    ON public.project_reference_analyses (owner_user_id, owner_role, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_reference_analyses_project
    ON public.project_reference_analyses (project_id, created_at DESC);

ALTER TABLE public.project_reference_analyses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_reference_analyses_owner_all ON public.project_reference_analyses;
CREATE POLICY project_reference_analyses_owner_all
    ON public.project_reference_analyses
    FOR ALL TO authenticated
    USING (
        owner_user_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = owner_role)
        AND (project_id IS NULL OR public.has_project_access(project_id, auth.uid()))
    )
    WITH CHECK (
        owner_user_id = auth.uid()
        AND authorized_by_owner = TRUE
        AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = owner_role)
        AND (project_id IS NULL OR public.has_project_access(project_id, auth.uid()))
    );

DROP TRIGGER IF EXISTS trg_project_reference_analyses_updated_at ON public.project_reference_analyses;
CREATE TRIGGER trg_project_reference_analyses_updated_at
    BEFORE UPDATE ON public.project_reference_analyses
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();
