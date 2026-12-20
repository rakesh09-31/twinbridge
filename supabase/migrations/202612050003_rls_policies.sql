-- TwinBridge AI — Phase 2 Row Level Security (RLS) Policies
-- Uses SECURITY DEFINER helpers to prevent recursive policy evaluation across projects & project_members.

-- Non-recursive authorization helpers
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

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.is_project_owner(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_project_member(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_project_access(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.is_project_owner(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_project_member(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_project_access(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;

-- Enable RLS on all 13 tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_reports ENABLE ROW LEVEL SECURITY;

-- 1. profiles: users can read and update only their own profile
CREATE POLICY profiles_select_own ON public.profiles
    FOR SELECT TO authenticated
    USING (auth.uid() = id);

CREATE POLICY profiles_update_own ON public.profiles
    FOR UPDATE TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- 2. projects: owning client or accepted project members can read; only owning client can write
CREATE POLICY projects_select_authorized ON public.projects
    FOR SELECT TO authenticated
    USING (client_id = auth.uid() OR public.is_project_member(id, auth.uid()));

CREATE POLICY projects_insert_client ON public.projects
    FOR INSERT TO authenticated
    WITH CHECK (client_id = auth.uid() AND public.current_user_role() = 'client');

CREATE POLICY projects_update_owner ON public.projects
    FOR UPDATE TO authenticated
    USING (client_id = auth.uid())
    WITH CHECK (client_id = auth.uid());

CREATE POLICY projects_delete_owner ON public.projects
    FOR DELETE TO authenticated
    USING (client_id = auth.uid());

-- 3. project_members: members see their own invite; owner manages all memberships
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
CREATE POLICY conversations_select_member ON public.conversations
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

CREATE POLICY conversations_insert_member ON public.conversations
    FOR INSERT TO authenticated
    WITH CHECK (public.has_project_access(project_id, auth.uid()));

-- 5. messages
CREATE POLICY messages_select_member ON public.messages
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

CREATE POLICY messages_insert_member ON public.messages
    FOR INSERT TO authenticated
    WITH CHECK (public.has_project_access(project_id, auth.uid()));

-- 6. client_memory: strictly private to the owning client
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

-- 7. requirements: readable by project members; writable only by project-owning client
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

-- 8. ai_suggestions: readable & submittable by project members; only owning client reviews/updates status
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

-- 9. approvals: readable by members; only pending requests created by members; only owning client decides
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

-- 10. agent_permissions: readable by members; configured only by owning client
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

-- 11. project_decisions: immutable decision log; readable by members; insertable only by owning client
CREATE POLICY project_decisions_select_member ON public.project_decisions
    FOR SELECT TO authenticated
    USING (public.has_project_access(project_id, auth.uid()));

CREATE POLICY project_decisions_insert_owner ON public.project_decisions
    FOR INSERT TO authenticated
    WITH CHECK (public.is_project_owner(project_id, auth.uid()) AND decided_by = auth.uid());

-- 12. notifications: strictly scoped to recipient user
CREATE POLICY notifications_select_own ON public.notifications
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

CREATE POLICY notifications_update_own ON public.notifications
    FOR UPDATE TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

-- 13. project_reports: readable by members; generated/finalized only by owning client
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
