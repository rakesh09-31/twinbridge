-- TwinBridge AI — Phase 2 Auth Profile Creation & Integrity Triggers

-- 1. Automatically create a validated profile when a new Supabase Auth user registers.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    meta_role TEXT;
    meta_full_name TEXT;
BEGIN
    meta_role := lower(trim(COALESCE(NEW.raw_user_meta_data ->> 'role', '')));
    IF meta_role NOT IN ('client', 'freelancer') THEN
        RAISE EXCEPTION 'Invalid or missing user role (%). Allowed roles are client and freelancer.', meta_role;
    END IF;

    meta_full_name := trim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', split_part(COALESCE(NEW.email, ''), '@', 1)));
    IF char_length(meta_full_name) < 2 THEN
        meta_full_name := 'TwinBridge User';
    END IF;

    INSERT INTO public.profiles (id, full_name, email, role, avatar_url)
    VALUES (
        NEW.id,
        meta_full_name,
        COALESCE(NEW.email, ''),
        meta_role,
        NEW.raw_user_meta_data ->> 'avatar_url'
    );

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();

-- 2. Prevent users from changing their role (or id/email) via profile updates.
CREATE OR REPLACE FUNCTION public.prevent_profile_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    jwt_role TEXT;
BEGIN
    jwt_role := COALESCE(auth.role(), '');

    IF NEW.id IS DISTINCT FROM OLD.id THEN
        RAISE EXCEPTION 'Profile ID cannot be modified.';
    END IF;

    IF NEW.role IS DISTINCT FROM OLD.role AND jwt_role <> 'service_role' AND current_user NOT IN ('postgres', 'supabase_admin') THEN
        RAISE EXCEPTION 'Users are not permitted to change their own role.';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_profile_role_change ON public.profiles;
CREATE TRIGGER trg_prevent_profile_role_change
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_profile_role_change();

-- 3. Restrict non-owner project member updates strictly to invitation response (accepted/declined).
CREATE OR REPLACE FUNCTION public.guard_project_member_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    is_owner BOOLEAN;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM public.projects p
        WHERE p.id = OLD.project_id AND p.client_id = auth.uid()
    ) INTO is_owner;

    IF NOT is_owner AND current_user NOT IN ('postgres', 'supabase_admin') THEN
        IF NEW.project_id IS DISTINCT FROM OLD.project_id
           OR NEW.user_id IS DISTINCT FROM OLD.user_id
           OR NEW.member_role IS DISTINCT FROM OLD.member_role
           OR NEW.invited_by IS DISTINCT FROM OLD.invited_by THEN
            RAISE EXCEPTION 'Only project owners can modify membership metadata.';
        END IF;

        IF NEW.status NOT IN ('accepted', 'declined') THEN
            RAISE EXCEPTION 'Invited members can only set status to accepted or declined.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_project_member_update ON public.project_members;
CREATE TRIGGER trg_guard_project_member_update
    BEFORE UPDATE ON public.project_members
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_project_member_update();
