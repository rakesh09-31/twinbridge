-- TwinBridge AI — Migration 006: Private Supabase Storage Buckets & RLS Policies
-- Execute in Supabase Dashboard -> SQL Editor AFTER 005_twinbridge_domain_completion.sql.
-- Path conventions:
--   profile-avatars:     <user_uuid>/<filename>
--   portfolio-media:     <user_uuid>/<filename>
--   project-attachments: <project_uuid>/<filename>
--   voice-messages:      <project_uuid>/<user_uuid>/<filename>

-- 1. Create private storage buckets (all private by default; use signed URLs for authorized access)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
    ('profile-avatars', 'profile-avatars', FALSE, 5242880, ARRAY['image/png', 'image/jpeg', 'image/webp']),
    ('project-attachments', 'project-attachments', FALSE, 26214400, NULL),
    ('voice-messages', 'voice-messages', FALSE, 15728640, ARRAY['audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/wav', 'audio/mp4']),
    ('portfolio-media', 'portfolio-media', FALSE, 52428800, ARRAY['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'application/pdf'])
ON CONFLICT (id) DO NOTHING;

-- 2. Storage object RLS helper (extracts UUID safely without crashing on non-UUID paths)
CREATE OR REPLACE FUNCTION public.try_parse_uuid(p_text TEXT)
RETURNS UUID
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
    RETURN p_text::uuid;
EXCEPTION
    WHEN invalid_text_representation THEN
        RETURN NULL;
END;
$$;

-- 3. profile-avatars policies: owner uploads/reads/deletes inside <auth.uid()>/...
DROP POLICY IF EXISTS avatars_select_own ON storage.objects;
CREATE POLICY avatars_select_own ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'profile-avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS avatars_insert_own ON storage.objects;
CREATE POLICY avatars_insert_own ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'profile-avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS avatars_update_own ON storage.objects;
CREATE POLICY avatars_update_own ON storage.objects
    FOR UPDATE TO authenticated
    USING (
        bucket_id = 'profile-avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS avatars_delete_own ON storage.objects;
CREATE POLICY avatars_delete_own ON storage.objects
    FOR DELETE TO authenticated
    USING (
        bucket_id = 'profile-avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

-- 4. portfolio-media policies: owner manages files inside <auth.uid()>/...
DROP POLICY IF EXISTS portfolio_select_own ON storage.objects;
CREATE POLICY portfolio_select_own ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'portfolio-media'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS portfolio_insert_own ON storage.objects;
CREATE POLICY portfolio_insert_own ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'portfolio-media'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS portfolio_delete_own ON storage.objects;
CREATE POLICY portfolio_delete_own ON storage.objects
    FOR DELETE TO authenticated
    USING (
        bucket_id = 'portfolio-media'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

-- 5. project-attachments policies: only authorized project members (<project_uuid>/...)
DROP POLICY IF EXISTS project_attachments_select_member ON storage.objects;
CREATE POLICY project_attachments_select_member ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'project-attachments'
        AND public.has_project_access(public.try_parse_uuid((storage.foldername(name))[1]), auth.uid())
    );

DROP POLICY IF EXISTS project_attachments_insert_member ON storage.objects;
CREATE POLICY project_attachments_insert_member ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'project-attachments'
        AND public.has_project_access(public.try_parse_uuid((storage.foldername(name))[1]), auth.uid())
    );

DROP POLICY IF EXISTS project_attachments_delete_owner ON storage.objects;
CREATE POLICY project_attachments_delete_owner ON storage.objects
    FOR DELETE TO authenticated
    USING (
        bucket_id = 'project-attachments'
        AND (
            owner = auth.uid()
            OR public.is_project_owner(public.try_parse_uuid((storage.foldername(name))[1]), auth.uid())
        )
    );

-- 6. voice-messages policies: private to sender and project owner (<project_uuid>/<sender_uuid>/...)
DROP POLICY IF EXISTS voice_messages_storage_select_scoped ON storage.objects;
CREATE POLICY voice_messages_storage_select_scoped ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'voice-messages'
        AND (
            (storage.foldername(name))[2] = auth.uid()::text
            OR public.is_project_owner(public.try_parse_uuid((storage.foldername(name))[1]), auth.uid())
        )
    );

DROP POLICY IF EXISTS voice_messages_storage_insert_scoped ON storage.objects;
CREATE POLICY voice_messages_storage_insert_scoped ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'voice-messages'
        AND (storage.foldername(name))[2] = auth.uid()::text
        AND public.has_project_access(public.try_parse_uuid((storage.foldername(name))[1]), auth.uid())
    );

DROP POLICY IF EXISTS voice_messages_storage_delete_own ON storage.objects;
CREATE POLICY voice_messages_storage_delete_own ON storage.objects
    FOR DELETE TO authenticated
    USING (
        bucket_id = 'voice-messages'
        AND (storage.foldername(name))[2] = auth.uid()::text
    );
