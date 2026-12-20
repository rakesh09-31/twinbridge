-- =============================================================================
-- TwinBridge AI — Migration 022: Social Network Follows, Experience, Posts & Videos
-- Additive migration 022 (preserves migrations 001–021)
-- =============================================================================

-- 1. User Follows (unique pair, no self-follow)
CREATE TABLE IF NOT EXISTS public.user_follows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    follower_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    following_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT user_follows_no_self CHECK (follower_id <> following_id),
    CONSTRAINT user_follows_unique_pair UNIQUE (follower_id, following_id)
);

CREATE INDEX IF NOT EXISTS idx_user_follows_follower ON public.user_follows (follower_id);
CREATE INDEX IF NOT EXISTS idx_user_follows_following ON public.user_follows (following_id);

-- 2. Freelancer Work Experience
CREATE TABLE IF NOT EXISTS public.freelancer_work_experience (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    freelancer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    company TEXT NOT NULL CHECK (char_length(trim(company)) BETWEEN 1 AND 120),
    role_title TEXT NOT NULL CHECK (char_length(trim(role_title)) BETWEEN 1 AND 120),
    employment_type TEXT NOT NULL DEFAULT 'Full-time',
    start_date TEXT,
    end_date TEXT,
    is_current BOOLEAN NOT NULL DEFAULT FALSE,
    responsibilities TEXT NOT NULL DEFAULT '',
    achievements TEXT NOT NULL DEFAULT '',
    skills TEXT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_freelancer_work_exp_user
    ON public.freelancer_work_experience (freelancer_id, created_at DESC);

-- 3. Professional Posts, Likes & Comments
CREATE TABLE IF NOT EXISTS public.freelancer_posts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    post_type TEXT NOT NULL DEFAULT 'update' CHECK (post_type IN ('update', 'project', 'achievement', 'showcase')),
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL CHECK (char_length(trim(content)) BETWEEN 1 AND 3000),
    media_url TEXT,
    media_type TEXT NOT NULL DEFAULT 'text' CHECK (media_type IN ('text', 'image', 'video')),
    related_project_title TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.freelancer_post_likes (
    post_id UUID NOT NULL REFERENCES public.freelancer_posts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.freelancer_post_comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id UUID NOT NULL REFERENCES public.freelancer_posts(id) ON DELETE CASCADE,
    author_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    content TEXT NOT NULL CHECK (char_length(trim(content)) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_freelancer_posts_author
    ON public.freelancer_posts (author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_freelancer_post_comments_post
    ON public.freelancer_post_comments (post_id, created_at ASC);

-- 4. Professional Work Videos
CREATE TABLE IF NOT EXISTS public.freelancer_videos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    freelancer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 140),
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Project Demo',
    video_url TEXT NOT NULL,
    thumbnail_url TEXT,
    duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_freelancer_videos_user
    ON public.freelancer_videos (freelancer_id, created_at DESC);

-- Enable RLS
ALTER TABLE public.user_follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freelancer_work_experience ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freelancer_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freelancer_post_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freelancer_post_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freelancer_videos ENABLE ROW LEVEL SECURITY;

-- Policies: user_follows
DROP POLICY IF EXISTS user_follows_select_auth ON public.user_follows;
CREATE POLICY user_follows_select_auth ON public.user_follows FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS user_follows_insert_own ON public.user_follows;
CREATE POLICY user_follows_insert_own ON public.user_follows FOR INSERT TO authenticated WITH CHECK (follower_id = auth.uid());
DROP POLICY IF EXISTS user_follows_delete_own ON public.user_follows;
CREATE POLICY user_follows_delete_own ON public.user_follows FOR DELETE TO authenticated USING (follower_id = auth.uid());

-- Policies: freelancer_work_experience
DROP POLICY IF EXISTS work_exp_select_auth ON public.freelancer_work_experience;
CREATE POLICY work_exp_select_auth ON public.freelancer_work_experience FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS work_exp_write_own ON public.freelancer_work_experience;
CREATE POLICY work_exp_write_own ON public.freelancer_work_experience FOR ALL TO authenticated
    USING (freelancer_id = auth.uid()) WITH CHECK (freelancer_id = auth.uid());

-- Policies: freelancer_posts
DROP POLICY IF EXISTS posts_select_auth ON public.freelancer_posts;
CREATE POLICY posts_select_auth ON public.freelancer_posts FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS posts_write_own ON public.freelancer_posts;
CREATE POLICY posts_write_own ON public.freelancer_posts FOR ALL TO authenticated
    USING (author_id = auth.uid()) WITH CHECK (author_id = auth.uid());

-- Policies: freelancer_post_likes
DROP POLICY IF EXISTS post_likes_select_auth ON public.freelancer_post_likes;
CREATE POLICY post_likes_select_auth ON public.freelancer_post_likes FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS post_likes_insert_own ON public.freelancer_post_likes;
CREATE POLICY post_likes_insert_own ON public.freelancer_post_likes FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS post_likes_delete_own ON public.freelancer_post_likes;
CREATE POLICY post_likes_delete_own ON public.freelancer_post_likes FOR DELETE TO authenticated USING (user_id = auth.uid());

-- Policies: freelancer_post_comments
DROP POLICY IF EXISTS post_comments_select_auth ON public.freelancer_post_comments;
CREATE POLICY post_comments_select_auth ON public.freelancer_post_comments FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS post_comments_insert_own ON public.freelancer_post_comments;
CREATE POLICY post_comments_insert_own ON public.freelancer_post_comments FOR INSERT TO authenticated WITH CHECK (author_id = auth.uid());
DROP POLICY IF EXISTS post_comments_delete_own ON public.freelancer_post_comments;
CREATE POLICY post_comments_delete_own ON public.freelancer_post_comments FOR DELETE TO authenticated USING (author_id = auth.uid());

-- Policies: freelancer_videos
DROP POLICY IF EXISTS videos_select_auth ON public.freelancer_videos;
CREATE POLICY videos_select_auth ON public.freelancer_videos FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS videos_write_own ON public.freelancer_videos;
CREATE POLICY videos_write_own ON public.freelancer_videos FOR ALL TO authenticated
    USING (freelancer_id = auth.uid()) WITH CHECK (freelancer_id = auth.uid());
