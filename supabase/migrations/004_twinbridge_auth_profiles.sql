-- TwinBridge AI — Migration 004: Mandatory Unique Username, Role, Contact & Verification Fields
-- Non-destructive migration: preserves all existing tables and user data.
-- Execute in Supabase Dashboard -> SQL Editor AFTER 001, 002, and 003.

-- 1. Extend public.profiles with mandatory unique normalized username, mobile_number, role, primary_skill, and verification flags
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS username TEXT,
    ADD COLUMN IF NOT EXISTS mobile_number TEXT,
    ADD COLUMN IF NOT EXISTS role TEXT,
    ADD COLUMN IF NOT EXISTS primary_skill TEXT,
    ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT FALSE;

-- Remove deprecated auto-username generator if an earlier draft created it
DROP FUNCTION IF EXISTS public.generate_unique_username(TEXT, TEXT, TEXT);

-- Clean up any unapplied legacy twinbridge_id artifacts if present
DROP INDEX IF EXISTS public.uq_profiles_twinbridge_id;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS chk_profiles_twinbridge_id_format;
ALTER TABLE public.profiles DROP COLUMN IF EXISTS twinbridge_id;

-- Normalize any existing non-null usernames to lowercase without inventing/overwriting missing data
UPDATE public.profiles
SET username = lower(trim(username))
WHERE username IS NOT NULL
  AND username IS DISTINCT FROM lower(trim(username));

-- Enforce NOT NULL only when no null/empty usernames exist (safe on fresh DB or pre-populated valid rows)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE username IS NULL OR trim(username) = '') THEN
        ALTER TABLE public.profiles ALTER COLUMN username SET NOT NULL;
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_username_lower
    ON public.profiles (lower(username));

CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_mobile_number
    ON public.profiles (mobile_number)
    WHERE mobile_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_profiles_username') THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT uq_profiles_username UNIQUE (username);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_username_format') THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT chk_profiles_username_format
            CHECK (username = lower(username) AND username ~ '^[a-z0-9][a-z0-9_]{2,29}$');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_role') THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT chk_profiles_role
            CHECK (role IS NULL OR role IN ('client', 'freelancer'));
    END IF;
END $$;

-- 2. Update handle_new_user() — strictly requires a valid, unique, user-chosen username (never auto-generated)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    meta_role TEXT;
    meta_full_name TEXT;
    meta_mobile TEXT;
    meta_skill TEXT;
    requested_username TEXT;
BEGIN
    meta_role := lower(trim(COALESCE(NEW.raw_user_meta_data ->> 'role', '')));
    IF meta_role NOT IN ('client', 'freelancer') THEN
        RAISE EXCEPTION 'Invalid or missing registration role (%). Choose client or freelancer.', meta_role;
    END IF;

    meta_full_name := trim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', ''));
    IF char_length(meta_full_name) < 2 THEN
        RAISE EXCEPTION 'Full name must be at least 2 characters.';
    END IF;

    requested_username := lower(trim(COALESCE(NEW.raw_user_meta_data ->> 'username', '')));
    IF requested_username = '' THEN
        RAISE EXCEPTION 'Username is required.';
    END IF;

    IF requested_username !~ '^[a-z0-9][a-z0-9_]{2,29}$' THEN
        RAISE EXCEPTION 'Username must be 3-30 lowercase characters (letters, numbers, underscores) and start with a letter or number.';
    END IF;

    IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = requested_username) THEN
        RAISE EXCEPTION 'Username already exists. Please choose another username.';
    END IF;

    meta_mobile := NULLIF(trim(COALESCE(NEW.raw_user_meta_data ->> 'mobile_number', NEW.phone, '')), '');
    meta_skill := NULLIF(trim(COALESCE(NEW.raw_user_meta_data ->> 'primary_skill', '')), '');

    IF meta_role = 'freelancer' AND meta_skill IS NULL THEN
        RAISE EXCEPTION 'Freelancer registration requires a primary skill.';
    END IF;

    INSERT INTO public.profiles (
        id,
        username,
        full_name,
        email,
        mobile_number,
        role,
        primary_skill,
        email_verified,
        phone_verified,
        skills,
        avatar_url
    )
    VALUES (
        NEW.id,
        requested_username,
        meta_full_name,
        COALESCE(NEW.email, ''),
        meta_mobile,
        meta_role,
        meta_skill,
        (NEW.email_confirmed_at IS NOT NULL),
        (NEW.phone_confirmed_at IS NOT NULL),
        CASE WHEN meta_skill IS NOT NULL THEN ARRAY[meta_skill] ELSE '{}'::text[] END,
        NEW.raw_user_meta_data ->> 'avatar_url'
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
EXCEPTION
    WHEN unique_violation THEN
        IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = requested_username) THEN
            RAISE EXCEPTION 'Username already exists. Please choose another username.';
        END IF;
        RAISE EXCEPTION 'An account with this email or mobile number already exists.';
END;
$$;

-- 3. Automatically sync email_verified and phone_verified from auth.users
CREATE OR REPLACE FUNCTION public.sync_auth_user_verification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.profiles
    SET
        email = COALESCE(NEW.email, email),
        mobile_number = COALESCE(NULLIF(NEW.phone, ''), mobile_number),
        email_verified = (NEW.email_confirmed_at IS NOT NULL),
        phone_verified = (NEW.phone_confirmed_at IS NOT NULL),
        updated_at = NOW()
    WHERE id = NEW.id;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_verified ON auth.users;
CREATE TRIGGER on_auth_user_verified
    AFTER UPDATE OF email_confirmed_at, phone_confirmed_at, email, phone ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_auth_user_verification();

-- 4. Make id, username, role, email_verified, and phone_verified immutable for ordinary users
CREATE OR REPLACE FUNCTION public.guard_profile_update()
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

    IF jwt_role <> 'service_role' AND current_user NOT IN ('postgres', 'supabase_admin') THEN
        IF NEW.username IS DISTINCT FROM OLD.username THEN
            RAISE EXCEPTION 'Username cannot be changed after registration.';
        END IF;

        IF NEW.role IS DISTINCT FROM OLD.role THEN
            RAISE EXCEPTION 'Users cannot change their own account role.';
        END IF;

        IF NEW.email_verified IS DISTINCT FROM OLD.email_verified THEN
            RAISE EXCEPTION 'Email verification status is managed solely by Supabase Auth.';
        END IF;

        IF NEW.phone_verified IS DISTINCT FROM OLD.phone_verified THEN
            RAISE EXCEPTION 'Mobile verification status is managed solely by Supabase Auth.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- 5. Enforce client role on project creation
DROP POLICY IF EXISTS projects_insert_owner ON public.projects;
CREATE POLICY projects_insert_owner ON public.projects
    FOR INSERT TO authenticated
    WITH CHECK (
        client_id = auth.uid()
        AND EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = auth.uid() AND p.role = 'client'
        )
    );
