-- TwinBridge AI — Migration 007: Function Privilege & Search-Path Security Hardening
-- Non-destructive hardening migration: preserves all tables, data, triggers, RLS policies,
-- legitimate authenticated RLS evaluation, and service-role / Auth trigger functionality.
-- Execute in Supabase Dashboard -> SQL Editor (or Supabase CLI) AFTER 001–006.

-- ============================================================================
-- 1. Harden SECURITY DEFINER RLS helpers against cross-user RPC probing
--    and revoke unnecessary EXECUTE privileges from PUBLIC and anon.
-- ============================================================================
-- NOTE: These 5 functions remain SECURITY DEFINER (owned by postgres) and keep
-- GRANT EXECUTE TO authenticated because RLS policies on public tables and
-- storage.objects call them directly as the authenticated role (switching them
-- to SECURITY INVOKER would reintroduce circular RLS recursion between projects
-- and project_members). Guarding p_user_id = auth.uid() prevents any signed-in
-- user from calling /rest/v1/rpc/* to inspect another user's project or
-- conversation access, while preserving service_role and SQL admin checks.

CREATE OR REPLACE FUNCTION public.is_project_owner(p_project_id UUID, p_user_id UUID)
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
          AND pm.invitation_status = 'accepted'
    );
$$;

CREATE OR REPLACE FUNCTION public.is_accepted_freelancer(p_project_id UUID, p_user_id UUID)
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
          AND pm.member_role = 'freelancer'
          AND pm.invitation_status = 'accepted'
    );
$$;

CREATE OR REPLACE FUNCTION public.has_project_access(p_project_id UUID, p_user_id UUID)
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
    AND (
        public.is_project_owner(p_project_id, p_user_id)
        OR public.is_project_member(p_project_id, p_user_id)
    );
$$;

CREATE OR REPLACE FUNCTION public.can_access_conversation(p_conversation_id UUID, p_user_id UUID)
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

-- Remove default PUBLIC and anon EXECUTE grants while keeping authenticated (for RLS) and service_role
REVOKE ALL ON FUNCTION public.is_project_owner(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_project_member(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_accepted_freelancer(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_project_access(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_conversation(UUID, UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_project_owner(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_project_member(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_accepted_freelancer(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_project_access(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_access_conversation(UUID, UUID) TO authenticated, service_role;

-- ============================================================================
-- 2. Restrict direct EXECUTE on SECURITY DEFINER Auth trigger functions
--    from PUBLIC, anon, and authenticated (triggers fire via table/owner roles).
-- ============================================================================
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO postgres, service_role, supabase_auth_admin;

REVOKE ALL ON FUNCTION public.sync_auth_user_verification() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_auth_user_verification() TO postgres, service_role, supabase_auth_admin;

-- Also restrict direct anon EXECUTE on storage helper and public trigger functions
REVOKE ALL ON FUNCTION public.try_parse_uuid(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.try_parse_uuid(TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO postgres, service_role;

REVOKE ALL ON FUNCTION public.guard_profile_update() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_profile_update() TO postgres, service_role;

REVOKE ALL ON FUNCTION public.guard_project_member_update() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_project_member_update() TO postgres, service_role;

REVOKE ALL ON FUNCTION public.validate_message_project_match() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_message_project_match() TO postgres, service_role;

REVOKE ALL ON FUNCTION public.compute_profile_completion_trigger() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_profile_completion_trigger() TO postgres, service_role;

-- ============================================================================
-- 3. Pin safe search_path = public on all six mutable search_path functions
-- ============================================================================
ALTER FUNCTION public.set_updated_at() SET search_path = public;
ALTER FUNCTION public.guard_profile_update() SET search_path = public;
ALTER FUNCTION public.guard_project_member_update() SET search_path = public;
ALTER FUNCTION public.validate_message_project_match() SET search_path = public;
ALTER FUNCTION public.compute_profile_completion_trigger() SET search_path = public;
ALTER FUNCTION public.try_parse_uuid(TEXT) SET search_path = public;
