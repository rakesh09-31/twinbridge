-- =============================================================================
-- TwinBridge AI — Phase 10: Intelligent Solution Discovery Engine
-- Additive migration 015 (preserves migrations 001–014)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.discovery_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    initiated_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    initiated_by_role TEXT NOT NULL CHECK (initiated_by_role IN ('client', 'freelancer')),
    problem_statement TEXT NOT NULL,
    selected_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
    generated_queries JSONB NOT NULL DEFAULT '[]'::jsonb,
    search_provider TEXT NOT NULL DEFAULT 'ai_only',
    is_live_web_verified BOOLEAN NOT NULL DEFAULT FALSE,
    provider_status TEXT NOT NULL DEFAULT 'unconfigured',
    summary TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'completed', 'partial', 'failed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.discovery_search_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.discovery_sessions(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    category TEXT NOT NULL CHECK (
        category IN (
            'similar_websites',
            'ui_ux_design',
            'dev_tools_platforms',
            'frontend_backend_tech',
            'ai_models_tools',
            'apis_integrations',
            'open_source',
            'implementation_architecture',
            'competitors_market'
        )
    ),
    title TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '',
    domain TEXT NOT NULL DEFAULT '',
    snippet TEXT NOT NULL DEFAULT '',
    source_provider TEXT NOT NULL DEFAULT 'ai_only',
    is_live_web_verified BOOLEAN NOT NULL DEFAULT FALSE,
    relevance_score NUMERIC(4,3) NOT NULL DEFAULT 0.500,
    why_relevant TEXT NOT NULL DEFAULT '',
    pros JSONB NOT NULL DEFAULT '[]'::jsonb,
    cons JSONB NOT NULL DEFAULT '[]'::jsonb,
    complexity_level TEXT NOT NULL DEFAULT 'medium' CHECK (complexity_level IN ('low', 'medium', 'high')),
    estimated_effort TEXT NOT NULL DEFAULT '',
    dependencies JSONB NOT NULL DEFAULT '[]'::jsonb,
    ai_analysis JSONB NOT NULL DEFAULT '{}'::jsonb,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.discovery_recommendations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.discovery_sessions(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    recommended_stack JSONB NOT NULL DEFAULT '[]'::jsonb,
    tradeoffs TEXT NOT NULL DEFAULT '',
    is_live_web_verified BOOLEAN NOT NULL DEFAULT FALSE,
    confidence NUMERIC(4,3) NOT NULL DEFAULT 0.700,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.discovery_bookmarks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    result_id UUID NOT NULL REFERENCES public.discovery_search_results(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, result_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.discovery_shared_references (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    result_id UUID NOT NULL REFERENCES public.discovery_search_results(id) ON DELETE CASCADE,
    shared_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    shared_by_role TEXT NOT NULL CHECK (shared_by_role IN ('client', 'freelancer')),
    target_channel TEXT NOT NULL DEFAULT 'dual_agent' CHECK (target_channel IN ('project_chat', 'dual_agent', 'proposal')),
    note TEXT NOT NULL DEFAULT '',
    proposal_id UUID NULL REFERENCES public.project_proposals(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_discovery_sessions_project_created
    ON public.discovery_sessions (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_results_session
    ON public.discovery_search_results (session_id);
CREATE INDEX IF NOT EXISTS idx_discovery_results_project_category
    ON public.discovery_search_results (project_id, category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_recommendations_session
    ON public.discovery_recommendations (session_id);
CREATE INDEX IF NOT EXISTS idx_discovery_bookmarks_project_user
    ON public.discovery_bookmarks (project_id, user_id);
CREATE INDEX IF NOT EXISTS idx_discovery_shared_project_created
    ON public.discovery_shared_references (project_id, created_at DESC);

-- Row Level Security
ALTER TABLE public.discovery_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_search_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_shared_references ENABLE ROW LEVEL SECURITY;

-- discovery_sessions policies
CREATE POLICY discovery_sessions_select_participant
    ON public.discovery_sessions FOR SELECT
    USING (public.is_authorized_project_participant(project_id, auth.uid()));

CREATE POLICY discovery_sessions_insert_participant
    ON public.discovery_sessions FOR INSERT
    WITH CHECK (
        initiated_by = auth.uid()
        AND public.is_authorized_project_participant(project_id, auth.uid())
    );

-- discovery_search_results policies
CREATE POLICY discovery_results_select_participant
    ON public.discovery_search_results FOR SELECT
    USING (public.is_authorized_project_participant(project_id, auth.uid()));

CREATE POLICY discovery_results_insert_participant
    ON public.discovery_search_results FOR INSERT
    WITH CHECK (public.is_authorized_project_participant(project_id, auth.uid()));

CREATE POLICY discovery_results_update_participant
    ON public.discovery_search_results FOR UPDATE
    USING (public.is_authorized_project_participant(project_id, auth.uid()))
    WITH CHECK (public.is_authorized_project_participant(project_id, auth.uid()));

-- discovery_recommendations policies
CREATE POLICY discovery_recommendations_select_participant
    ON public.discovery_recommendations FOR SELECT
    USING (public.is_authorized_project_participant(project_id, auth.uid()));

CREATE POLICY discovery_recommendations_insert_participant
    ON public.discovery_recommendations FOR INSERT
    WITH CHECK (public.is_authorized_project_participant(project_id, auth.uid()));

-- discovery_bookmarks policies
CREATE POLICY discovery_bookmarks_select_participant
    ON public.discovery_bookmarks FOR SELECT
    USING (public.is_authorized_project_participant(project_id, auth.uid()));

CREATE POLICY discovery_bookmarks_insert_owner
    ON public.discovery_bookmarks FOR INSERT
    WITH CHECK (
        user_id = auth.uid()
        AND public.is_authorized_project_participant(project_id, auth.uid())
    );

CREATE POLICY discovery_bookmarks_delete_owner
    ON public.discovery_bookmarks FOR DELETE
    USING (
        user_id = auth.uid()
        AND public.is_authorized_project_participant(project_id, auth.uid())
    );

-- discovery_shared_references policies
CREATE POLICY discovery_shared_select_participant
    ON public.discovery_shared_references FOR SELECT
    USING (public.is_authorized_project_participant(project_id, auth.uid()));

CREATE POLICY discovery_shared_insert_participant
    ON public.discovery_shared_references FOR INSERT
    WITH CHECK (
        shared_by = auth.uid()
        AND public.is_authorized_project_participant(project_id, auth.uid())
    );
