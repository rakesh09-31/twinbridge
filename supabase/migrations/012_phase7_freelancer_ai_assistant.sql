-- TwinBridge AI — Migration 012: Phase 7 Freelancer AI Assistant
-- Additive migration preserving 001-011 without modifying existing migrations.

-- 1. Private Freelancer AI Assistant Conversations (strictly freelancer-owner only; clients have zero access)
CREATE TABLE IF NOT EXISTS public.freelancer_ai_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    freelancer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'Freelancer AI Assistant Session',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_freelancer_ai_conversations_owner
    ON public.freelancer_ai_conversations (freelancer_id, project_id, updated_at DESC);

ALTER TABLE public.freelancer_ai_conversations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS freelancer_ai_conversations_owner_all ON public.freelancer_ai_conversations;
CREATE POLICY freelancer_ai_conversations_owner_all
    ON public.freelancer_ai_conversations
    FOR ALL
    USING (
        freelancer_id = auth.uid()
        AND (project_id IS NULL OR public.is_accepted_freelancer(project_id, auth.uid()))
    )
    WITH CHECK (
        freelancer_id = auth.uid()
        AND (project_id IS NULL OR public.is_accepted_freelancer(project_id, auth.uid()))
    );

DROP TRIGGER IF EXISTS trg_freelancer_ai_conversations_updated_at ON public.freelancer_ai_conversations;
CREATE TRIGGER trg_freelancer_ai_conversations_updated_at
    BEFORE UPDATE ON public.freelancer_ai_conversations
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 2. Private Freelancer AI Assistant Messages
CREATE TABLE IF NOT EXISTS public.freelancer_ai_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.freelancer_ai_conversations(id) ON DELETE CASCADE,
    freelancer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
    sender_role TEXT NOT NULL CHECK (sender_role IN ('freelancer', 'freelancer_ai_assistant')),
    content TEXT NOT NULL,
    model_name TEXT,
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'ai_unavailable', 'error')),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_freelancer_ai_messages_conv
    ON public.freelancer_ai_messages (conversation_id, created_at ASC);

ALTER TABLE public.freelancer_ai_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS freelancer_ai_messages_owner_all ON public.freelancer_ai_messages;
CREATE POLICY freelancer_ai_messages_owner_all
    ON public.freelancer_ai_messages
    FOR ALL
    USING (
        freelancer_id = auth.uid()
        AND (project_id IS NULL OR public.is_accepted_freelancer(project_id, auth.uid()))
    )
    WITH CHECK (
        freelancer_id = auth.uid()
        AND (project_id IS NULL OR public.is_accepted_freelancer(project_id, auth.uid()))
    );

-- 3. Persistent Freelancer Assistant Memory (separated by category)
CREATE TABLE IF NOT EXISTS public.freelancer_ai_memory (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    freelancer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
    memory_category TEXT NOT NULL CHECK (
        memory_category IN (
            'personal_preference',
            'project_context',
            'ai_recommendation',
            'approved_plan',
            'project_summary',
            'unresolved_question',
            'outdated'
        )
    ),
    title TEXT NOT NULL CHECK (char_length(trim(title)) >= 1),
    content TEXT NOT NULL CHECK (char_length(trim(content)) >= 1),
    structured_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_freelancer_approved BOOLEAN NOT NULL DEFAULT FALSE,
    is_outdated BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_freelancer_ai_memory_owner
    ON public.freelancer_ai_memory (freelancer_id, project_id, memory_category, created_at DESC);

ALTER TABLE public.freelancer_ai_memory ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS freelancer_ai_memory_owner_all ON public.freelancer_ai_memory;
CREATE POLICY freelancer_ai_memory_owner_all
    ON public.freelancer_ai_memory
    FOR ALL
    USING (
        freelancer_id = auth.uid()
        AND (project_id IS NULL OR public.is_accepted_freelancer(project_id, auth.uid()))
    )
    WITH CHECK (
        freelancer_id = auth.uid()
        AND (project_id IS NULL OR public.is_accepted_freelancer(project_id, auth.uid()))
    );

DROP TRIGGER IF EXISTS trg_freelancer_ai_memory_updated_at ON public.freelancer_ai_memory;
CREATE TRIGGER trg_freelancer_ai_memory_updated_at
    BEFORE UPDATE ON public.freelancer_ai_memory
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 4. Saved Freelancer Project Analyses
CREATE TABLE IF NOT EXISTS public.freelancer_project_analyses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    freelancer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    analysis JSONB NOT NULL DEFAULT '{}'::jsonb,
    model_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_freelancer_project_analysis UNIQUE (freelancer_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_freelancer_project_analyses_owner
    ON public.freelancer_project_analyses (freelancer_id, project_id);

ALTER TABLE public.freelancer_project_analyses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS freelancer_project_analyses_owner_all ON public.freelancer_project_analyses;
CREATE POLICY freelancer_project_analyses_owner_all
    ON public.freelancer_project_analyses
    FOR ALL
    USING (freelancer_id = auth.uid() AND public.is_accepted_freelancer(project_id, auth.uid()))
    WITH CHECK (freelancer_id = auth.uid() AND public.is_accepted_freelancer(project_id, auth.uid()));

DROP TRIGGER IF EXISTS trg_freelancer_project_analyses_updated_at ON public.freelancer_project_analyses;
CREATE TRIGGER trg_freelancer_project_analyses_updated_at
    BEFORE UPDATE ON public.freelancer_project_analyses
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 5. Editable Freelancer Technical Plans
CREATE TABLE IF NOT EXISTS public.freelancer_technical_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    freelancer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'Technical Implementation Plan',
    project_understanding TEXT NOT NULL DEFAULT '',
    phases JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_freelancer_approved BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'outdated')),
    model_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_freelancer_technical_plans_owner
    ON public.freelancer_technical_plans (freelancer_id, project_id, updated_at DESC);

ALTER TABLE public.freelancer_technical_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS freelancer_technical_plans_owner_all ON public.freelancer_technical_plans;
CREATE POLICY freelancer_technical_plans_owner_all
    ON public.freelancer_technical_plans
    FOR ALL
    USING (freelancer_id = auth.uid() AND public.is_accepted_freelancer(project_id, auth.uid()))
    WITH CHECK (freelancer_id = auth.uid() AND public.is_accepted_freelancer(project_id, auth.uid()));

DROP TRIGGER IF EXISTS trg_freelancer_technical_plans_updated_at ON public.freelancer_technical_plans;
CREATE TRIGGER trg_freelancer_technical_plans_updated_at
    BEFORE UPDATE ON public.freelancer_technical_plans
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();
