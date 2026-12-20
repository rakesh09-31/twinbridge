import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, Save } from 'lucide-react';
import { AvatarUploader } from '../components/AvatarUploader';
import { PortalLayout } from '../components/PortalLayout';
import { ProfileShell } from '../components/ProfileShell';
import { useAuth } from '../contexts/AuthContext';
import {
  fetchClientCompanyProfile,
  fetchProfileFollowers,
  fetchProfileFollowing,
  fetchProfilePosts,
  fetchProjects,
  fetchSocialProfileStats,
  upsertClientCompanyProfile,
} from '../services/api';
import type { Project } from '../types/portal';
import type { SocialPostItem, SocialProfileStats } from '../types/social';
import { isValidHttpUrl } from '../utils/validation';

export function ClientProfilePage() {
  const { user, profile, session, updateProfile } = useAuth();
  const accessToken = session?.access_token || '';
  const userId = user?.id || '';

  const [editOpen, setEditOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [bio, setBio] = useState('');
  const [location, setLocation] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [savingPersonal, setSavingPersonal] = useState(false);
  const [personalFeedback, setPersonalFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [companyName, setCompanyName] = useState('');
  const [industry, setIndustry] = useState('');
  const [website, setWebsite] = useState('');
  const [companyDescription, setCompanyDescription] = useState('');
  const [savingCompany, setSavingCompany] = useState(false);
  const [companyFeedback, setCompanyFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [projects, setProjects] = useState<Project[]>([]);
  const [posts, setPosts] = useState<SocialPostItem[]>([]);
  const [stats, setStats] = useState<SocialProfileStats | null>(null);

  useEffect(() => {
    if (profile) {
      setFullName(profile.full_name || '');
      setBio(profile.bio || '');
      setLocation(profile.location || '');
      setSkillsText((profile.skills || []).join(', '));
    }
  }, [profile]);

  useEffect(() => {
    if (!accessToken || !userId) return;
    void fetchClientCompanyProfile(accessToken)
      .then((cp) => {
        if (cp) {
          setCompanyName(cp.company_name || '');
          setIndustry(cp.industry || '');
          setWebsite(cp.website || '');
          setCompanyDescription(cp.company_description || '');
        }
      })
      .catch(() => {});
    void fetchProjects(accessToken).then((rows) => setProjects(rows || [])).catch(() => {});
    void fetchProfilePosts(accessToken, userId).then((res) => setPosts(res.posts || [])).catch(() => {});
    void fetchSocialProfileStats(accessToken, userId).then((res) => setStats(res)).catch(() => {});
  }, [accessToken, userId]);

  const handleSavePersonal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPersonalFeedback(null);
    if (fullName.trim().length < 2) {
      setPersonalFeedback({ type: 'error', message: 'Full name must be at least 2 characters.' });
      return;
    }
    setSavingPersonal(true);
    try {
      const skills = skillsText.split(',').map((s) => s.trim()).filter(Boolean);
      await updateProfile({ full_name: fullName.trim(), bio: bio.trim(), location: location.trim(), skills });
      setPersonalFeedback({ type: 'success', message: 'Profile saved successfully.' });
    } catch (err) {
      setPersonalFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to save profile.' });
    } finally {
      setSavingPersonal(false);
    }
  };

  const handleSaveCompany = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCompanyFeedback(null);
    if (!accessToken) return;
    if (website.trim() && !isValidHttpUrl(website.trim())) {
      setCompanyFeedback({ type: 'error', message: 'Website must be a valid http(s) URL.' });
      return;
    }
    setSavingCompany(true);
    try {
      await upsertClientCompanyProfile(accessToken, {
        company_name: companyName.trim(),
        industry: industry.trim(),
        website: website.trim() || null,
        company_description: companyDescription.trim(),
      });
      setCompanyFeedback({ type: 'success', message: 'Company details saved.' });
    } catch (err) {
      setCompanyFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to save company details.' });
    } finally {
      setSavingCompany(false);
    }
  };

  const editForm = (
    <div className="space-y-6">
      <AvatarUploader />

      <form onSubmit={(e) => void handleSavePersonal(e)} className="space-y-3">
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
            <label className="mb-1 block text-xs font-medium text-slate-500">Location</label>
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#16161a] dark:text-white"
            />
          </div>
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
          <label className="mb-1 block text-xs font-medium text-slate-500">Interests / Tags (comma-separated)</label>
          <input
            value={skillsText}
            onChange={(e) => setSkillsText(e.target.value)}
            placeholder="SaaS, Design Systems, AI Products"
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#16161a] dark:text-white"
          />
        </div>
        {personalFeedback && (
          <p className={`text-xs ${personalFeedback.type === 'success' ? 'text-emerald-500' : 'text-rose-400'}`}>
            {personalFeedback.message}
          </p>
        )}
        <button
          type="submit"
          disabled={savingPersonal}
          className="tb-hero-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
        >
          {savingPersonal ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Save Profile
        </button>
      </form>

      <form onSubmit={(e) => void handleSaveCompany(e)} className="space-y-3 border-t border-slate-200 pt-5 dark:border-[#242424]">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
          Company Details (Optional)
        </h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <input
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            placeholder="Company name"
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#16161a] dark:text-white"
          />
          <input
            value={industry}
            onChange={(e) => setIndustry(e.target.value)}
            placeholder="Industry"
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#16161a] dark:text-white"
          />
        </div>
        <input
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
          placeholder="https://company.com"
          className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#16161a] dark:text-white"
        />
        <textarea
          rows={2}
          value={companyDescription}
          onChange={(e) => setCompanyDescription(e.target.value)}
          placeholder="Short company description"
          className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#16161a] dark:text-white"
        />
        {companyFeedback && (
          <p className={`text-xs ${companyFeedback.type === 'success' ? 'text-emerald-500' : 'text-rose-400'}`}>
            {companyFeedback.message}
          </p>
        )}
        <button
          type="submit"
          disabled={savingCompany}
          className="rounded-xl border border-[#A855F7]/40 bg-[#A855F7]/15 px-4 py-2 text-xs font-semibold text-[#A855F7] disabled:opacity-50"
        >
          {savingCompany ? 'Saving…' : 'Save Company'}
        </button>
      </form>
    </div>
  );

  return (
    <PortalLayout portalRole="client">
      <ProfileShell
        userId={userId}
        fullName={profile?.full_name || (user?.user_metadata?.full_name as string) || 'Client'}
        username={profile?.username || (user?.user_metadata?.username as string) || 'client'}
        avatarUrl={profile?.avatar_url}
        role="client"
        professionalTitle={companyName || industry || undefined}
        tags={profile?.skills || []}
        settingsTo="/client/settings"
        posts={posts}
        projects={projects.map((p) => ({
          id: p.id,
          title: p.project_title,
          type: p.category || 'Not specified',
          status: p.status,
          subtitle: p.assigned_freelancers?.length
            ? `${p.assigned_freelancers.length} freelancer${p.assigned_freelancers.length === 1 ? '' : 's'} assigned`
            : undefined,
          to: `/client/projects/${p.id}`,
        }))}
        portfolios={[]}
        followersCount={stats?.followers_count ?? 0}
        followingCount={stats?.following_count ?? 0}
        onOpenFollowers={async () =>
          accessToken && userId ? (await fetchProfileFollowers(accessToken, userId)).users || [] : []
        }
        onOpenFollowing={async () =>
          accessToken && userId ? (await fetchProfileFollowing(accessToken, userId)).users || [] : []
        }
        isOwner
        editForm={editForm}
        editOpen={editOpen}
        onSetEditOpen={setEditOpen}
      />
    </PortalLayout>
  );
}
