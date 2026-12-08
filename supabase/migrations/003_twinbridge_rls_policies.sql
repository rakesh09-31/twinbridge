-- TwinBridge AI — Fresh Database Setup (Step 3 of 3): Non-Recursive RLS Policies
-- Execute in Supabase Dashboard -> SQL Editor AFTER 002_twinbridge_triggers.sql.

-- Non-recursive SECURITY DEFINER authorization helpers
CREATE OR REPLACE FUNCTION public.is_project_owner(p_project_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.projects p
        WHERE p.id = p_project_id
          AND p.client_id = p_user_id
    );
$$;

CREATE OR REPLACE FUNCTION public.is_project_member(p_project_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.project_members pm
        WHERE pm.project_id = p_project_id
          AND pm.user_id = p_user_id
          AND pm.status = 'accepted'
    );
$$;

CREATE OR REPLACE FUNCTION public.is_accepted_freelancer(p_project_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.project_members pm
        WHERE pm.project_id = p_project_id
          AND pm.user_id = p_user_id
          AND pm.member_role = 'freelancer'
          AND pm.status = 'accepted'
    );
$$;

CREATE OR REPLACE FUNCTION public.has_project_access(p_project_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT public.is_project_owner(p_project_id, p_user_id)
        OR public.is_project_member(p_project_id, p_user_id);
$$;

CREATE OR REPLACE FUNCTION public.can_access_conversation(p_conversation_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.conversations c
        WHERE c.id = p_conversation_id
          AND (
              (c.visibility_scope = 'shared_project' AND public.has_project_access(c.project_id, p_user_id))
              OR (c.visibility_scope = 'client_private' AND public.is_project_owner(c.project_id, p_user_id))
              OR (
                  c.visibility_scope = 'freelancer_private'
                  AND public.is_accepted_freelancer(c.project_id, p_user_id)
                  AND (c.created_by = p_user_id OR c.created_by IS NULL)
              )
          )
    );
$$;

REVOKE ALL ON FUNCTION public.is_project_owner(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_project_member(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_accepted_freelancer(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_project_access(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_conversation(UUID, UUID) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.is_project_owner(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_project_member(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_accepted_freelancer(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_project_access(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_conversation(UUID, UUID) TO authenticated;

-- Enable Row Level Security on all 18 tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_channel_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_message_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.design_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_reports ENABLE ROW LEVEL SECURITY;

-- 1. profiles
CREATE POLICY profiles_select_own ON public.profiles
    FOR SELECT TO authenticated
    USING (auth.uid() = id);

CREATE POLICY profiles_update_own ON public.profiles
    FOR UPDATE TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- 2. projects
CREATE POLICY projects_select_authorized ON public.projects
    FOR SELECT TO authenticated
    USING (client_id = auth.uid() OR public.is_project_member(id, auth.uid()));

CREATE POLICY projects_insert_owner ON public.projects
    FOR INSERT TO authenticated
    WITH CHECK (client_id = auth.uid());

CREATE POLICY projects_update_owner ON public.projects
    FOR UPDATE TO authenticated
    USING (client_id = auth.uid())
    WITH CHECK (client_id = auth.uid());

CREATE POLICY projects_delete_owner ON public.projects
    FOR DELETE TO authenticated
    USING (client_id = auth.uid());

-- 3. project_members
CREATE POLICY project_members_select_authorized ON public.project_members
    FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_project_owner(project_id, auth.uid()));

CREATE POLICY project_members_insert_owner ON public.project_members
    FOR INSERT TO authenticated
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));

CREATE POLICY project_members_update_owner_or_invitee ON public.project_members
    FOR UPDATE TO authenticated
    USING (user_id = auth.uid() OR public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (user_id = auth.uid() OR public.is_project_owner(project_id, auth.uid()));

CREATE POLICY project_members_delete_owner ON public.project_members
    FOR DELETE TO authenticated
    USING (public.is_project_owner(project_id, auth.uid()));

-- 4. conversations
CREATE POLICY conversations_select_scoped ON public.conversations
    FOR SELECT TO authenticated
    USING (public.can_access_conversation(id, auth.uid()));

CREATE POLICY conversations_insert_scoped ON public.conversations
    FOR INSERT TO authenticated
    WITH CHECK (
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

-- 5. messages
CREATE POLICY messages_select_scoped ON public.messages
    FOR SELECT TO authenticated
    USING (public.can_access_conversation(conversation_id, auth.uid()));

CREATE POLICY messages_insert_scoped ON public.messages
    FOR INSERT TO authenticated
    WITH CHECK (
        public.can_access_conversation(conversation_id, auth.uid())
        AND (
            (is_ai_generated = FALSE AND sender_id = auth.uid() AND sender_actor_type IN ('client', 'freelancer'))
            OR (is_ai_generated = TRUE AND sender_id IS NULL)
        )
    );

-- 6. agent_messages
CREATE POLICY agent_messages_select_member ON public.agent_messages
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

CREATE POLICY agent_messages_insert_member ON public.agent_messages
    FOR INSERT TO authenticated
    WITH CHECK (public.has_project_access(project_id, auth.uid()));

-- 7. voice_transcripts (strictly private to owning client)
CREATE POLICY voice_transcripts_select_client_only ON public.voice_transcripts
    FOR SELECT TO authenticated
    USING (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()));

CREATE POLICY voice_transcripts_insert_client_only ON public.voice_transcripts
    FOR INSERT TO authenticated
    WITH CHECK (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()));

CREATE POLICY voice_transcripts_update_client_only ON public.voice_transcripts
    FOR UPDATE TO authenticated
    USING (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()));

-- 8. external_channel_accounts (owner-only)
CREATE POLICY external_channel_accounts_select_own ON public.external_channel_accounts
    FOR SELECT TO authenticated
    USING (owner_user_id = auth.uid());

CREATE POLICY external_channel_accounts_insert_own ON public.external_channel_accounts
    FOR INSERT TO authenticated
    WITH CHECK (owner_user_id = auth.uid());

CREATE POLICY external_channel_accounts_update_own ON public.external_channel_accounts
    FOR UPDATE TO authenticated
    USING (owner_user_id = auth.uid())
    WITH CHECK (owner_user_id = auth.uid());

CREATE POLICY external_channel_accounts_delete_own ON public.external_channel_accounts
    FOR DELETE TO authenticated
    USING (owner_user_id = auth.uid());

-- 9. external_message_events
CREATE POLICY external_message_events_select_authorized ON public.external_message_events
    FOR SELECT TO authenticated
    USING (
        (
            channel_account_id IS NOT NULL
            AND EXISTS (
                SELECT 1 FROM public.external_channel_accounts a
                WHERE a.id = external_message_events.channel_account_id
                  AND a.owner_user_id = auth.uid()
            )
        )
        OR (project_id IS NOT NULL AND public.has_project_access(project_id, auth.uid()))
    );

CREATE POLICY external_message_events_insert_authorized ON public.external_message_events
    FOR INSERT TO authenticated
    WITH CHECK (
        (
            channel_account_id IS NOT NULL
            AND EXISTS (
                SELECT 1 FROM public.external_channel_accounts a
                WHERE a.id = external_message_events.channel_account_id
                  AND a.owner_user_id = auth.uid()
            )
        )
        OR (project_id IS NOT NULL AND public.is_project_owner(project_id, auth.uid()))
    );

-- 10. design_references
CREATE POLICY design_references_select_member ON public.design_references
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

CREATE POLICY design_references_insert_member ON public.design_references
    FOR INSERT TO authenticated
    WITH CHECK (public.has_project_access(project_id, auth.uid()) AND selection_status = 'suggested');

CREATE POLICY design_references_update_owner ON public.design_references
    FOR UPDATE TO authenticated
    USING (public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));

-- 11. client_memory (strictly private to owning client)
CREATE POLICY client_memory_select_client_only ON public.client_memory
    FOR SELECT TO authenticated
    USING (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()));

CREATE POLICY client_memory_insert_client_only ON public.client_memory
    FOR INSERT TO authenticated
    WITH CHECK (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()));

CREATE POLICY client_memory_update_client_only ON public.client_memory
    FOR UPDATE TO authenticated
    USING (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()));

CREATE POLICY client_memory_delete_client_only ON public.client_memory
    FOR DELETE TO authenticated
    USING (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()));

