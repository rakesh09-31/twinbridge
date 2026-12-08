-- TwinBridge AI — Migration 009: Phase 4 Unified Chat, Read Receipts & Supabase Realtime
-- Additive, non-destructive migration: preserves migrations 001–008, existing data, and RLS hardening.
-- Execute via Supabase SQL Editor or Supabase CLI AFTER 008_phase3_portal_support.sql.

-- ============================================================================
-- 1. Prevent duplicate active human-to-human shared conversations per project
-- ============================================================================
CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_project_human_active
    ON public.conversations (project_id)
    WHERE conversation_type = 'human_to_human'
      AND visibility_scope = 'shared_project'
      AND status = 'active';

-- ============================================================================
-- 1b. Fix conversations SELECT policy so INSERT ... RETURNING * works cleanly
--     without snapshot-visibility failure from re-querying conversations(id).
-- ============================================================================
DROP POLICY IF EXISTS conversations_select_scoped ON public.conversations;
CREATE POLICY conversations_select_scoped ON public.conversations
    FOR SELECT TO authenticated
    USING (
        (
            visibility_scope = 'shared_project'
            AND public.has_project_access(project_id, auth.uid())
        )
        OR (
            visibility_scope = 'client_private'
            AND public.is_project_owner(project_id, auth.uid())
        )
        OR (
            visibility_scope = 'freelancer_private'
            AND public.is_accepted_freelancer(project_id, auth.uid())
            AND (created_by = auth.uid() OR created_by IS NULL)
        )
    );

-- ============================================================================
-- 2. Harden messages INSERT policy against sender_type spoofing across roles
-- ============================================================================
DROP POLICY IF EXISTS messages_insert_scoped ON public.messages;
CREATE POLICY messages_insert_scoped ON public.messages
    FOR INSERT TO authenticated
    WITH CHECK (
        public.can_access_conversation(conversation_id, auth.uid())
        AND (
            (
                is_ai_generated = FALSE
                AND sender_id = auth.uid()
                AND sender_type IN ('client', 'freelancer')
                AND EXISTS (
                    SELECT 1 FROM public.profiles p
                    WHERE p.id = auth.uid()
                      AND p.role = messages.sender_type
                )
            )
            OR (is_ai_generated = TRUE AND sender_id IS NULL)
        )
    );

-- ============================================================================
-- 3. Touch conversations.updated_at automatically when new messages arrive
-- ============================================================================
CREATE OR REPLACE FUNCTION public.touch_conversation_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.conversations
    SET updated_at = NOW()
    WHERE id = NEW.conversation_id;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.touch_conversation_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.touch_conversation_updated_at() TO postgres, service_role;

DROP TRIGGER IF EXISTS trg_messages_touch_conversation ON public.messages;
CREATE TRIGGER trg_messages_touch_conversation
    AFTER INSERT ON public.messages
    FOR EACH ROW
    EXECUTE FUNCTION public.touch_conversation_updated_at();

-- ============================================================================
-- 4. Conversation Delivery & Read Receipts (conversation_read_states)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.conversation_read_states (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    last_read_message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
    last_delivered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_conversation_read_states_conv_user UNIQUE (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_conversation_read_states_conv_id
    ON public.conversation_read_states(conversation_id);
CREATE INDEX IF NOT EXISTS idx_conversation_read_states_user_id
    ON public.conversation_read_states(user_id);

DROP TRIGGER IF EXISTS trg_conversation_read_states_updated_at ON public.conversation_read_states;
CREATE TRIGGER trg_conversation_read_states_updated_at
    BEFORE UPDATE ON public.conversation_read_states
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.conversation_read_states ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS conversation_read_states_select_scoped ON public.conversation_read_states;
CREATE POLICY conversation_read_states_select_scoped ON public.conversation_read_states
    FOR SELECT TO authenticated
    USING (public.can_access_conversation(conversation_id, auth.uid()));

DROP POLICY IF EXISTS conversation_read_states_insert_own ON public.conversation_read_states;
CREATE POLICY conversation_read_states_insert_own ON public.conversation_read_states
    FOR INSERT TO authenticated
    WITH CHECK (
        user_id = auth.uid()
        AND public.can_access_conversation(conversation_id, auth.uid())
    );

DROP POLICY IF EXISTS conversation_read_states_update_own ON public.conversation_read_states;
CREATE POLICY conversation_read_states_update_own ON public.conversation_read_states
    FOR UPDATE TO authenticated
    USING (
        user_id = auth.uid()
        AND public.can_access_conversation(conversation_id, auth.uid())
    )
    WITH CHECK (
        user_id = auth.uid()
        AND public.can_access_conversation(conversation_id, auth.uid())
    );

-- ============================================================================
-- 5. Enable Supabase Realtime on chat tables (RLS-enforced per WebSocket JWT)
-- ============================================================================
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'conversations',
        'messages',
        'message_attachments',
        'conversation_read_states'
    ]
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = tbl
        ) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tbl);
        END IF;
    END LOOP;
END $$;
