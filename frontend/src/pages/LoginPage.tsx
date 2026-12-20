import { useState, type FormEvent } from 'react';
import { Bot, CheckCircle2, Eye, EyeOff, Loader2, Lock, LogIn, User } from 'lucide-react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { getDashboardPathForRole, useAuth } from '../contexts/AuthContext';

interface LoginRouteState {
  registrationSuccess?: string;
  registeredUsername?: string;
  sessionExpired?: boolean;
}

export function LoginPage() {
  const {
    user,
    role,
    loading: authLoading,
    profileLoading,
    isConfigured,
    configError,
    apiConfigError,
    sessionExpired: contextSessionExpired,
    capabilities,
    signIn,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const routeState = (location.state as LoginRouteState | null) ?? null;

  const [searchParams] = useSearchParams();
  const queryUsername = searchParams.get('username') ?? '';
  const [identifier, setIdentifier] = useState(routeState?.registeredUsername ?? queryUsername);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (authLoading || (user && profileLoading && !role)) {
    return (
      <main className="flex min-h-[70vh] items-center justify-center px-4">
        <Loader2 className="h-6 w-6 animate-spin text-[#B85CFF]" />
      </main>
    );
  }

  if (user && role) {
    return <Navigate to={getDashboardPathForRole(role)} replace />;
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (!identifier.trim() || !password) {
      setError('Please enter your username or email address and your password.');
      return;
    }

    setSubmitting(true);
    try {
      const signedInRole = await signIn({ identifier, password });
      if (signedInRole !== 'client' && signedInRole !== 'freelancer') {
        setError('Your profile or account role could not be determined. Please contact support.');
        return;
      }
      navigate(getDashboardPathForRole(signedInRole), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid username/email or password.');
    } finally {
      setSubmitting(false);
    }
  };

  const showSessionExpired = Boolean(routeState?.sessionExpired || contextSessionExpired);

  return (
    <main className="relative flex min-h-[calc(100dvh-3.5rem)] items-center justify-center overflow-hidden px-4 py-10 sm:px-6">
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute left-1/2 top-1/3 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-tr from-[#A66AFF]/12 via-[#D65CF5]/10 to-[#00C8F5]/12 blur-3xl sm:h-96 sm:w-96 dark:from-[#A66AFF]/16 dark:via-[#D65CF5]/12 dark:to-[#00C8F5]/14" />
      </div>

      <section className="relative z-10 w-full max-w-md rounded-3xl border border-slate-200/90 bg-white/95 p-6 shadow-xl shadow-slate-900/5 backdrop-blur sm:p-8 dark:border-[#242424] dark:bg-[#101010]/95 dark:shadow-black/40">
        <div className="flex flex-col items-center text-center">
          <div className="tb-hero-gradient tb-neon-glow mb-4 flex h-14 w-14 items-center justify-center rounded-full text-white shadow-md ring-4 ring-slate-100/80 dark:ring-white/10">
            <Bot className="h-7 w-7" strokeWidth={1.9} />
          </div>
          <span className="text-xs font-bold uppercase tracking-[0.18em] text-[#B85CFF]">
            TwinBridge AI
          </span>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-[1.7rem] dark:text-white">
            Welcome Back!
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
            Sign in to continue your collaboration journey.
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4" noValidate>
          {configError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
            >
              {configError}
            </div>
          )}

          {apiConfigError && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
            >
              {apiConfigError}
            </div>
          )}

          {showSessionExpired && !error && (
            <div
              role="alert"
              className="rounded-xl border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-xs font-medium text-amber-800 dark:text-amber-200"
            >
              Your session has expired. Please sign in again.
            </div>
          )}

          {routeState?.registrationSuccess && !error && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{routeState.registrationSuccess}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          {capabilities && !capabilities.username_login_configured && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/80 px-3.5 py-2.5 text-[11px] text-[#0F294A] dark:border-slate-700 dark:bg-slate-900/60 dark:text-sky-200">
              Email login is active. Username-to-email resolution requires{' '}
              <code className="font-mono">SUPABASE_SECRET_KEY</code> in backend environment variables.
            </div>
          )}

          <div>
            <label htmlFor="login-identifier" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Username or Email
            </label>
            <div className="relative mt-1.5">
              <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="login-identifier"
                type="text"
                autoComplete="username"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="rakesh_4821 or you@example.com"
                className="w-full rounded-xl border border-sky-200 bg-sky-50/30 py-2.5 pl-10 pr-3.5 text-sm text-[#0B1F3A] outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="login-password" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                Password
              </label>
              <Link
                to="/forgot-password"
                className="text-xs font-medium text-blue-700 hover:underline dark:text-sky-300"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative mt-1.5">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full rounded-xl border border-sky-200 bg-sky-50/30 py-2.5 pl-10 pr-10 text-sm text-[#0B1F3A] outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || !isConfigured}
            className="tb-hero-gradient inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-[#B85CFF]/20 transition duration-200 hover:-translate-y-0.5 hover:opacity-95 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-600 dark:text-slate-400">
          New to TwinBridge AI?{' '}
          <Link to="/register" className="font-semibold text-violet-700 hover:underline dark:text-violet-300">
            Create an account
          </Link>
        </p>
      </section>
    </main>
  );
}