-- 12. requirements
CREATE POLICY requirements_select_member ON public.requirements
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

CREATE POLICY requirements_insert_owner ON public.requirements
    FOR INSERT TO authenticated
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));

CREATE POLICY requirements_update_owner ON public.requirements
    FOR UPDATE TO authenticated
    USING (public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));

CREATE POLICY requirements_delete_owner ON public.requirements
    FOR DELETE TO authenticated
    USING (public.is_project_owner(project_id, auth.uid()));

-- 13. ai_suggestions
CREATE POLICY ai_suggestions_select_member ON public.ai_suggestions
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

CREATE POLICY ai_suggestions_insert_member ON public.ai_suggestions
    FOR INSERT TO authenticated
    WITH CHECK (public.has_project_access(project_id, auth.uid()) AND status = 'pending');

CREATE POLICY ai_suggestions_update_owner ON public.ai_suggestions
    FOR UPDATE TO authenticated
    USING (public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));

-- 14. approvals
CREATE POLICY approvals_select_member ON public.approvals
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

CREATE POLICY approvals_insert_member ON public.approvals
    FOR INSERT TO authenticated
    WITH CHECK (
        public.has_project_access(project_id, auth.uid())
        AND status = 'pending'
        AND decided_by IS NULL
    );

CREATE POLICY approvals_update_owner ON public.approvals
    FOR UPDATE TO authenticated
    USING (public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));

-- 15. agent_permissions
CREATE POLICY agent_permissions_select_member ON public.agent_permissions
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

CREATE POLICY agent_permissions_insert_owner ON public.agent_permissions
    FOR INSERT TO authenticated
    WITH CHECK (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()));

CREATE POLICY agent_permissions_update_owner ON public.agent_permissions
    FOR UPDATE TO authenticated
    USING (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (client_id = auth.uid() AND public.is_project_owner(project_id, auth.uid()));

-- 16. project_decisions (append-only: no UPDATE or DELETE policies)
CREATE POLICY project_decisions_select_member ON public.project_decisions
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

CREATE POLICY project_decisions_insert_owner ON public.project_decisions
    FOR INSERT TO authenticated
    WITH CHECK (public.is_project_owner(project_id, auth.uid()) AND decided_by = auth.uid());

-- 17. notifications
CREATE POLICY notifications_select_own ON public.notifications
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

CREATE POLICY notifications_update_own ON public.notifications
    FOR UPDATE TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

-- 18. project_reports
CREATE POLICY project_reports_select_member ON public.project_reports
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

CREATE POLICY project_reports_insert_owner ON public.project_reports
    FOR INSERT TO authenticated
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));

CREATE POLICY project_reports_update_owner ON public.project_reports
    FOR UPDATE TO authenticated
    USING (public.is_project_owner(project_id, auth.uid()))
    WITH CHECK (public.is_project_owner(project_id, auth.uid()));
