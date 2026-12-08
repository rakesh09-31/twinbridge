-- =============================================================================
-- TwinBridge AI — Migration 017: My Network Stories (Instagram/WhatsApp Status)
-- Additive migration 017 (preserves migrations 001–016)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.network_stories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    caption TEXT NOT NULL DEFAULT '',
    media_path TEXT,
    media_type TEXT NOT NULL DEFAULT 'text' CHECK (media_type IN ('text', 'image', 'video')),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.network_story_views (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    story_id UUID NOT NULL REFERENCES public.network_stories(id) ON DELETE CASCADE,
    viewer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (story_id, viewer_id)
);

CREATE INDEX IF NOT EXISTS idx_network_stories_author_expires
    ON public.network_stories (author_id, expires_at DESC);
CREATE INDEX IF NOT EXISTS idx_network_story_views_viewer
    ON public.network_story_views (viewer_id, story_id);

ALTER TABLE public.network_stories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.network_story_views ENABLE ROW LEVEL SECURITY;

-- Owner or connected project participants can view active stories
DROP POLICY IF EXISTS network_stories_select_connected ON public.network_stories;
CREATE POLICY network_stories_select_connected
    ON public.network_stories FOR SELECT
    USING (
        author_id = auth.uid()
        OR EXISTS (
            SELECT 1
            FROM public.projects p
            JOIN public.project_members pm ON pm.project_id = p.id
            WHERE pm.invitation_status = 'accepted'
              AND (
                (p.client_id = auth.uid() AND pm.user_id = author_id)
                OR (pm.user_id = auth.uid() AND p.client_id = author_id)
              )
        )
    );

DROP POLICY IF EXISTS network_stories_insert_owner ON public.network_stories;
CREATE POLICY network_stories_insert_owner
    ON public.network_stories FOR INSERT
    WITH CHECK (author_id = auth.uid());

DROP POLICY IF EXISTS network_stories_delete_owner ON public.network_stories;
CREATE POLICY network_stories_delete_owner
    ON public.network_stories FOR DELETE
    USING (author_id = auth.uid());

DROP POLICY IF EXISTS network_story_views_select_own ON public.network_story_views;
CREATE POLICY network_story_views_select_own
    ON public.network_story_views FOR SELECT
    USING (viewer_id = auth.uid());

DROP POLICY IF EXISTS network_story_views_insert_own ON public.network_story_views;
CREATE POLICY network_story_views_insert_own
    ON public.network_story_views FOR INSERT
    WITH CHECK (viewer_id = auth.uid());

INSERT INTO storage.buckets (id, name, public)
VALUES ('network-stories', 'network-stories', FALSE)
ON CONFLICT (id) DO NOTHING;
