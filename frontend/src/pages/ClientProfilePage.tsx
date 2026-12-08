import { useEffect, useState, type FormEvent } from 'react';
import { Building2, FolderKanban, Loader2, LogOut, MailCheck, Save, ShieldCheck, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AvatarUploader } from '../components/AvatarUploader';
import { PortalLayout } from '../components/PortalLayout';
import { ProfileHeaderBanner } from '../components/ProfileHeaderBanner';
import { useAuth } from '../contexts/AuthContext';
import {
  fetchClientCompanyProfile,
  fetchConnectedFreelancers,
  fetchProjects,
  upsertClientCompanyProfile,
} from '../services/api';
import type { ConnectedFreelancerItem } from '../types/clientWorkspace';
import type { Project } from '../types/portal';
import { calculateProfileCompletion, isValidHttpUrl } from '../utils/validation';

export function ClientProfilePage() {
  const { user, profile, session, role, updateProfile, signOut } = useAuth();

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
  const [loadingCompany, setLoadingCompany] = useState(true);
  const [savingCompany, setSavingCompany] = useState(false);
  const [companyFeedback, setCompanyFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [network, setNetwork] = useState<ConnectedFreelancerItem[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);

  useEffect(() => {
    if (profile) {
      setFullName(profile.full_name || '');
      setBio(profile.bio || '');
      setLocation(profile.location || '');
      setSkillsText((profile.skills || []).join(', '));
    }
  }, [profile]);

  useEffect(() => {
    if (!session?.access_token) return;
    setLoadingCompany(true);
    void fetchClientCompanyProfile(session.access_token)
      .then((cp) => {
        if (cp) {
          setCompanyName(cp.company_name || '');
          setIndustry(cp.industry || '');
          setWebsite(cp.website || '');
          setCompanyDescription(cp.company_description || '');
        }
      })
      .catch(() => {
        // optional company record might not exist yet
      })
      .finally(() => setLoadingCompany(false));
    void fetchConnectedFreelancers(session.access_token)
      .then((res) => setNetwork(res.connections || []))
      .catch(() => {});
    void fetchProjects(session.access_token)
      .then((rows) => setProjects(rows || []))
      .catch(() => {});
  }, [session?.access_token]);

  const handleSavePersonal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPersonalFeedback(null);
    if (fullName.trim().length < 2) {
      setPersonalFeedback({ type: 'error', message: 'Full name must be at least 2 characters.' });
      return;
    }

    setSavingPersonal(true);
    try {
      const skills = skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await updateProfile({
        full_name: fullName.trim(),
        bio: bio.trim(),
        location: location.trim(),
        skills,
      });
      setPersonalFeedback({ type: 'success', message: 'Personal profile updated successfully.' });
    } catch (err) {
      setPersonalFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to save personal profile.',
      });
    } finally {
      setSavingPersonal(false);
    }
  };

  const handleSaveCompany = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session?.access_token) return;
    setCompanyFeedback(null);

    if (website.trim() && !isValidHttpUrl(website)) {
      setCompanyFeedback({ type: 'error', message: 'Website URL must start with http:// or https://.' });
      return;
    }

    setSavingCompany(true);
    try {
      await upsertClientCompanyProfile(session.access_token, {
        company_name: companyName.trim(),
        industry: industry.trim(),
        website: website.trim() || null,
        company_description: companyDescription.trim(),
      });
      setCompanyFeedback({ type: 'success', message: 'Organization details saved cleanly.' });
    } catch (err) {
      setCompanyFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to save company profile.',
      });
    } finally {
      setSavingCompany(false);
    }
  };

  const emailVerified = Boolean(user?.email_confirmed_at || profile?.email_verified);
  const completionPct = calculateProfileCompletion(profile, emailVerified, role);

  return (
    <PortalLayout
      portalRole="client"
      title="Client Profile"
      subtitle="Manage your personal details, avatar, and organization context. Identity fields remain protected."
    >
      <ProfileHeaderBanner
        fullName={fullName || profile?.full_name || 'Client'}
        username={profile?.username || 'client'}
        role="client"
        bio={bio}
        location={location}
        skills={skillsText.split(',').map((s) => s.trim()).filter(Boolean)}
        completionPct={completionPct}
        stats={[
          { label: 'Company', value: companyName ? 'Linked' : 'Unset' },
          { label: 'Skills', value: skillsText.split(',').filter((s) => s.trim()).length },
        ]}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Identity Summary */}
        <section className="space-y-5 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-blue-700 dark:text-sky-300" />
            <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">Verified Identity</h2>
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
                {profile?.role || 'client'}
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

        {/* Editable Forms */}
        <div className="space-y-6 lg:col-span-2">
          <form
            onSubmit={(e) => void handleSavePersonal(e)}
            className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]"
          >
            <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">Personal Details</h2>

            {personalFeedback && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                  personalFeedback.type === 'success'
                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                    : 'border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200'
                }`}
              >
                {personalFeedback.message}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="client-fullname" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                  Full Name
                </label>
                <input
                  id="client-fullname"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>
              <div>
                <label htmlFor="client-location" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                  Location
                </label>
                <input
                  id="client-location"
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Hyderabad, India"
                  className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label htmlFor="client-bio" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                Bio & Project Focus
              </label>
              <textarea
                id="client-bio"
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Describe your product goals or collaboration style"
                className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
            </div>

            <div>
              <label htmlFor="client-skills" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                Domains / Preferred Stack Tags (comma-separated)
              </label>
              <input
                id="client-skills"
                type="text"
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                placeholder="SaaS, AI Automation, React"
                className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
            </div>

            <button
              type="submit"
              disabled={savingPersonal}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:opacity-95 disabled:opacity-50"
            >
              {savingPersonal ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {savingPersonal ? 'Saving...' : 'Save Personal Details'}
            </button>
          </form>

          <form
            onSubmit={(e) => void handleSaveCompany(e)}
            className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]"
          >
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-violet-600 dark:text-violet-300" />
              <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
                Organization Profile (<code className="text-xs">client_profiles</code>)
              </h2>
            </div>

            {companyFeedback && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                  companyFeedback.type === 'success'
                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                    : 'border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200'
                }`}
              >
                {companyFeedback.message}
              </div>
            )}

            {loadingCompany ? (
              <div className="flex items-center py-4 text-xs text-slate-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading organization details...
              </div>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="company-name" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                      Company Name
                    </label>
                    <input
                      id="company-name"
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Trikal Labs"
                      className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="company-industry" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                      Industry
                    </label>
                    <input
                      id="company-industry"
                      type="text"
                      value={industry}
                      onChange={(e) => setIndustry(e.target.value)}
                      placeholder="Software & AI"
                      className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="company-website" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                    Website
                  </label>
                  <input
                    id="company-website"
                    type="url"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder="https://example.com"
                    className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                  />
                </div>

                <div>
                  <label htmlFor="company-desc" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                    Company Description
                  </label>
                  <textarea
                    id="company-desc"
                    rows={3}
                    value={companyDescription}
                    onChange={(e) => setCompanyDescription(e.target.value)}
                    placeholder="Share context about your team and product goals"
                    className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingCompany}
                  className="inline-flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-semibold text-[#0F294A] transition hover:bg-sky-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200"
                >
                  {savingCompany ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  {savingCompany ? 'Saving...' : 'Save Organization Profile'}
                </button>
              </>
            )}
          </form>

          {/* 6. My Network */}
          <section className="rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#00C8F5]" />
                <h2 className="text-sm font-bold text-[#0B1F3A] dark:text-white">
                  My Network ({network.length} connected)
                </h2>
              </div>
              <Link to="/client/dashboard" className="text-xs font-semibold text-[#B85CFF] hover:underline">
                View All
              </Link>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {network.slice(0, 6).map((f) => (
                <Link
                  key={`${f.project_id}:${f.freelancer_id}`}
                  to={`/app/freelancers/${encodeURIComponent(f.username)}`}
                  className="rounded-full border border-sky-200 bg-sky-50/40 px-3 py-1 text-xs font-medium text-[#0B1F3A] hover:border-[#B85CFF] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  {f.full_name} (@{f.username})
                </Link>
              ))}
              {network.length === 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400">No connected freelancers yet.</p>
              )}
            </div>
          </section>

          {/* 7. My Projects */}
          <section className="rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderKanban className="h-4 w-4 text-[#B85CFF]" />
                <h2 className="text-sm font-bold text-[#0B1F3A] dark:text-white">
                  My Projects ({projects.length})
                </h2>
              </div>
              <Link to="/client/projects" className="text-xs font-semibold text-[#00C8F5] hover:underline">
                Manage Projects
              </Link>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Active: {projects.filter((p) => p.status === 'active').length} • Completed:{' '}
              {projects.filter((p) => p.status === 'completed').length}
            </p>
            <div className="mt-3 space-y-2">
              {projects.slice(0, 4).map((p) => (
                <Link
                  key={p.id}
                  to={`/client/projects/${p.id}`}
                  className="flex items-center justify-between rounded-xl border border-sky-100 bg-sky-50/30 px-3 py-2 text-xs hover:border-[#B85CFF] dark:border-slate-800 dark:bg-slate-900/50 dark:text-white"
                >
                  <span className="font-semibold">{p.project_title}</span>
                  <span className="capitalize text-[#00C8F5]">{p.status}</span>
                </Link>
              ))}
            </div>
          </section>

          {/* 8. Account Settings */}
          <section className="rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <h2 className="text-sm font-bold text-[#0B1F3A] dark:text-white">Account Settings</h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Private AI Twin memories are never shown on your public profile.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                to="/app/settings/notifications"
                className="rounded-xl border border-sky-200 px-3 py-1.5 text-xs font-semibold text-[#0F294A] dark:border-slate-700 dark:text-sky-200"
              >
                Notification Preferences
              </Link>
              <Link
                to="/client/settings"
                className="rounded-xl border border-sky-200 px-3 py-1.5 text-xs font-semibold text-[#0F294A] dark:border-slate-700 dark:text-sky-200"
              >
                Security &amp; Theme
              </Link>
              <button
                type="button"
                onClick={() => void signOut()}
                className="inline-flex items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-400"
              >
                <LogOut className="h-3.5 w-3.5" /> Logout
              </button>
            </div>
          </section>
        </div>
      </div>
    </PortalLayout>
  );
}
