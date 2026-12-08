import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AtSign,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  LogOut,
  MailCheck,
  RefreshCw,
  Save,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { fetchVerifiedCurrentUser, verifyRoleEndpoint } from '../services/api';
import type { BackendVerifiedUser, UserRole } from '../types/auth';
import { calculateProfileCompletion } from '../utils/validation';

interface DashboardModulePreview {
  title: string;
  description: string;
}

interface DashboardShellProps {
  roleLabel: 'Client' | 'Freelancer';
  subtitle: string;
  upcomingModules: DashboardModulePreview[];
}

export function DashboardShell({ roleLabel, subtitle, upcomingModules }: DashboardShellProps) {
  const {
    user,
    profile,
    session,
    role,
    signOut,
    refreshProfile,
    updateProfile,
  } = useAuth();

  const [backendUser, setBackendUser] = useState<BackendVerifiedUser | null>(null);
  const [roleGateVerified, setRoleGateVerified] = useState<boolean | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [verifyingBackend, setVerifyingBackend] = useState(false);

  const [copiedUsername, setCopiedUsername] = useState(false);

  const [fullNameInput, setFullNameInput] = useState('');
  const [bioInput, setBioInput] = useState('');
  const [locationInput, setLocationInput] = useState('');
  const [primarySkillInput, setPrimarySkillInput] = useState('');
  const [skillsInput, setSkillsInput] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (profile) {
      setFullNameInput(profile.full_name || '');
      setBioInput(profile.bio || '');
      setLocationInput(profile.location || '');
      setPrimarySkillInput(profile.primary_skill || '');
      setSkillsInput((profile.skills || []).join(', '));
    }
  }, [profile]);

  const verifyWithBackend = useCallback(async () => {
    if (!session?.access_token) return;
    setVerifyingBackend(true);
    setBackendError(null);
    setRoleGateVerified(null);
    try {
      const expectedRole: UserRole = roleLabel.toLowerCase() as UserRole;
      const [verified, roleChecked] = await Promise.all([
        fetchVerifiedCurrentUser(session.access_token),
        verifyRoleEndpoint(session.access_token, expectedRole),
      ]);
      setBackendUser(verified);
      setRoleGateVerified(Boolean(roleChecked.id));
    } catch (err) {
      setBackendUser(null);
      setRoleGateVerified(false);
      setBackendError(err instanceof Error ? err.message : 'Backend verification failed');
    } finally {
      setVerifyingBackend(false);
    }
  }, [roleLabel, session?.access_token]);

  useEffect(() => {
    void verifyWithBackend();
  }, [verifyWithBackend]);

  const handleCopyUsername = async () => {
    if (!profile?.username) return;
    await navigator.clipboard.writeText(profile.username);
    setCopiedUsername(true);
    window.setTimeout(() => setCopiedUsername(false), 1800);
  };

  const handleSaveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setProfileFeedback(null);
    if (fullNameInput.trim().length < 2) {
      setProfileFeedback({ type: 'error', message: 'Full name must be at least 2 characters.' });
      return;
    }

    setSavingProfile(true);
    try {
      const parsedSkills = skillsInput
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      await updateProfile({
        full_name: fullNameInput.trim(),
        bio: bioInput.trim(),
        location: locationInput.trim(),
        ...(role === 'freelancer' ? { primary_skill: primarySkillInput.trim() } : {}),
        skills: parsedSkills,
      });
      setProfileFeedback({ type: 'success', message: 'Profile saved via RLS-protected Supabase table.' });
    } catch (err) {
      setProfileFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to save profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const emailVerified = Boolean(user?.email_confirmed_at || profile?.email_verified);
  const displayName =
    profile?.full_name || (user?.user_metadata?.full_name as string | undefined) || user?.email || 'User';
  const usernameDisplay = profile?.username || (user?.user_metadata?.username as string | undefined) || 'pending';
  const mobileNumber =
    profile?.mobile_number || (user?.user_metadata?.mobile_number as string | undefined) || 'Not set';
  const completionPct = calculateProfileCompletion(profile, emailVerified, role);

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <section className="rounded-3xl bg-gradient-to-br from-[#0B1F3A] via-[#123562] to-[#3B267D] p-7 text-white shadow-lg">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-sky-100">
                <UserCheck className="h-3.5 w-3.5 text-violet-300" />
                {roleLabel} Workspace
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-500/35 px-3 py-1 font-mono text-xs font-semibold text-white">
                <AtSign className="h-3.5 w-3.5" />
                {usernameDisplay}
                {profile?.username && (
                  <button
                    type="button"
                    onClick={() => void handleCopyUsername()}
                    aria-label="Copy Username"
                    className="ml-1 rounded p-0.5 hover:bg-white/15"
                  >
                    {copiedUsername ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                  </button>
                )}
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Welcome, {displayName}</h1>
            <p className="max-w-2xl text-sm text-sky-100/90">{subtitle}</p>
          </div>

          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/20"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>

        <div className="mt-5 max-w-md space-y-1.5">
          <div className="flex items-center justify-between text-xs text-sky-100">
            <span>Profile Completion</span>
            <span className="font-semibold text-white">{completionPct}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-white/20">
            <div
              className="h-full rounded-full bg-gradient-to-r from-sky-300 to-violet-300 transition-all"
              style={{ width: `${completionPct}%` }}
            />
          </div>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-blue-700 dark:bg-slate-800 dark:text-sky-300">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
                  Account Profile
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  RLS-protected <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">public.profiles</code>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void refreshProfile()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F294A] transition hover:bg-sky-100 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sync Profile
            </button>
          </div>

          <dl className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
              <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Username</dt>
              <dd className="mt-1 font-mono text-sm font-bold text-violet-700 dark:text-violet-300">
                @{usernameDisplay}
              </dd>
            </div>
            <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
              <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Account Role</dt>
              <dd className="mt-1 text-sm font-semibold capitalize text-[#0B1F3A] dark:text-white">
                {role || roleLabel}
              </dd>
            </div>
            <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
              <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Email Address</dt>
              <dd className="mt-1 truncate text-xs font-semibold text-[#0B1F3A] dark:text-white">
                {profile?.email || user?.email}
              </dd>
            </div>
            <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
              <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Mobile Number</dt>
              <dd className="mt-1 truncate font-mono text-xs font-semibold text-[#0B1F3A] dark:text-white">
                {mobileNumber}
              </dd>
            </div>
            <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 sm:col-span-2 dark:border-slate-800 dark:bg-slate-900/50">
              <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Account Access</dt>
              <dd className="mt-1 flex items-center gap-1.5 text-sm font-semibold">
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                  <MailCheck className="h-4 w-4" />
                  Active (Password Auth)
                </span>
              </dd>
            </div>
          </dl>

          <form onSubmit={(e) => void handleSaveProfile(e)} className="mt-5 space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Update Profile (Username & Role Immutable)
            </h3>

            {profileFeedback && (
              <div
                className={`rounded-xl px-3 py-2 text-xs font-medium ${
                  profileFeedback.type === 'success'
                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                    : 'border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200'
                }`}
              >
                {profileFeedback.message}
              </div>
            )}

            <div>
              <label htmlFor="profile-fullname" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                Full Name
              </label>
              <input
                id="profile-fullname"
                type="text"
                value={fullNameInput}
                onChange={(e) => setFullNameInput(e.target.value)}
                className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
            </div>

            {role === 'freelancer' && (
              <div>
                <label htmlFor="profile-primary-skill" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Primary Skill
                </label>
                <input
                  id="profile-primary-skill"
                  type="text"
                  value={primarySkillInput}
                  onChange={(e) => setPrimarySkillInput(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>
            )}

            <div>
              <label htmlFor="profile-bio" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                Bio
              </label>
              <textarea
                id="profile-bio"
                rows={2}
                value={bioInput}
                onChange={(e) => setBioInput(e.target.value)}
                placeholder="Tell collaborators about your projects or expertise"
                className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
            </div>

            <div>
              <label htmlFor="profile-location" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                Location
              </label>
              <input
                id="profile-location"
                type="text"
                value={locationInput}
                onChange={(e) => setLocationInput(e.target.value)}
                placeholder="Hyderabad, India"
                className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
            </div>

            <div>
              <label htmlFor="profile-skills" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                Skills (comma-separated)
              </label>
              <input
                id="profile-skills"
                type="text"
                value={skillsInput}
                onChange={(e) => setSkillsInput(e.target.value)}
                placeholder="React, FastAPI, PostgreSQL"
                className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
            </div>

            <button
              type="submit"
              disabled={savingProfile || !profile}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:opacity-95 disabled:opacity-50"
            >
              {savingProfile ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {savingProfile ? 'Saving...' : 'Save Profile'}
            </button>
          </form>
        </section>

        <section className="rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
                  FastAPI Auth & Role Enforcement
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Verifies JWT & backend role guard (<code className="rounded bg-slate-100 px-1 dark:bg-slate-800">/api/auth/{roleLabel.toLowerCase()}-only</code>)
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void verifyWithBackend()}
              disabled={verifyingBackend}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F294A] transition hover:bg-sky-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${verifyingBackend ? 'animate-spin' : ''}`} />
              Verify
            </button>
          </div>

          {backendUser && (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Backend Verified {roleLabel} Session
              </div>
              <p className="mt-1.5 text-xs opacity-90">
                Username: <code className="font-mono font-semibold">@{backendUser.username || usernameDisplay}</code> • Role Gate:{' '}
                <strong>{roleGateVerified ? 'Authorized' : 'Pending'}</strong>
              </p>
            </div>
          )}

          {backendError && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
              <p className="font-semibold">Backend Verification Notice</p>
              <p className="mt-1 text-xs opacity-90">{backendError}</p>
            </div>
          )}
        </section>
      </div>

      <section className="rounded-2xl border border-sky-100 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
              Phase 3 {roleLabel} Modules (Placeholder)
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Full {roleLabel.toLowerCase()} workflows and live project views will be implemented in Phase 3.
            </p>
          </div>
          <span className="rounded-full bg-violet-100 px-3 py-1 text-xs font-semibold text-violet-700 dark:bg-violet-950/80 dark:text-violet-300">
            Upcoming in Phase 3
          </span>
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {upcomingModules.map((mod) => (
            <div
              key={mod.title}
              className="rounded-xl border border-dashed border-sky-200 bg-sky-50/30 p-4 dark:border-slate-700 dark:bg-slate-900/40"
            >
              <h3 className="text-sm font-semibold text-[#0B1F3A] dark:text-white">{mod.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {mod.description}
              </p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
