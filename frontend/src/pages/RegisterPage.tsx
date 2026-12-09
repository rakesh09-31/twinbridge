import { useEffect, useState, type FormEvent } from 'react';
import {
  AtSign,
  Briefcase,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Phone,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { getDashboardPathForRole, useAuth } from '../contexts/AuthContext';
import { checkUsernameAvailability } from '../services/api';
import type { UserRole } from '../types/auth';
import {
  COUNTRY_CODES,
  evaluatePasswordStrength,
  formatE164Phone,
  FREELANCER_PRIMARY_SKILLS,
  isValidE164Phone,
  isValidEmail,
  isValidUsername,
  normalizeUsername,
} from '../utils/validation';

export function RegisterPage() {
  const {
    user,
    role: activeRole,
    loading: authLoading,
    profileLoading,
    isConfigured,
    configError,
    apiConfigError,
    signUp,
    signIn,
  } = useAuth();
  const navigate = useNavigate();

  const [selectedRole, setSelectedRole] = useState<UserRole>('client');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [mobileLocal, setMobileLocal] = useState('');
  const [primarySkill, setPrimarySkill] = useState<string>(FREELANCER_PRIMARY_SKILLS[0]);
  const [customSkill, setCustomSkill] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usernameStatus, setUsernameStatus] = useState<
    'idle' | 'checking' | 'available' | 'taken' | 'error'
  >('idle');

  useEffect(() => {
    const normalized = normalizeUsername(username);
    if (!normalized || !isValidUsername(normalized)) {
      setUsernameStatus('idle');
      return;
    }

    let cancelled = false;
    setUsernameStatus('checking');
    const timer = window.setTimeout(() => {
      void checkUsernameAvailability(normalized)
        .then((res) => {
          if (!cancelled) {
            setUsernameStatus(res.available ? 'available' : 'taken');
          }
        })
        .catch(() => {
          if (!cancelled) {
            setUsernameStatus('error');
          }
        });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [username]);

  if (authLoading || (user && profileLoading && !activeRole)) {
    return (
      <main className="flex min-h-[70vh] items-center justify-center px-4">
        <Loader2 className="h-6 w-6 animate-spin text-[#B85CFF]" />
      </main>
    );
  }

  if (user && activeRole) {
    return <Navigate to={getDashboardPathForRole(activeRole)} replace />;
  }

  const strength = evaluatePasswordStrength(password);
  const resolvedSkill =
    selectedRole === 'freelancer'
      ? primarySkill === 'Other'
        ? customSkill.trim()
        : primarySkill
      : undefined;

  const validateForm = (): string | null => {
    if (fullName.trim().length < 2) {
      return 'Full name must be at least 2 characters.';
    }
    if (!username.trim()) {
      return 'Username is required.';
    }
    if (!isValidUsername(username)) {
      return 'Username must be 3–30 characters (lowercase letters, numbers, underscores) and start with a letter or number.';
    }
    if (usernameStatus === 'taken') {
      return 'Username already exists. Please choose another username.';
    }
    if (!isValidEmail(email)) {
      return 'Please enter a valid email address.';
    }
    const e164 = formatE164Phone(countryCode, mobileLocal);
    if (!isValidE164Phone(e164)) {
      return 'Please enter a valid mobile number with country code (8 to 15 digits total).';
    }
    if (selectedRole === 'freelancer' && (!resolvedSkill || resolvedSkill.length < 2)) {
      return 'Please specify your primary skill.';
    }
    if (!strength.checks.minLength || !strength.checks.hasNumber || !(strength.checks.hasUpper || strength.checks.hasLower)) {
      return 'Password must be at least 8 characters and include letters and numbers.';
    }
    if (password !== confirmPassword) {
      return 'Passwords do not match.';
    }
    return null;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    const mobileNumber = formatE164Phone(countryCode, mobileLocal);
    const normalized = normalizeUsername(username);

    setSubmitting(true);
    try {
      try {
        const availability = await checkUsernameAvailability(normalized);
        if (!availability.available) {
          setUsernameStatus('taken');
          setError('Username already exists. Please choose another username.');
          return;
        }
      } catch {
        // Fallback to DB unique trigger enforcement if backend check is unreachable
      }

      const result = await signUp({
        fullName,
        username: normalized,
        email,
        mobileNumber,
        password,
        role: selectedRole,
        primarySkill: resolvedSkill,
      });

      // Immediately establish an authenticated session and route to the user's dashboard
      try {
        const signedInRole = await signIn({ identifier: result.email, password });
        navigate(getDashboardPathForRole(signedInRole), { replace: true });
      } catch {
        navigate('/login', {
          replace: true,
          state: {
            registrationSuccess:
              result.message ||
              'Registration successful. You can log in immediately with your username or email and password.',
            registeredUsername: result.username,
          },
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register account.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-5 px-4 py-10 sm:px-6">
      <section className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm dark:border-[#242424] dark:bg-[#101010]">
        <div className="space-y-1.5 text-center">
          <span className="inline-block rounded-full bg-violet-100 px-3 py-1 text-xs font-semibold text-violet-700 dark:bg-violet-950/80 dark:text-violet-300">
            TwinBridge AI Registration
          </span>
          <h1 className="text-2xl font-bold text-[#0B1F3A] dark:text-white">Create your account</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Choose Client or Freelancer and enter a unique lowercase username. Instant activation — sign in right after registering.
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

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          <div>
            <span className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Account Role
            </span>
            <div className="mt-1.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setSelectedRole('client')}
                className={`flex flex-col items-start gap-1.5 rounded-xl border p-3.5 text-left transition ${
                  selectedRole === 'client'
                    ? 'border-violet-600 bg-violet-50/70 ring-2 ring-violet-500/20 dark:border-violet-400 dark:bg-violet-950/40'
                    : 'border-sky-200 bg-sky-50/30 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900/50'
                }`}
              >
                <Users className="h-4 w-4 text-violet-700 dark:text-violet-300" />
                <span className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                  Client
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Submit project briefs & approve decisions
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSelectedRole('freelancer')}
                className={`flex flex-col items-start gap-1.5 rounded-xl border p-3.5 text-left transition ${
                  selectedRole === 'freelancer'
                    ? 'border-blue-600 bg-sky-50 ring-2 ring-blue-500/20 dark:border-sky-400 dark:bg-sky-950/40'
                    : 'border-sky-200 bg-sky-50/30 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900/50'
                }`}
              >
                <Briefcase className="h-4 w-4 text-blue-700 dark:text-sky-300" />
                <span className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                  Freelancer
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Analyze specs & deliver technical plans
                </span>
              </button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="register-name" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                Full Name
              </label>
              <div className="relative mt-1.5">
                <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="register-name"
                  type="text"
                  autoComplete="name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Palabindela Rakesh"
                  className="w-full rounded-xl border border-sky-200 bg-sky-50/30 py-2.5 pl-10 pr-3.5 text-sm text-[#0B1F3A] outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label htmlFor="register-username" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                Username <span className="text-rose-500">*</span>
              </label>
              <div className="relative mt-1.5">
                <AtSign className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="register-username"
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase())}
                  placeholder="rakesh_4821"
                  className="w-full rounded-xl border border-sky-200 bg-sky-50/30 py-2.5 pl-10 pr-3.5 text-sm text-[#0B1F3A] outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                3–30 chars: lowercase letters, numbers, underscores; starts with letter/number.
              </p>
              {usernameStatus === 'checking' && (
                <p className="mt-1 text-[11px] text-blue-600 dark:text-sky-400">
                  Checking username availability...
                </p>
              )}
              {usernameStatus === 'available' && (
                <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  @{normalizeUsername(username)} is available.
                </p>
              )}
              {usernameStatus === 'taken' && (
                <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                  Username already exists. Please choose another username.
                </p>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="register-email" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Email Address
            </label>
            <div className="relative mt-1.5">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="register-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-sky-200 bg-sky-50/30 py-2.5 pl-10 pr-3.5 text-sm text-[#0B1F3A] outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label htmlFor="register-mobile" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Mobile Number
            </label>
            <div className="mt-1.5 flex gap-2">
              <select
                aria-label="Country Code"
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                className="w-36 rounded-xl border border-sky-200 bg-sky-50/30 px-2.5 py-2.5 text-xs font-medium text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              >
                {COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
              <div className="relative flex-1">
                <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="register-mobile"
                  type="tel"
                  autoComplete="tel-national"
                  required
                  value={mobileLocal}
                  onChange={(e) => setMobileLocal(e.target.value)}
                  placeholder="9876543210"
                  className="w-full rounded-xl border border-sky-200 bg-sky-50/30 py-2.5 pl-10 pr-3.5 text-sm text-[#0B1F3A] outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>
            </div>
          </div>

          {selectedRole === 'freelancer' && (
            <div className="space-y-2.5">
              <label htmlFor="register-skill" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                Primary Skill
              </label>
              <select
                id="register-skill"
                value={primarySkill}
                onChange={(e) => setPrimarySkill(e.target.value)}
                className="w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2.5 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              >
                {FREELANCER_PRIMARY_SKILLS.map((skill) => (
                  <option key={skill} value={skill}>
                    {skill}
                  </option>
                ))}
              </select>

              {primarySkill === 'Other' && (
                <input
                  type="text"
                  value={customSkill}
                  onChange={(e) => setCustomSkill(e.target.value)}
                  placeholder="Specify your primary skill"
                  className="w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2.5 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              )}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="register-password" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                Password
              </label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="register-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 8 chars"
                  className="w-full rounded-xl border border-sky-200 bg-sky-50/30 py-2.5 pl-10 pr-9 text-sm text-[#0B1F3A] outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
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

            <div>
              <label htmlFor="register-confirm" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
                Confirm Password
              </label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="register-confirm"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full rounded-xl border border-sky-200 bg-sky-50/30 py-2.5 pl-10 pr-9 text-sm text-[#0B1F3A] outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-500 dark:text-slate-400">Password strength</span>
              <span className="font-semibold text-[#0B1F3A] dark:text-slate-200">{strength.label}</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {[1, 2, 3, 4].map((step) => (
                <div
                  key={step}
                  className={`h-1.5 rounded-full transition-colors ${
                    strength.score >= step ? strength.barColor : 'bg-slate-200 dark:bg-slate-700'
                  }`}
                />
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || !isConfigured}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
            {submitting
              ? 'Creating account...'
              : `Register as ${selectedRole === 'client' ? 'Client' : 'Freelancer'}`}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-600 dark:text-slate-400">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-blue-700 hover:underline dark:text-sky-300">
            Sign in
          </Link>
        </p>
      </section>
    </main>
  );
}
