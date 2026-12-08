-- TwinBridge AI — Migration 014: Phase 9 Autonomy, Approval, and Synchronization Engine
-- Additive migration preserving 001-013 without modifying existing migrations.

-- 1. Project Autonomy Settings (defaults to Level 1 = Draft)
CREATE TABLE IF NOT EXISTS public.project_autonomy_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL UNIQUE REFERENCES public.projects(id) ON DELETE CASCADE,
    autonomy_level INTEGER NOT NULL DEFAULT 1 CHECK (autonomy_level IN (0, 1, 2, 3)),
    allowed_automated_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
    configured_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_autonomy_project
    ON public.project_autonomy_settings (project_id);

ALTER TABLE public.project_autonomy_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_autonomy_select_participant ON public.project_autonomy_settings;
CREATE POLICY project_autonomy_select_participant
    ON public.project_autonomy_settings
    FOR SELECT
    USING (public.is_authorized_project_participant(project_id, auth.uid()));

DROP POLICY IF EXISTS project_autonomy_write_owner ON public.project_autonomy_settings;
CREATE POLICY project_autonomy_write_owner
    ON public.project_autonomy_settings
    FOR ALL
    USING (public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));

DROP TRIGGER IF EXISTS trg_project_autonomy_updated_at ON public.project_autonomy_settings;
CREATE TRIGGER trg_project_autonomy_updated_at
    BEFORE UPDATE ON public.project_autonomy_settings
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 2. Unified Central Approval Proposals
CREATE TABLE IF NOT EXISTS public.project_proposals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(trim(title)) >= 2),
    description TEXT NOT NULL CHECK (char_length(trim(description)) >= 1),
    category TEXT NOT NULL CHECK (
        category IN (
            'project_requirement',
            'scope_change',
            'budget_change',
            'deadline_change',
            'design_proposal',
            'technical_proposal',
            'milestone_change',
            'project_deliverable',
            'ai_recommendation'
        )
    ),
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_by_identity TEXT NOT NULL,
    supporting_info JSONB NOT NULL DEFAULT '{}'::jsonb,
    previous_value JSONB,
    proposed_value JSONB,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (
        approval_status IN ('draft', 'pending', 'approved', 'rejected', 'changes_requested', 'cancelled')
    ),
    required_approver TEXT NOT NULL DEFAULT 'client' CHECK (required_approver IN ('client', 'freelancer', 'both')),
    reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    review_comments TEXT,
    source_dual_agent_proposal_id UUID REFERENCES public.dual_agent_proposals(id) ON DELETE SET NULL,
    idempotency_key TEXT UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_project_proposals_human_review CHECK (
        approval_status NOT IN ('approved', 'rejected', 'changes_requested') OR reviewed_by IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_project_proposals_project_status
    ON public.project_proposals (project_id, approval_status, created_at DESC);

ALTER TABLE public.project_proposals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_proposals_participant_all ON public.project_proposals;
CREATE POLICY project_proposals_participant_all
    ON public.project_proposals
    FOR ALL
    USING (public.is_authorized_project_participant(project_id, auth.uid()))
    WITH CHECK (public.is_authorized_project_participant(project_id, auth.uid()));

DROP TRIGGER IF EXISTS trg_project_proposals_updated_at ON public.project_proposals;
CREATE TRIGGER trg_project_proposals_updated_at
    BEFORE UPDATE ON public.project_proposals
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 3. Append-Only Versioned Project Decision History
CREATE TABLE IF NOT EXISTS public.project_decision_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    proposal_id UUID REFERENCES public.project_proposals(id) ON DELETE SET NULL,
    entity_type TEXT NOT NULL,
    entity_id UUID,
    version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number >= 1),
    previous_value JSONB,
    proposed_value JSONB,
    final_approved_value JSONB NOT NULL,
    responsible_actor TEXT NOT NULL,
    approved_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_decision_versions_project
    ON public.project_decision_versions (project_id, created_at DESC);

ALTER TABLE public.project_decision_versions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_decision_versions_select ON public.project_decision_versions;
CREATE POLICY project_decision_versions_select
    ON public.project_decision_versions
    FOR SELECT
    USING (public.is_authorized_project_participant(project_id, auth.uid()));

DROP POLICY IF EXISTS project_decision_versions_insert ON public.project_decision_versions;
CREATE POLICY project_decision_versions_insert
    ON public.project_decision_versions
    FOR INSERT
    WITH CHECK (
        approved_by = auth.uid()
        AND public.is_authorized_project_participant(project_id, auth.uid())
    );

-- 4. Project Synchronization State
CREATE TABLE IF NOT EXISTS public.project_sync_states (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL UNIQUE REFERENCES public.projects(id) ON DELETE CASCADE,
    client_ai_status TEXT NOT NULL DEFAULT 'idle',
    freelancer_ai_status TEXT NOT NULL DEFAULT 'idle',
    dual_agent_status TEXT NOT NULL DEFAULT 'idle',
    sync_status TEXT NOT NULL DEFAULT 'synced' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed')),
    last_synced_at TIMESTAMPTZ,
    last_idempotency_key TEXT,
    pending_items JSONB NOT NULL DEFAULT '[]'::jsonb,
    sync_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.project_sync_states ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_sync_states_participant_all ON public.project_sync_states;
CREATE POLICY project_sync_states_participant_all
    ON public.project_sync_states
    FOR ALL
    USING (public.is_authorized_project_participant(project_id, auth.uid()))
    WITH CHECK (public.is_authorized_project_participant(project_id, auth.uid()));

DROP TRIGGER IF EXISTS trg_project_sync_states_updated_at ON public.project_sync_states;
CREATE TRIGGER trg_project_sync_states_updated_at
    BEFORE UPDATE ON public.project_sync_states
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 5. Immutable Autonomous Action Audit Log
CREATE TABLE IF NOT EXISTS public.ai_action_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    agent_identity TEXT NOT NULL CHECK (
        agent_identity IN ('client_ai_twin', 'freelancer_ai_assistant', 'dual_agent_engine', 'sync_engine')
    ),
    action_category TEXT NOT NULL,
    action_description TEXT NOT NULL,
    triggering_event TEXT NOT NULL,
    input_reference_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    output_reference_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    autonomy_level INTEGER NOT NULL CHECK (autonomy_level IN (0, 1, 2, 3)),
    authorization_source TEXT NOT NULL,
    approval_status TEXT NOT NULL DEFAULT 'not_required',
    execution_status TEXT NOT NULL CHECK (execution_status IN ('executed', 'blocked', 'pending_approval', 'failed')),
    error_details TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_action_audit_logs_project
    ON public.ai_action_audit_logs (project_id, created_at DESC);

ALTER TABLE public.ai_action_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_action_audit_logs_select ON public.ai_action_audit_logs;
CREATE POLICY ai_action_audit_logs_select
    ON public.ai_action_audit_logs
    FOR SELECT
    USING (public.is_authorized_project_participant(project_id, auth.uid()));

DROP POLICY IF EXISTS ai_action_audit_logs_insert ON public.ai_action_audit_logs;
CREATE POLICY ai_action_audit_logs_insert
    ON public.ai_action_audit_logs
    FOR INSERT
    WITH CHECK (public.is_authorized_project_participant(project_id, auth.uid()));
