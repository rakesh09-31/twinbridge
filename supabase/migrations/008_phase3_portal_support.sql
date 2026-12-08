-- TwinBridge AI — Migration 008: Phase 3 Portal Support (Public/Invited Project Discovery & Freelancer Portfolio)
-- Non-destructive additive migration: preserves migrations 001–007, existing data, triggers, RLS isolation, and private buckets.
-- Execute via Supabase SQL Editor or Supabase CLI AFTER 007_twinbridge_security_hardening.sql.

-- ============================================================================
-- 1. Safe RLS helper for pending project invitations (invited user sees basic project details)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_invited_project_member(p_project_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT (
        (auth.uid() IS NOT NULL AND p_user_id = auth.uid())
        OR COALESCE(auth.role(), '') = 'service_role'
        OR (
            COALESCE(auth.role(), '') = ''
            AND session_user IN ('postgres', 'supabase_admin', 'supabase_auth_admin')
        )
    )
    AND EXISTS (
        SELECT 1
        FROM public.project_members pm
        WHERE pm.project_id = p_project_id
          AND pm.user_id = p_user_id
          AND pm.invitation_status = 'invited'
    );
$$;

REVOKE ALL ON FUNCTION public.is_invited_project_member(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_invited_project_member(UUID, UUID) TO authenticated, service_role;

-- Extend projects SELECT policy cleanly:
-- - Private projects (visibility = 'private') remain strictly restricted to owning client or accepted members.
-- - Invited projects (visibility = 'invited') are readable by owning client, accepted members, or the specifically invited user.
-- - Public discovery projects (visibility = 'public') are readable by authenticated users in Explore Projects.
DROP POLICY IF EXISTS projects_select_authorized ON public.projects;
CREATE POLICY projects_select_authorized ON public.projects
    FOR SELECT TO authenticated
    USING (
        client_id = auth.uid()
        OR visibility = 'public'
        OR public.is_project_member(id, auth.uid())
        OR public.is_invited_project_member(id, auth.uid())
    );

-- ============================================================================
-- 2. Allow freelancers to update skill_level on their own freelancer_skills rows
-- ============================================================================
DROP POLICY IF EXISTS freelancer_skills_update_own ON public.freelancer_skills;
CREATE POLICY freelancer_skills_update_own ON public.freelancer_skills
    FOR UPDATE TO authenticated
    USING (freelancer_id = auth.uid())
    WITH CHECK (freelancer_id = auth.uid());

-- ============================================================================
-- 3. Freelancer Portfolio metadata table (paired with private portfolio-media bucket)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.freelancer_portfolio (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    freelancer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(trim(title)) >= 2),
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'general',
    project_url TEXT,
    skills_used TEXT[] NOT NULL DEFAULT '{}',
    media_path TEXT,
    media_mime_type TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_freelancer_portfolio_freelancer_id
    ON public.freelancer_portfolio(freelancer_id);

DROP TRIGGER IF EXISTS trg_freelancer_portfolio_updated_at ON public.freelancer_portfolio;
CREATE TRIGGER trg_freelancer_portfolio_updated_at
    BEFORE UPDATE ON public.freelancer_portfolio
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.freelancer_portfolio ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS freelancer_portfolio_select_own ON public.freelancer_portfolio;
CREATE POLICY freelancer_portfolio_select_own ON public.freelancer_portfolio
    FOR SELECT TO authenticated
    USING (freelancer_id = auth.uid());

DROP POLICY IF EXISTS freelancer_portfolio_insert_own ON public.freelancer_portfolio;
CREATE POLICY freelancer_portfolio_insert_own ON public.freelancer_portfolio
    FOR INSERT TO authenticated
    WITH CHECK (
        freelancer_id = auth.uid()
        AND EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = auth.uid() AND p.role = 'freelancer'
        )
    );

DROP POLICY IF EXISTS freelancer_portfolio_update_own ON public.freelancer_portfolio;
CREATE POLICY freelancer_portfolio_update_own ON public.freelancer_portfolio
    FOR UPDATE TO authenticated
    USING (freelancer_id = auth.uid())
    WITH CHECK (freelancer_id = auth.uid());

DROP POLICY IF EXISTS freelancer_portfolio_delete_own ON public.freelancer_portfolio;
CREATE POLICY freelancer_portfolio_delete_own ON public.freelancer_portfolio
    FOR DELETE TO authenticated
    USING (freelancer_id = auth.uid());
