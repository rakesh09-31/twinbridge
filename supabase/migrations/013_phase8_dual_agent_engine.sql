-- TwinBridge AI — Migration 013: Phase 8 Dual-Agent Communication Engine
-- Additive migration preserving 001-012 without modifying existing migrations.

-- Helper: verify user is either the project owner (client) or an accepted freelancer on the project.
CREATE OR REPLACE FUNCTION public.is_authorized_project_participant(p_project_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT public.is_project_owner(p_project_id, p_user_id)
        OR public.is_accepted_freelancer(p_project_id, p_user_id);
$$;

REVOKE ALL ON FUNCTION public.is_authorized_project_participant(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_authorized_project_participant(UUID, UUID) TO authenticated;

-- 1. Dual-Agent Conversations (one coordination session per authorized project)
CREATE TABLE IF NOT EXISTS public.dual_agent_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL UNIQUE REFERENCES public.projects(id) ON DELETE CASCADE,
    started_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (
        status IN (
            'active',
            'awaiting_clarification',
            'awaiting_human_approval',
            'completed',
            'halted_limit',
            'error'
        )
    ),
    exchange_count INTEGER NOT NULL DEFAULT 0 CHECK (exchange_count >= 0),
    model_call_count INTEGER NOT NULL DEFAULT 0 CHECK (model_call_count >= 0),
    last_summary TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dual_agent_conversations_project
    ON public.dual_agent_conversations (project_id, updated_at DESC);

ALTER TABLE public.dual_agent_conversations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dual_agent_conversations_participant_all ON public.dual_agent_conversations;
CREATE POLICY dual_agent_conversations_participant_all
    ON public.dual_agent_conversations
    FOR ALL
    USING (public.is_authorized_project_participant(project_id, auth.uid()))
    WITH CHECK (public.is_authorized_project_participant(project_id, auth.uid()));

DROP TRIGGER IF EXISTS trg_dual_agent_conversations_updated_at ON public.dual_agent_conversations;
CREATE TRIGGER trg_dual_agent_conversations_updated_at
    BEFORE UPDATE ON public.dual_agent_conversations
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 2. Dual-Agent Structured Messages
CREATE TABLE IF NOT EXISTS public.dual_agent_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL REFERENCES public.dual_agent_conversations(id) ON DELETE CASCADE,
    sender_agent TEXT NOT NULL CHECK (sender_agent IN ('client_ai_twin', 'freelancer_ai_assistant', 'system')),
    receiver_agent TEXT NOT NULL CHECK (
        receiver_agent IN ('client_ai_twin', 'freelancer_ai_assistant', 'human_client', 'human_freelancer', 'both')
    ),
    message_type TEXT NOT NULL CHECK (
        message_type IN (
            'project_context',
            'requirement_clarification',
            'technical_question',
            'technical_proposal',
            'requirement_response',
            'feasibility_analysis',
            'risk_alert',
            'missing_information',
            'conflict_detection',
            'progress_summary',
            'clarification_request',
            'agent_summary'
        )
    ),
    message_content TEXT NOT NULL CHECK (char_length(trim(message_content)) >= 1),
    intent TEXT NOT NULL DEFAULT 'coordination',
    confidence DOUBLE PRECISION NOT NULL DEFAULT 0.5 CHECK (confidence >= 0.0 AND confidence <= 1.0),
    supporting_fact_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    related_requirement_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    related_decision_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    missing_information JSONB NOT NULL DEFAULT '[]'::jsonb,
    clarification_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
    technical_recommendations JSONB NOT NULL DEFAULT '[]'::jsonb,
    detected_conflicts JSONB NOT NULL DEFAULT '[]'::jsonb,
    approval_required BOOLEAN NOT NULL DEFAULT FALSE,
    approval_status TEXT NOT NULL DEFAULT 'draft' CHECK (
        approval_status IN ('draft', 'pending_review', 'approved', 'rejected', 'needs_clarification', 'superseded')
    ),
    content_hash TEXT,
    triggered_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    model_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dual_agent_messages_conv
    ON public.dual_agent_messages (conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_dual_agent_messages_project
    ON public.dual_agent_messages (project_id, created_at DESC);

ALTER TABLE public.dual_agent_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dual_agent_messages_participant_all ON public.dual_agent_messages;
CREATE POLICY dual_agent_messages_participant_all
    ON public.dual_agent_messages
    FOR ALL
    USING (public.is_authorized_project_participant(project_id, auth.uid()))
    WITH CHECK (public.is_authorized_project_participant(project_id, auth.uid()));

-- 3. Dual-Agent Project Conflicts
CREATE TABLE IF NOT EXISTS public.dual_agent_conflicts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    conversation_id UUID REFERENCES public.dual_agent_conversations(id) ON DELETE SET NULL,
    conflict_category TEXT NOT NULL CHECK (
        conflict_category IN (
            'technical_infeasibility',
            'deadline_mismatch',
            'tech_constraint_mismatch',
            'requirement_contradiction',
            'missing_assets_or_info',
            'scope_conflict'
        )
    ),
    description TEXT NOT NULL CHECK (char_length(trim(description)) >= 1),
    related_entity_id UUID,
    related_entity_label TEXT,
    client_ai_position TEXT NOT NULL DEFAULT '',
    freelancer_ai_position TEXT NOT NULL DEFAULT '',
    severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
    suggested_resolution TEXT NOT NULL DEFAULT '',
    resolution_status TEXT NOT NULL DEFAULT 'open' CHECK (
        resolution_status IN ('open', 'awaiting_client', 'awaiting_freelancer', 'resolved', 'rejected', 'escalated')
    ),
    human_decision TEXT,
    decided_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    decided_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_dual_agent_conflicts_human_resolution CHECK (
        resolution_status NOT IN ('resolved', 'rejected') OR decided_by IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_dual_agent_conflicts_project
    ON public.dual_agent_conflicts (project_id, resolution_status, created_at DESC);

ALTER TABLE public.dual_agent_conflicts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dual_agent_conflicts_participant_all ON public.dual_agent_conflicts;
CREATE POLICY dual_agent_conflicts_participant_all
    ON public.dual_agent_conflicts
    FOR ALL
    USING (public.is_authorized_project_participant(project_id, auth.uid()))
    WITH CHECK (public.is_authorized_project_participant(project_id, auth.uid()));

DROP TRIGGER IF EXISTS trg_dual_agent_conflicts_updated_at ON public.dual_agent_conflicts;
CREATE TRIGGER trg_dual_agent_conflicts_updated_at
    BEFORE UPDATE ON public.dual_agent_conflicts
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 4. Dual-Agent Proposals & Clarification Requests Requiring Explicit Human Review
CREATE TABLE IF NOT EXISTS public.dual_agent_proposals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    conversation_id UUID REFERENCES public.dual_agent_conversations(id) ON DELETE SET NULL,
    source_message_id UUID REFERENCES public.dual_agent_messages(id) ON DELETE SET NULL,
    proposed_by_agent TEXT NOT NULL CHECK (proposed_by_agent IN ('client_ai_twin', 'freelancer_ai_assistant')),
    proposal_type TEXT NOT NULL CHECK (
        proposal_type IN (
            'technical_proposal',
            'clarification_request',
            'requirement_update',
            'timeline_adjustment',
            'architecture_recommendation',
            'conflict_resolution'
        )
    ),
    title TEXT NOT NULL CHECK (char_length(trim(title)) >= 2),
    details TEXT NOT NULL CHECK (char_length(trim(details)) >= 1),
    reasoning_summary TEXT NOT NULL DEFAULT '',
    supporting_fact_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    required_reviewer_role TEXT NOT NULL DEFAULT 'client' CHECK (required_reviewer_role IN ('client', 'freelancer', 'both')),
    approval_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (
        approval_status IN ('draft', 'pending_review', 'approved', 'rejected', 'needs_clarification', 'superseded')
    ),
    reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    review_note TEXT,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_dual_agent_proposals_human_review CHECK (
        approval_status NOT IN ('approved', 'rejected') OR reviewed_by IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_dual_agent_proposals_project
    ON public.dual_agent_proposals (project_id, approval_status, created_at DESC);

ALTER TABLE public.dual_agent_proposals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dual_agent_proposals_participant_all ON public.dual_agent_proposals;
CREATE POLICY dual_agent_proposals_participant_all
    ON public.dual_agent_proposals
    FOR ALL
    USING (public.is_authorized_project_participant(project_id, auth.uid()))
    WITH CHECK (public.is_authorized_project_participant(project_id, auth.uid()));

DROP TRIGGER IF EXISTS trg_dual_agent_proposals_updated_at ON public.dual_agent_proposals;
CREATE TRIGGER trg_dual_agent_proposals_updated_at
    BEFORE UPDATE ON public.dual_agent_proposals
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();
