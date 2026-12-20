import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Loader2, Save } from 'lucide-react';
import { AvatarUploader } from '../components/AvatarUploader';
import { PortalLayout } from '../components/PortalLayout';
import { ProfileShell } from '../components/ProfileShell';
import { useAuth } from '../contexts/AuthContext';
import {
  exploreFreelancerProjects,
  fetchFreelancerPortfolio,
  fetchProfileFollowers,
  fetchProfileFollowing,
  fetchProfilePosts,
  fetchSocialProfileStats,
} from '../services/api';
import type { ExploreProjectItem, PortfolioItem } from '../types/portal';
import type { SocialPostItem, SocialProfileStats } from '../types/social';

export function FreelancerProfilePage() {
  const { user, profile, session, updateProfile } = useAuth();
  const accessToken = session?.access_token || '';
  const userId = user?.id || '';

  const [editOpen, setEditOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [primarySkill, setPrimarySkill] = useState('');
  const [bio, setBio] = useState('');
  const [location, setLocation] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [portfolio, setPortfolio] = useState<PortfolioItem[]>([]);
  const [projects, setProjects] = useState<ExploreProjectItem[]>([]);
  const [posts, setPosts] = useState<SocialPostItem[]>([]);
  const [stats, setStats] = useState<SocialProfileStats | null>(null);

  useEffect(() => {
    if (profile) {
      setFullName(profile.full_name || '');
      setPrimarySkill(profile.primary_skill || '');
      setBio(profile.bio || '');
      setLocation(profile.location || '');
      setSkillsText((profile.skills || []).join(', '));
    }
  }, [profile]);

  const loadData = useCallback(async () => {
    if (!accessToken || !userId) return;
    const [portRes, projRes, postRes, statsRes] = await Promise.all([
      fetchFreelancerPortfolio(accessToken).catch(() => []),
      exploreFreelancerProjects(accessToken, { myWorkOnly: true }).catch(() => []),
      fetchProfilePosts(accessToken, userId).catch(() => ({ posts: [] })),
      fetchSocialProfileStats(accessToken, userId).catch(() => null),
    ]);
    setPortfolio(portRes);
    setProjects(projRes);
    setPosts(postRes.posts || []);
    if (statsRes) setStats(statsRes);
  }, [accessToken, userId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSaveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setProfileFeedback(null);
    if (fullName.trim().length < 2) {
      setProfileFeedback({ type: 'error', message: 'Full name must be at least 2 characters.' });
      return;
    }
    if (primarySkill.trim().length < 2) {
      setProfileFeedback({ type: 'error', message: 'Primary skill is required (min 2 characters).' });
      return;
    }
    setSavingProfile(true);
    try {
      const skills = skillsText.split(',').map((s) => s.trim()).filter(Boolean);
      await updateProfile({
        full_name: fullName.trim(),
        primary_skill: primarySkill.trim(),
        bio: bio.trim(),
        location: location.trim(),
        skills,
      });
      setProfileFeedback({ type: 'success', message: 'Profile updated successfully.' });
    } catch (err) {
      setProfileFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to save profile.' });
    } finally {
      setSavingProfile(false);
    }
  };

  const editForm = (
    <div className="space-y-6">
      <AvatarUploader />

      <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Full Name</label>
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#16161a] dark:text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Professional Title / Primary Skill</label>
            <input
              value={primarySkill}
              onChange={(e) => setPrimarySkill(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#16161a] dark:text-white"
            />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Location</label>
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#16161a] dark:text-white"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Bio / About</label>
          <textarea
            rows={3}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#16161a] dark:text-white"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Skills (comma-separated)</label>
          <input
            value={skillsText}
            onChange={(e) => setSkillsText(e.target.value)}
            placeholder="React, TypeScript, FastAPI"
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#16161a] dark:text-white"
          />
        </div>
        {profileFeedback && (
          <p className={`text-xs ${profileFeedback.type === 'success' ? 'text-emerald-500' : 'text-rose-400'}`}>
            {profileFeedback.message}
          </p>
        )}
        <button
          type="submit"
          disabled={savingProfile}
          className="tb-hero-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
        >
          {savingProfile ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Save Profile
        </button>
      </form>
    </div>
  );

  return (
    <PortalLayout portalRole="freelancer">
      <ProfileShell
        userId={userId}
        fullName={profile?.full_name || (user?.user_metadata?.full_name as string) || 'Freelancer'}
        username={profile?.username || (user?.user_metadata?.username as string) || 'freelancer'}
        avatarUrl={profile?.avatar_url}
        role="freelancer"
        professionalTitle={profile?.primary_skill || undefined}
        tags={profile?.skills || []}
        settingsTo="/freelancer/settings"
        posts={posts}
        projects={projects.map((p) => ({
          id: p.id,
          title: p.project_title,
          type: p.category || 'Not specified',
          status: p.status,
          subtitle: p.client_profile?.full_name
            ? `Client: ${p.client_profile.full_name}`
            : p.client_profile?.username
              ? `Client: @${p.client_profile.username}`
              : undefined,
          to: '/freelancer/work',
        }))}
        portfolios={portfolio}
        followersCount={stats?.followers_count ?? 0}
        followingCount={stats?.following_count ?? 0}
        onOpenFollowers={async () =>
          accessToken && userId ? (await fetchProfileFollowers(accessToken, userId)).users || [] : []
        }
        onOpenFollowing={async () =>
          accessToken && userId ? (await fetchProfileFollowing(accessToken, userId)).users || [] : []
        }
        isOwner
        managePortfolioTo="/freelancer/portfolio"
        editForm={editForm}
        editOpen={editOpen}
        onSetEditOpen={setEditOpen}
      />
    </PortalLayout>
  );
}
