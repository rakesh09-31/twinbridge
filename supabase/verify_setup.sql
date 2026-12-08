-- TwinBridge AI — Complete Database Verification Script (PASS / FAIL checks)
-- Execute in Supabase Dashboard -> SQL Editor AFTER running migrations 001 through 006.

-- 1. Check all expected tables exist & have RLS enabled
WITH expected_tables(table_name) AS (
    VALUES
        ('profiles'),
        ('freelancer_skills'),
        ('client_profiles'),
        ('projects'),
        ('project_members'),
        ('project_requirements'),
        ('conversations'),
        ('messages'),
        ('message_attachments'),
        ('voice_messages'),
        ('client_ai_twins'),
        ('freelancer_ai_assistants'),
        ('ai_conversations'),
        ('ai_suggestions'),
        ('project_approvals'),
        ('external_integrations'),
        ('notifications'),
        ('activity_logs')
)
SELECT
    e.table_name,
    CASE WHEN t.tablename IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS table_exists,
    CASE WHEN COALESCE(t.rowsecurity, FALSE) THEN 'PASS' ELSE 'FAIL' END AS rls_enabled
FROM expected_tables e
LEFT JOIN pg_tables t
    ON t.schemaname = 'public' AND t.tablename = e.table_name
ORDER BY e.table_name;

-- 2. Check profiles.username constraints (NOT NULL, UNIQUE, lowercase format check)
SELECT
    'profiles.username NOT NULL' AS check_name,
    CASE WHEN is_nullable = 'NO' THEN 'PASS' ELSE 'FAIL' END AS status
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'username'
UNION ALL
SELECT
    'profiles.username UNIQUE constraint',
    CASE WHEN EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname IN ('uq_profiles_username')
    ) THEN 'PASS' ELSE 'FAIL' END
UNION ALL
SELECT
    'profiles.username lowercase format check',
    CASE WHEN EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_username_format'
    ) THEN 'PASS' ELSE 'FAIL' END;

-- 3. Check required functions exist
WITH expected_functions(fn_name) AS (
    VALUES
        ('set_updated_at'),
        ('handle_new_user'),
        ('sync_auth_user_verification'),
        ('guard_profile_update'),
        ('guard_project_member_update'),
        ('validate_message_project_match'),
        ('compute_profile_completion_trigger'),
        ('is_project_owner'),
        ('is_project_member'),
        ('is_accepted_freelancer'),
        ('has_project_access'),
        ('can_access_conversation')
)
SELECT
    e.fn_name,
    CASE WHEN p.proname IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS status
FROM expected_functions e
LEFT JOIN pg_proc p
    ON p.pronamespace = 'public'::regnamespace AND p.proname = e.fn_name
ORDER BY e.fn_name;

-- 4. Check required triggers exist
SELECT
    event_object_schema,
    event_object_table,
    trigger_name,
    'PASS' AS status
FROM information_schema.triggers
WHERE event_object_schema IN ('public', 'auth')
  AND trigger_name IN (
      'on_auth_user_created',
      'on_auth_user_verified',
      'trg_guard_profile_update',
      'trg_profiles_compute_completion',
      'trg_guard_project_member_update',
      'trg_validate_message_project_match'
  )
ORDER BY event_object_schema, trigger_name;

-- 5. Check RLS policy counts per table
SELECT
    tablename,
    COUNT(*) AS policy_count,
    CASE WHEN COUNT(*) > 0 THEN 'PASS' ELSE 'FAIL' END AS status
FROM pg_policies
WHERE schemaname = 'public'
GROUP BY tablename
ORDER BY tablename;

-- 6. Check private storage buckets & policies exist
WITH expected_buckets(bucket_id) AS (
    VALUES
        ('profile-avatars'),
        ('project-attachments'),
        ('voice-messages'),
        ('portfolio-media')
)
SELECT
    e.bucket_id,
    CASE WHEN b.id IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS bucket_exists,
    CASE WHEN b.public = FALSE THEN 'PASS (Private)' ELSE 'FAIL (Public)' END AS privacy_status
FROM expected_buckets e
LEFT JOIN storage.buckets b ON b.id = e.bucket_id
ORDER BY e.bucket_id;
