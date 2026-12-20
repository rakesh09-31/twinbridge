export interface FollowUserItem {
  id: string;
  full_name: string;
  username: string;
  avatar_url?: string | null;
  primary_skill?: string;
  role?: string;
}

export interface SocialProfileStats {
  user_id: string;
  followers_count: number;
  following_count: number;
  posts_count: number;
  videos_count: number;
  experience_count: number;
  is_following: boolean;
}

export interface WorkExperienceItem {
  id: string;
  freelancer_id: string;
  company: string;
  role_title: string;
  employment_type: string;
  start_date?: string | null;
  end_date?: string | null;
  is_current: boolean;
  responsibilities: string;
  achievements: string;
  skills: string[];
  created_at: string;
}

export interface SocialPostComment {
  id: string;
  post_id: string;
  author_id: string;
  content: string;
  created_at: string;
  author_name: string;
  author_username: string;
  author_avatar_url?: string | null;
}

export interface SocialPostItem {
  id: string;
  author_id: string;
  post_type: 'update' | 'project' | 'achievement' | 'showcase';
  title: string;
  content: string;
  media_url?: string | null;
  media_type: 'text' | 'image' | 'video';
  related_project_title?: string | null;
  created_at: string;
  likes_count: number;
  liked_by_me: boolean;
  comments: SocialPostComment[];
}

export interface FreelancerVideoItem {
  id: string;
  freelancer_id: string;
  title: string;
  description: string;
  category: string;
  video_url: string;
  thumbnail_url?: string | null;
  duration_seconds?: number | null;
  created_at: string;
}
