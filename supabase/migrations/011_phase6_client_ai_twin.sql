-- TwinBridge AI — Migration 011: Phase 6 Client AI Twin
-- Additive migration preserving 001-010 without modifying existing migrations.

-- 1. Private Client AI Twin Conversations (strictly client-owner only; freelancers have zero access)
CREATE TABLE IF NOT EXISTS public.client_ai_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'Client AI Twin Session',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_ai_conversations_owner
    ON public.client_ai_conversations (client_id, project_id, updated_at DESC);

ALTER TABLE public.client_ai_conversations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_ai_conversations_owner_all ON public.client_ai_conversations;
CREATE POLICY client_ai_conversations_owner_all
    ON public.client_ai_conversations
    FOR ALL
    USING (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()));

DROP TRIGGER IF EXISTS trg_client_ai_conversations_updated_at ON public.client_ai_conversations;
CREATE TRIGGER trg_client_ai_conversations_updated_at
    BEFORE UPDATE ON public.client_ai_conversations
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 2. Private Client AI Twin Messages
CREATE TABLE IF NOT EXISTS public.client_ai_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.client_ai_conversations(id) ON DELETE CASCADE,
    client_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    sender_role TEXT NOT NULL CHECK (sender_role IN ('client', 'client_ai_twin')),
    content TEXT NOT NULL,
    model_name TEXT,
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'ai_unavailable', 'error')),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_ai_messages_conv
    ON public.client_ai_messages (conversation_id, created_at ASC);

ALTER TABLE public.client_ai_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_ai_messages_owner_all ON public.client_ai_messages;
CREATE POLICY client_ai_messages_owner_all
    ON public.client_ai_messages
    FOR ALL
    USING (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()));

-- 3. Immutable Client Knowledge & Fact Audit History
CREATE TABLE IF NOT EXISTS public.client_ai_fact_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    memory_id UUID REFERENCES public.client_memory(id) ON DELETE SET NULL,
    client_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    fact_category TEXT NOT NULL,
    previous_value TEXT,
    new_value TEXT NOT NULL,
    confirmation_status TEXT NOT NULL CHECK (confirmation_status IN ('confirmed', 'unconfirmed', 'outdated', 'rejected')),
    changed_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_ai_fact_history_project
    ON public.client_ai_fact_history (project_id, created_at DESC);

ALTER TABLE public.client_ai_fact_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_ai_fact_history_owner_select ON public.client_ai_fact_history;
CREATE POLICY client_ai_fact_history_owner_select
    ON public.client_ai_fact_history
    FOR SELECT
    USING (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()));

DROP POLICY IF EXISTS client_ai_fact_history_owner_insert ON public.client_ai_fact_history;
CREATE POLICY client_ai_fact_history_owner_insert
    ON public.client_ai_fact_history
    FOR INSERT
    WITH CHECK (
        client_id = auth.uid()
        AND changed_by = auth.uid()
        AND public.is_project_owner(project_id, auth.uid())
    );
