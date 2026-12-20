-- =============================================================================
-- TwinBridge AI — Migration 021: Story Highlights (Owner-Scoped)
-- Additive migration 021 (preserves migrations 001–020)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.story_highlights (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 60),
    cover_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.story_highlight_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    highlight_id UUID NOT NULL REFERENCES public.story_highlights(id) ON DELETE CASCADE,
    story_id UUID REFERENCES public.network_stories(id) ON DELETE SET NULL,
    caption TEXT NOT NULL DEFAULT '',
    media_path TEXT,
    media_type TEXT NOT NULL DEFAULT 'text' CHECK (media_type IN ('text', 'image', 'video')),
    original_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_story_highlights_owner
    ON public.story_highlights (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_story_highlight_items_highlight
    ON public.story_highlight_items (highlight_id, original_created_at ASC);
CREATE INDEX IF NOT EXISTS idx_story_highlight_items_media_path
    ON public.story_highlight_items (media_path)
    WHERE media_path IS NOT NULL;

ALTER TABLE public.story_highlights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.story_highlight_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS story_highlights_select_owner ON public.story_highlights;
CREATE POLICY story_highlights_select_owner
    ON public.story_highlights FOR SELECT
    USING (owner_id = auth.uid());

DROP POLICY IF EXISTS story_highlights_insert_owner ON public.story_highlights;
CREATE POLICY story_highlights_insert_owner
    ON public.story_highlights FOR INSERT
    WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS story_highlights_update_owner ON public.story_highlights;
CREATE POLICY story_highlights_update_owner
    ON public.story_highlights FOR UPDATE
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS story_highlights_delete_owner ON public.story_highlights;
CREATE POLICY story_highlights_delete_owner
    ON public.story_highlights FOR DELETE
    USING (owner_id = auth.uid());

DROP POLICY IF EXISTS story_highlight_items_select_owner ON public.story_highlight_items;
CREATE POLICY story_highlight_items_select_owner
    ON public.story_highlight_items FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.story_highlights h
            WHERE h.id = highlight_id AND h.owner_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS story_highlight_items_insert_owner ON public.story_highlight_items;
CREATE POLICY story_highlight_items_insert_owner
    ON public.story_highlight_items FOR INSERT
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.story_highlights h
            WHERE h.id = highlight_id AND h.owner_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS story_highlight_items_delete_owner ON public.story_highlight_items;
CREATE POLICY story_highlight_items_delete_owner
    ON public.story_highlight_items FOR DELETE
    USING (
        EXISTS (
            SELECT 1 FROM public.story_highlights h
            WHERE h.id = highlight_id AND h.owner_id = auth.uid()
        )
    );
