-- TwinBridge AI — Fresh Database Setup (Step 2 of 3): Auth Profile & Integrity Triggers
-- Execute in Supabase Dashboard -> SQL Editor AFTER 001_twinbridge_schema.sql.

-- 1. Create a profile automatically when a new Supabase Auth user registers
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    meta_full_name TEXT;
BEGIN
    meta_full_name := trim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', split_part(COALESCE(NEW.email, ''), '@', 1)));
    IF char_length(meta_full_name) < 2 THEN
        meta_full_name := 'TwinBridge User';
    END IF;

    INSERT INTO public.profiles (id, full_name, email, avatar_url)
    VALUES (
        NEW.id,
        meta_full_name,
        COALESCE(NEW.email, ''),
        NEW.raw_user_meta_data ->> 'avatar_url'
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();

-- 2. Prevent modifying profile ID
CREATE OR REPLACE FUNCTION public.guard_profile_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
        RAISE EXCEPTION 'Profile ID cannot be modified.';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_update ON public.profiles;
CREATE TRIGGER trg_guard_profile_update
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_profile_update();

-- 3. Restrict non-owner project member updates strictly to invitation response (accepted/declined)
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

-- 4. Validate that messages and their conversation belong to the same project
CREATE OR REPLACE FUNCTION public.validate_message_project_match()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    conv_project_id UUID;
BEGIN
    SELECT c.project_id INTO conv_project_id
    FROM public.conversations c
    WHERE c.id = NEW.conversation_id;

    IF conv_project_id IS NULL THEN
        RAISE EXCEPTION 'Referenced conversation does not exist.';
    END IF;

    IF conv_project_id IS DISTINCT FROM NEW.project_id THEN
        RAISE EXCEPTION 'Message project_id (%) must match conversation project_id (%).', NEW.project_id, conv_project_id;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_message_project_match ON public.messages;
CREATE TRIGGER trg_validate_message_project_match
    BEFORE INSERT OR UPDATE ON public.messages
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_message_project_match();
