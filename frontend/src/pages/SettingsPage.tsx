import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, KeyRound, Loader2, Lock, Moon, RefreshCw, ShieldCheck, Sun } from 'lucide-react';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import { fetchVerifiedCurrentUser, verifyRoleEndpoint } from '../services/api';
import type { BackendVerifiedUser, UserRole } from '../types/auth';
import { evaluatePasswordStrength } from '../utils/validation';

interface SettingsPageProps {
  portalRole: UserRole;
  isDark: boolean;
  onToggleTheme: () => void;
}

export function SettingsPage({ portalRole, isDark, onToggleTheme }: SettingsPageProps) {
  const { session, profile, user, updatePassword } = useAuth();

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [pwFeedback, setPwFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [verifiedUser, setVerifiedUser] = useState<BackendVerifiedUser | null>(null);
  const [roleVerified, setRoleVerified] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const runSessionAudit = async () => {
    if (!session?.access_token) return;
    setVerifying(true);
    setVerifyError(null);
    try {
      const [me, roleRes] = await Promise.all([
        fetchVerifiedCurrentUser(session.access_token),
        verifyRoleEndpoint(session.access_token, portalRole),
      ]);
      setVerifiedUser(me);
      setRoleVerified(Boolean(roleRes.id));
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Session verification failed.');
      setRoleVerified(false);
    } finally {
      setVerifying(false);
    }
  };

  useEffect(() => {
    void runSessionAudit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portalRole, session?.access_token]);

  const strength = evaluatePasswordStrength(newPassword);

  const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPwFeedback(null);
    if (!strength.checks.minLength || !strength.checks.hasNumber || !(strength.checks.hasUpper || strength.checks.hasLower)) {
      setPwFeedback({ type: 'error', message: 'Password must be at least 8 characters with letters and numbers.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwFeedback({ type: 'error', message: 'Passwords do not match.' });
      return;
    }

    setSavingPassword(true);
    try {
      await updatePassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      setPwFeedback({ type: 'success', message: 'Password updated cleanly in Supabase Auth.' });
    } catch (err) {
      setPwFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to update password.',
      });
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <PortalLayout
      portalRole={portalRole}
      title="Account Settings"
      subtitle="Manage appearance, password security, and live JWT role verification."
    >
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Theme & Appearance */}
        <section className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">Appearance</h2>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Switch between TwinBridge AI light and dark themes across all portal pages.
          </p>
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-semibold text-[#0F294A] transition hover:bg-sky-100 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            {isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          </button>
        </section>

        {/* Password Update */}
        <form
          onSubmit={(e) => void handlePasswordSubmit(e)}
          className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]"
        >
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-violet-600 dark:text-violet-300" />
            <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">Change Password</h2>
          </div>

          {pwFeedback && (
            <div
              className={`rounded-xl px-3 py-2 text-xs font-medium ${
                pwFeedback.type === 'success'
                  ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                  : 'border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200'
              }`}
            >
              {pwFeedback.message}
            </div>
          )}

          <div>
            <label htmlFor="settings-new-pw" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              New Password
            </label>
            <input
              id="settings-new-pw"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Min 8 characters with letters & numbers"
              className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-sm text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            />
          </div>

          <div>
            <label htmlFor="settings-confirm-pw" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Confirm New Password
            </label>
            <input
              id="settings-confirm-pw"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-sm text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            />
          </div>

          <button
            type="submit"
            disabled={savingPassword}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            {savingPassword ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
            {savingPassword ? 'Updating...' : 'Update Password'}
          </button>
        </form>

        {/* Session & Role Verification */}
        <section className="space-y-3 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm lg:col-span-2 dark:border-slate-800 dark:bg-[#0F1E36]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-blue-700 dark:text-sky-300" />
              <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
                JWT & Role Guard Verification
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void runSessionAudit()}
              disabled={verifying}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F294A] dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${verifying ? 'animate-spin' : ''}`} />
              Re-Verify
            </button>
          </div>

          {verifyError ? (
            <p className="text-xs text-rose-600 dark:text-rose-400">{verifyError}</p>
          ) : verifiedUser ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Verified {portalRole} session for @{verifiedUser.username || profile?.username}
              </div>
              <p className="mt-1 opacity-90">
                User ID: <code className="font-mono">{user?.id}</code> • Role Gate:{' '}
                <strong>{roleVerified ? 'Authorized' : 'Pending'}</strong>
              </p>
            </div>
          ) : null}
        </section>
      </div>
    </PortalLayout>
  );
}
