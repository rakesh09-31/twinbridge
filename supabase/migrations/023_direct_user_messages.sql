-- =============================================================================
-- TwinBridge AI — Migration 023: Direct Human-to-Human User Messages (Explore)
-- Additive migration 023 (preserves migrations 001–022 and existing project chats)
-- Strictly human-to-human only — zero AI assistants or AI memories attached.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.direct_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    participant_a_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    participant_b_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    last_message_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT direct_conversations_ordered_pair CHECK (participant_a_id < participant_b_id),
    CONSTRAINT direct_conversations_unique_pair UNIQUE (participant_a_id, participant_b_id)
);

CREATE TABLE IF NOT EXISTS public.direct_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.direct_conversations(id) ON DELETE CASCADE,
    sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    content TEXT NOT NULL CHECK (char_length(trim(content)) BETWEEN 1 AND 4000),
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_direct_conversations_a ON public.direct_conversations (participant_a_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_direct_conversations_b ON public.direct_conversations (participant_b_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_direct_messages_conv ON public.direct_messages (conversation_id, created_at ASC);

ALTER TABLE public.direct_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.direct_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS direct_conversations_participant_select ON public.direct_conversations;
CREATE POLICY direct_conversations_participant_select
    ON public.direct_conversations FOR SELECT TO authenticated
    USING (participant_a_id = auth.uid() OR participant_b_id = auth.uid());

DROP POLICY IF EXISTS direct_conversations_participant_insert ON public.direct_conversations;
CREATE POLICY direct_conversations_participant_insert
    ON public.direct_conversations FOR INSERT TO authenticated
    WITH CHECK (participant_a_id = auth.uid() OR participant_b_id = auth.uid());

DROP POLICY IF EXISTS direct_conversations_participant_update ON public.direct_conversations;
CREATE POLICY direct_conversations_participant_update
    ON public.direct_conversations FOR UPDATE TO authenticated
    USING (participant_a_id = auth.uid() OR participant_b_id = auth.uid())
    WITH CHECK (participant_a_id = auth.uid() OR participant_b_id = auth.uid());

DROP POLICY IF EXISTS direct_messages_participant_select ON public.direct_messages;
CREATE POLICY direct_messages_participant_select
    ON public.direct_messages FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.direct_conversations dc
            WHERE dc.id = conversation_id
              AND (dc.participant_a_id = auth.uid() OR dc.participant_b_id = auth.uid())
        )
    );

DROP POLICY IF EXISTS direct_messages_participant_insert ON public.direct_messages;
CREATE POLICY direct_messages_participant_insert
    ON public.direct_messages FOR INSERT TO authenticated
    WITH CHECK (
        sender_id = auth.uid()
        AND EXISTS (
            SELECT 1 FROM public.direct_conversations dc
            WHERE dc.id = conversation_id
              AND (dc.participant_a_id = auth.uid() OR dc.participant_b_id = auth.uid())
        )
    );

DROP POLICY IF EXISTS direct_messages_participant_update ON public.direct_messages;
CREATE POLICY direct_messages_participant_update
    ON public.direct_messages FOR UPDATE TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.direct_conversations dc
            WHERE dc.id = conversation_id
              AND (dc.participant_a_id = auth.uid() OR dc.participant_b_id = auth.uid())
        )
    );

-- Refresh PostgREST schema cache so /rest/v1/direct_conversations and /rest/v1/direct_messages are immediately visible.
NOTIFY pgrst, 'reload schema';
