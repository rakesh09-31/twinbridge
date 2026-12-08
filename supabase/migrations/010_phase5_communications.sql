-- TwinBridge AI — Migration 010: Phase 5 WhatsApp, Email & Voice Communications
-- Additive migration preserving 001-009 without modifying existing migrations.

-- 1. Notification Preferences per user (RLS-protected)
CREATE TABLE IF NOT EXISTS public.notification_preferences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    in_app_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    whatsapp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    notify_invitations BOOLEAN NOT NULL DEFAULT TRUE,
    notify_project_updates BOOLEAN NOT NULL DEFAULT TRUE,
    notify_incoming_messages BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notification_preferences_select_own ON public.notification_preferences;
CREATE POLICY notification_preferences_select_own
    ON public.notification_preferences
    FOR SELECT
    USING (user_id = auth.uid());

DROP POLICY IF EXISTS notification_preferences_insert_own ON public.notification_preferences;
CREATE POLICY notification_preferences_insert_own
    ON public.notification_preferences
    FOR INSERT
    WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS notification_preferences_update_own ON public.notification_preferences;
CREATE POLICY notification_preferences_update_own
    ON public.notification_preferences
    FOR UPDATE
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

DROP TRIGGER IF EXISTS trg_notification_preferences_updated_at ON public.notification_preferences;
CREATE TRIGGER trg_notification_preferences_updated_at
    BEFORE UPDATE ON public.notification_preferences
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 2. Voice Extracted Facts (separate from original recording & transcription; always unconfirmed by default)
CREATE TABLE IF NOT EXISTS public.voice_extracted_facts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    voice_transcript_id UUID REFERENCES public.voice_transcripts(id) ON DELETE CASCADE,
    voice_message_id UUID REFERENCES public.voice_messages(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    author_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    fact_category TEXT NOT NULL CHECK (
        fact_category IN (
            'requirement',
            'design_preference',
            'deadline',
            'budget',
            'change_request',
            'question',
            'action_item'
        )
    ),
    fact_text TEXT NOT NULL,
    source_channel TEXT NOT NULL DEFAULT 'voice_message',
    is_ai_generated BOOLEAN NOT NULL DEFAULT TRUE,
    confirmation_status TEXT NOT NULL DEFAULT 'unconfirmed' CHECK (
        confirmation_status IN ('unconfirmed', 'confirmed', 'rejected')
    ),
    confirmed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    confirmed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_voice_extracted_facts_project
    ON public.voice_extracted_facts (project_id, created_at DESC);

ALTER TABLE public.voice_extracted_facts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS voice_extracted_facts_select_member ON public.voice_extracted_facts;
CREATE POLICY voice_extracted_facts_select_member
    ON public.voice_extracted_facts
    FOR SELECT
    USING (public.has_project_access(project_id, auth.uid()));

DROP POLICY IF EXISTS voice_extracted_facts_insert_member ON public.voice_extracted_facts;
CREATE POLICY voice_extracted_facts_insert_member
    ON public.voice_extracted_facts
    FOR INSERT
    WITH CHECK (
        public.has_project_access(project_id, auth.uid())
        AND author_user_id = auth.uid()
        AND confirmation_status = 'unconfirmed'
    );

DROP POLICY IF EXISTS voice_extracted_facts_update_owner ON public.voice_extracted_facts;
CREATE POLICY voice_extracted_facts_update_owner
    ON public.voice_extracted_facts
    FOR UPDATE
    USING (public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));

DROP TRIGGER IF EXISTS trg_voice_extracted_facts_updated_at ON public.voice_extracted_facts;
CREATE TRIGGER trg_voice_extracted_facts_updated_at
    BEFORE UPDATE ON public.voice_extracted_facts
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 3. Deduplicate external webhook events by (channel, external_event_id)
CREATE UNIQUE INDEX IF NOT EXISTS uq_external_message_events_channel_event_id
    ON public.external_message_events (channel, external_event_id)
    WHERE external_event_id IS NOT NULL;

-- 4. Allow authorized project members (owner + accepted freelancer) to play project voice messages
DROP POLICY IF EXISTS voice_messages_select_scoped ON public.voice_messages;
CREATE POLICY voice_messages_select_scoped
    ON public.voice_messages
    FOR SELECT
    USING (public.has_project_access(project_id, auth.uid()));
