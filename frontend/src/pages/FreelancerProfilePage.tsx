import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Award, Layers, Loader2, MailCheck, Plus, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AvatarUploader } from '../components/AvatarUploader';
import { PortalLayout } from '../components/PortalLayout';
import { ProfileHeaderBanner } from '../components/ProfileHeaderBanner';
import { useAuth } from '../contexts/AuthContext';
import {
  addFreelancerSkill,
  deleteFreelancerSkill,
  fetchFreelancerPortfolio,
  fetchFreelancerSkills,
  updateFreelancerSkill,
} from '../services/api';
import type { FreelancerSkill, PortfolioItem, SkillLevel } from '../types/portal';
import { calculateProfileCompletion } from '../utils/validation';

export function FreelancerProfilePage() {
  const { user, profile, session, role, updateProfile } = useAuth();

  const [fullName, setFullName] = useState('');
  const [primarySkill, setPrimarySkill] = useState('');
  const [bio, setBio] = useState('');
  const [location, setLocation] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [structuredSkills, setStructuredSkills] = useState<FreelancerSkill[]>([]);
  const [portfolioPreview, setPortfolioPreview] = useState<PortfolioItem[]>([]);
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillLevel, setNewSkillLevel] = useState<SkillLevel>('intermediate');
  const [skillBusy, setSkillBusy] = useState(false);
  const [skillError, setSkillError] = useState<string | null>(null);

  useEffect(() => {
    if (profile) {
      setFullName(profile.full_name || '');
      setPrimarySkill(profile.primary_skill || '');
      setBio(profile.bio || '');
      setLocation(profile.location || '');
      setSkillsText((profile.skills || []).join(', '));
    }
  }, [profile]);

  const loadSkillsAndPortfolio = useCallback(async () => {
    if (!session?.access_token) return;
    try {
      const [skillsData, portData] = await Promise.all([
        fetchFreelancerSkills(session.access_token),
        fetchFreelancerPortfolio(session.access_token),
      ]);
      setStructuredSkills(skillsData);
      setPortfolioPreview(portData.slice(0, 4));
    } catch {
      // handled gracefully
    }
  }, [session?.access_token]);

  useEffect(() => {
    void loadSkillsAndPortfolio();
  }, [loadSkillsAndPortfolio]);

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
      const skills = skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await updateProfile({
        full_name: fullName.trim(),
        primary_skill: primarySkill.trim(),
        bio: bio.trim(),
        location: location.trim(),
        skills,
      });
      setProfileFeedback({ type: 'success', message: 'Freelancer profile updated successfully.' });
    } catch (err) {
      setProfileFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to save profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddSkill = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session?.access_token || !newSkillName.trim()) return;
    setSkillError(null);
    setSkillBusy(true);
    try {
      const added = await addFreelancerSkill(session.access_token, newSkillName.trim(), newSkillLevel);
      setStructuredSkills((prev) => [added, ...prev]);
      setNewSkillName('');
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : 'Could not add skill.');
    } finally {
      setSkillBusy(false);
    }
  };

  const handleLevelChange = async (skillId: string, level: SkillLevel) => {
    if (!session?.access_token) return;
    setSkillError(null);
    try {
      const updated = await updateFreelancerSkill(session.access_token, skillId, level);
      setStructuredSkills((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : 'Could not update skill level.');
    }
  };

  const handleDeleteSkill = async (skillId: string) => {
    if (!session?.access_token) return;
    setSkillError(null);
    try {
      await deleteFreelancerSkill(session.access_token, skillId);
      setStructuredSkills((prev) => prev.filter((s) => s.id !== skillId));
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : 'Could not remove skill.');
    }
  };

  const emailVerified = Boolean(user?.email_confirmed_at || profile?.email_verified);
  const completionPct = calculateProfileCompletion(profile, emailVerified, role);

  return (
    <PortalLayout
      portalRole="freelancer"
      title="Freelancer Profile"
      subtitle="Showcase your expertise, primary skill, and portfolio while keeping identity fields protected."
    >
      <ProfileHeaderBanner
        fullName={fullName || profile?.full_name || 'Freelancer'}
        username={profile?.username || 'freelancer'}
        role="freelancer"
        primarySkill={primarySkill}
        bio={bio}
        location={location}
        skills={structuredSkills.length ? structuredSkills.map((s) => s.skill_name) : skillsText.split(',').map((s) => s.trim()).filter(Boolean)}
        completionPct={completionPct}
        stats={[
          { label: 'Skills', value: structuredSkills.length },
          { label: 'Portfolio', value: portfolioPreview.length },
        ]}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Identity Panel */}
        <section className="space-y-5 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-blue-700 dark:text-sky-300" />
            <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">Freelancer Identity</h2>
          </div>

          <AvatarUploader />

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300">
              <span>Profile Completion</span>
              <span className="font-bold text-[#0B1F3A] dark:text-white">{completionPct}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-sky-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-600 to-violet-600"
                style={{ width: `${completionPct}%` }}
              />
            </div>
          </div>

          <dl className="space-y-2.5 text-xs">
            <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3 dark:border-slate-800 dark:bg-slate-900/50">
              <dt className="text-slate-500 dark:text-slate-400">Username (Immutable)</dt>
              <dd className="mt-0.5 font-mono font-bold text-violet-700 dark:text-violet-300">
                @{profile?.username || '—'}
              </dd>
            </div>
            <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3 dark:border-slate-800 dark:bg-slate-900/50">
              <dt className="text-slate-500 dark:text-slate-400">Email Address</dt>
              <dd className="mt-0.5 truncate font-semibold text-[#0B1F3A] dark:text-white">
                {profile?.email || user?.email}
              </dd>
            </div>
            <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3 dark:border-slate-800 dark:bg-slate-900/50">
              <dt className="text-slate-500 dark:text-slate-400">Account Role (Immutable)</dt>
              <dd className="mt-0.5 font-semibold capitalize text-[#0B1F3A] dark:text-white">
                {profile?.role || 'freelancer'}
              </dd>
            </div>
            <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3 dark:border-slate-800 dark:bg-slate-900/50">
              <dt className="text-slate-500 dark:text-slate-400">Account Status</dt>
              <dd className="mt-0.5 flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                <MailCheck className="h-3.5 w-3.5" />
                Active ({emailVerified ? 'Confirmed' : 'Password Auth'})
              </dd>
            </div>
          </dl>
        </section>

        {/* Editable Forms & Portfolio Showcase */}
        <div className="space-y-6 lg:col-span-2">
          <form
            onSubmit={(e) => void handleSaveProfile(e)}
            className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]"
          >
            <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">Professional Profile</h2>

            {profileFeedback && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                  profileFeedback.type === 'success'
                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                    : 'border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200'
                }`}
              >
                {profileFeedback.message}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="fl-fullname" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                  Full Name
                </label>
                <input
                  id="fl-fullname"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>
              <div>
                <label htmlFor="fl-primary-skill" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                  Primary Skill
                </label>
                <input
                  id="fl-primary-skill"
                  type="text"
                  required
                  value={primarySkill}
                  onChange={(e) => setPrimarySkill(e.target.value)}
                  placeholder="Full-Stack Developer"
                  className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label htmlFor="fl-location" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                Location
              </label>
              <input
                id="fl-location"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Bengaluru, India"
                className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
            </div>

            <div>
              <label htmlFor="fl-bio" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                Bio & Background
              </label>
              <textarea
                id="fl-bio"
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Summarize your engineering, design, or creative specialization"
                className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
            </div>

            <div>
              <label htmlFor="fl-skills-tags" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                Quick Skill Tags (comma-separated)
              </label>
              <input
                id="fl-skills-tags"
                type="text"
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                placeholder="TypeScript, FastAPI, Tailwind, PostgreSQL"
                className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
            </div>

            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:opacity-95 disabled:opacity-50"
            >
              {savingProfile ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {savingProfile ? 'Saving...' : 'Save Profile'}
            </button>
          </form>

          {/* Structured Skills Matrix (freelancer_skills) */}
          <section className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <div className="flex items-center gap-2">
              <Award className="h-4 w-4 text-violet-600 dark:text-violet-300" />
              <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
                Skill Matrix (<code className="text-xs">freelancer_skills</code>)
              </h2>
            </div>

            {skillError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                {skillError}
              </div>
            )}

            <form onSubmit={(e) => void handleAddSkill(e)} className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newSkillName}
                onChange={(e) => setNewSkillName(e.target.value)}
                placeholder="Add skill (e.g., React, Figma)"
                className="min-w-[180px] flex-1 rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
              <select
                value={newSkillLevel}
                onChange={(e) => setNewSkillLevel(e.target.value as SkillLevel)}
                className="rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              >
                <option value="beginner">Beginner</option>
                <option value="intermediate">Intermediate</option>
                <option value="advanced">Advanced</option>
                <option value="expert">Expert</option>
              </select>
              <button
                type="submit"
                disabled={skillBusy}
                className="inline-flex items-center gap-1 rounded-xl bg-[#0F294A] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add Skill
              </button>
            </form>

            {structuredSkills.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No structured skills recorded yet.</p>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {structuredSkills.map((sk) => (
                  <div
                    key={sk.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-sky-50/30 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/50"
                  >
                    <span className="font-semibold text-[#0B1F3A] dark:text-white">{sk.skill_name}</span>
                    <div className="flex items-center gap-2">
                      <select
                        value={sk.skill_level}
                        onChange={(e) => void handleLevelChange(sk.id, e.target.value as SkillLevel)}
                        className="rounded-lg border border-sky-200 bg-white px-2 py-1 text-[11px] capitalize text-[#0B1F3A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <option value="beginner">Beginner</option>
                        <option value="intermediate">Intermediate</option>
                        <option value="advanced">Advanced</option>
                        <option value="expert">Expert</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSkill(sk.id)}
                        aria-label={`Remove ${sk.skill_name}`}
                        className="text-rose-600 dark:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Portfolio Summary on Profile */}
          <section className="space-y-3 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-blue-700 dark:text-sky-300" />
                <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">Portfolio Highlights</h2>
              </div>
              <Link
                to="/freelancer/portfolio"
                className="text-xs font-semibold text-blue-700 hover:underline dark:text-sky-300"
              >
                Manage Portfolio
              </Link>
            </div>

            {portfolioPreview.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Add portfolio entries in the Portfolio page to showcase them on your profile.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {portfolioPreview.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-slate-100 bg-sky-50/30 p-3.5 dark:border-slate-800 dark:bg-slate-900/50"
                  >
                    <h3 className="text-xs font-bold text-[#0B1F3A] dark:text-white">{item.title}</h3>
                    <p className="mt-1 line-clamp-2 text-[11px] text-slate-600 dark:text-slate-300">
                      {item.description || 'No description'}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </PortalLayout>
  );
}
