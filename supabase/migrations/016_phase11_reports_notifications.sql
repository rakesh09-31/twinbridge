-- =============================================================================
-- TwinBridge AI — Phase 11: Reports, Notifications & Complete System Testing
-- Additive migration 016 (preserves migrations 001–015)
-- =============================================================================

-- 1. Extend public.notifications additively for categories, deep links, archiving & idempotency
ALTER TABLE public.notifications
    ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'project'
        CHECK (category IN ('project', 'communication', 'approval', 'ai', 'report')),
    ADD COLUMN IF NOT EXISTS entity_type TEXT,
    ADD COLUMN IF NOT EXISTS entity_id TEXT,
    ADD COLUMN IF NOT EXISTS action_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
    ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_user_idempotency
    ON public.notifications (user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_user_category_created
    ON public.notifications (user_id, category, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notifications_select_own ON public.notifications;
CREATE POLICY notifications_select_own
    ON public.notifications FOR SELECT
    USING (user_id = auth.uid());

DROP POLICY IF EXISTS notifications_update_own ON public.notifications;
CREATE POLICY notifications_update_own
    ON public.notifications FOR UPDATE
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS notifications_delete_own ON public.notifications;
CREATE POLICY notifications_delete_own
    ON public.notifications FOR DELETE
    USING (user_id = auth.uid());

-- Enable Realtime on public.notifications safely
DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN undefined_object THEN NULL;
END $$;

-- 2. Extend public.notification_preferences additively
ALTER TABLE public.notification_preferences
    ADD COLUMN IF NOT EXISTS notify_approvals BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS notify_ai_updates BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS notify_reports BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS notify_milestones BOOLEAN NOT NULL DEFAULT TRUE;

-- 3. Extend public.project_reports additively for typed PDF reports
ALTER TABLE public.project_reports
    ADD COLUMN IF NOT EXISTS report_type TEXT NOT NULL DEFAULT 'complete_project'
        CHECK (
            report_type IN (
                'complete_project',
                'project_progress',
                'requirements',
                'communication_summary',
                'ai_activity',
                'approval_decision',
                'project_completion'
            )
        ),
    ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS storage_bucket TEXT NOT NULL DEFAULT 'project-reports';

ALTER TABLE public.project_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_reports_select_participant ON public.project_reports;
CREATE POLICY project_reports_select_participant
    ON public.project_reports FOR SELECT
    USING (public.is_authorized_project_participant(project_id, auth.uid()));

DROP POLICY IF EXISTS project_reports_insert_participant ON public.project_reports;
CREATE POLICY project_reports_insert_participant
    ON public.project_reports FOR INSERT
    WITH CHECK (public.is_authorized_project_participant(project_id, auth.uid()));

-- 4. Centralized notification events & external delivery logs
CREATE TABLE IF NOT EXISTS public.notification_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'project'
        CHECK (category IN ('project', 'communication', 'approval', 'ai', 'report')),
    project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
    recipient_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    entity_type TEXT,
    entity_id TEXT,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    idempotency_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (recipient_user_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS public.notification_delivery_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID REFERENCES public.notification_events(id) ON DELETE CASCADE,
    notification_id UUID REFERENCES public.notifications(id) ON DELETE SET NULL,
    recipient_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    channel TEXT NOT NULL CHECK (channel IN ('in_app', 'email', 'whatsapp')),
    provider TEXT NOT NULL DEFAULT 'internal',
    delivery_status TEXT NOT NULL CHECK (
        delivery_status IN ('sent', 'skipped_disabled', 'skipped_unconfigured', 'failed', 'duplicate')
    ),
    attempt_count INTEGER NOT NULL DEFAULT 1,
    error_message TEXT,
    idempotency_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (recipient_user_id, channel, idempotency_key)
);

ALTER TABLE public.notification_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_delivery_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY notification_events_select_own
    ON public.notification_events FOR SELECT
    USING (recipient_user_id = auth.uid());

CREATE POLICY notification_delivery_logs_select_own
    ON public.notification_delivery_logs FOR SELECT
    USING (recipient_user_id = auth.uid());

-- 5. Private storage bucket for generated PDF reports
INSERT INTO storage.buckets (id, name, public)
VALUES ('project-reports', 'project-reports', FALSE)
ON CONFLICT (id) DO NOTHING;
