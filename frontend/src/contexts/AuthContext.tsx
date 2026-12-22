import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { env } from '../config/env';
import { isSupabaseConfigured, supabase, supabaseConfigError } from '../lib/supabase';
import {
  fetchAuthCapabilities,
  fetchMeWithToken,
  loginWithIdentifier,
  registerAccountWithBackend,
} from '../services/api';
import type {
  AuthCapabilitiesResponse,
  BackendVerifiedUser,
  ProfileUpdateInput,
  UserProfile,
  UserRole,
} from '../types/auth';
import { isValidUsername, normalizeUsername } from '../utils/validation';

interface SignUpInput {
  fullName: string;
  username: string;
  email: string;
  mobileNumber: string;
  password: string;
  role: UserRole;
  primarySkill?: string;
}

interface SignUpResult {
  needsEmailVerification: boolean;
  email: string;
  username: string;
  role: UserRole;
  message: string;
}

interface SignInInput {
  identifier: string;
  password: string;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  role: UserRole | null;
  loading: boolean;
  profileLoading: boolean;
  profileError: string | null;
  isConfigured: boolean;
  configError: string | null;
  apiConfigError: string | null;
  capabilities: AuthCapabilitiesResponse | null;
  isPasswordRecovery: boolean;
  sessionExpired: boolean;
  signUp: (input: SignUpInput) => Promise<SignUpResult>;
  signIn: (input: SignInInput) => Promise<UserRole>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  updateProfile: (input: ProfileUpdateInput) => Promise<UserProfile>;
  refreshProfile: () => Promise<UserProfile | null>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const PROFILE_COLUMNS =
  'id, username, full_name, email, mobile_number, role, primary_skill, email_verified, phone_verified, avatar_url, bio, location, skills, profile_completion, created_at, updated_at';

function extractRoleFromMetadata(user: User | null): UserRole | null {
  const raw = user?.user_metadata?.role;
  if (raw === 'client' || raw === 'freelancer') {
    return raw;
  }
  return null;
}

function backendUserToProfile(u: BackendVerifiedUser): UserProfile {
  const nowIso = new Date().toISOString();
  return {
    id: u.id,
    username: u.username || '',
    full_name: u.full_name || u.username || 'TwinBridge User',
    email: u.email,
    mobile_number: u.mobile_number,
    role: u.role,
    primary_skill: u.primary_skill,
    email_verified: u.email_verified,
    phone_verified: u.phone_verified,
    avatar_url: u.avatar_url,
    bio: u.bio || '',
    location: u.location || '',
    skills: u.skills || [],
    profile_completion: u.profile_completion,
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [profileLoading, setProfileLoading] = useState<boolean>(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<AuthCapabilitiesResponse | null>(null);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(false);
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);
  const manualSignOutRef = useRef<boolean>(false);

  const loadProfile = useCallback(
    async (
      userId: string,
      accessToken?: string | null,
      fallbackBackendUser?: BackendVerifiedUser | null,
    ): Promise<UserProfile | null> => {
      setProfileError(null);
      if (!supabase) {
        if (fallbackBackendUser) {
          return backendUserToProfile(fallbackBackendUser);
        }
        return null;
      }

      const { data, error } = await supabase
        .from('profiles')
        .select(PROFILE_COLUMNS)
        .eq('id', userId)
        .maybeSingle();

      if (data) {
        return data as UserProfile;
      }

      if (error) {
        console.error('Supabase profile query failed:', error.message);
      }

      // Fallback: ask backend /api/auth/me with the caller's verified JWT
      if (accessToken && !env.apiConfigError) {
        try {
          const me = await fetchMeWithToken(accessToken);
          return backendUserToProfile(me);
        } catch (backendErr) {
          const msg = backendErr instanceof Error ? backendErr.message : 'Unable to fetch profile from backend.';
          console.error('Backend /api/auth/me fallback failed:', msg);
          setProfileError(msg);
        }
      }

      if (fallbackBackendUser) {
        return backendUserToProfile(fallbackBackendUser);
      }

      if (error) {
        setProfileError(error.message);
      }
      return null;
    },
    [],
  );

  useEffect(() => {
    if (env.apiConfigError) {
      return;
    }
    void fetchAuthCapabilities()
      .then((caps) => setCapabilities(caps))
      .catch(() => {
        // Backend might be offline during static inspection
      });
  }, []);

  useEffect(() => {
    const client = supabase;
    if (!client) {
      setLoading(false);
      return;
    }

    let isMounted = true;
    let initialResolved = false;

    const applySession = async (nextSession: Session | null, shouldReloadProfile: boolean) => {
      if (!isMounted) return;
      setSession(nextSession);
      setUser(nextSession?.user ?? null);

      if (!nextSession?.user) {
        setProfile(null);
        setProfileLoading(false);
        return;
      }

      if (!shouldReloadProfile) {
        return;
      }

      setProfileLoading(true);
      try {
        const loaded = await loadProfile(nextSession.user.id, nextSession.access_token);
        if (isMounted) {
          setProfile(loaded);
        }
      } finally {
        if (isMounted) {
          setProfileLoading(false);
        }
      }
    };

    const initialize = async () => {
      try {
        const { data, error } = await client.auth.getSession();
        if (error) {
          console.error('Session restoration error:', error.message);
        }
        if (!isMounted) return;
        initialResolved = true;
        await applySession(data.session ?? null, true);
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    void initialize();

    const { data: authListener } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted) return;

      if (event === 'INITIAL_SESSION') {
        // Avoid duplicate startup profile fetch when initialize() already handled it.
        if (!initialResolved) {
          initialResolved = true;
          void applySession(nextSession ?? null, true).finally(() => {
            if (isMounted) setLoading(false);
          });
        }
        return;
      }

      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
        void applySession(nextSession ?? null, false);
        return;
      }

      if (event === 'SIGNED_OUT') {
        setIsPasswordRecovery(false);
        setSessionExpired(!manualSignOutRef.current);
        manualSignOutRef.current = false;
        void applySession(null, false);
        return;
      }

      if (event === 'TOKEN_REFRESHED') {
        setSessionExpired(false);
        // Token rotation updates session/token without flickering profile loading state.
        void applySession(nextSession ?? null, false);
        return;
      }

      if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
        setSessionExpired(false);
        void applySession(nextSession ?? null, true);
        return;
      }

      void applySession(nextSession ?? null, false);
    });

    return () => {
      isMounted = false;
      authListener.subscription.unsubscribe();
    };
  }, [loadProfile]);

  const signUp = useCallback(
    async ({
      fullName,
      username,
      email,
      mobileNumber,
      password,
      role,
      primarySkill,
    }: SignUpInput): Promise<SignUpResult> => {
      if (!supabase) {
        throw new Error(supabaseConfigError || 'Supabase is not configured.');
      }

      const normalizedUsername = normalizeUsername(username);
      if (!normalizedUsername) {
        throw new Error('Username is required.');
      }
      if (!isValidUsername(normalizedUsername)) {
        throw new Error(
          'Username must be 3–30 characters (lowercase letters, numbers, underscores) and start with a letter or number.',
        );
      }

      const registered = await registerAccountWithBackend({
        full_name: fullName.trim(),
        username: normalizedUsername,
        email: email.trim().toLowerCase(),
        password,
        mobile_number: mobileNumber.trim(),
        role,
        ...(role === 'freelancer' && primarySkill ? { primary_skill: primarySkill.trim() } : {}),
      });

      return {
        needsEmailVerification: false,
        email: registered.email,
        username: registered.username,
        role: registered.role,
        message: registered.message,
      };
    },
    [],
  );

  const signIn = useCallback(
    async ({ identifier, password }: SignInInput): Promise<UserRole> => {
      if (!supabase) {
        throw new Error(supabaseConfigError || 'Supabase is not configured.');
      }

      const trimmed = identifier.trim();
      setSessionExpired(false);
      setProfileError(null);

      if (trimmed.includes('@')) {
        let authData: { session: Session | null; user: User | null };
        let authErr: { message?: string } | null = null;
        try {
          const res = await supabase.auth.signInWithPassword({
            email: trimmed.toLowerCase(),
            password,
          });
          authData = { session: res.data.session, user: res.data.user };
          authErr = res.error;
        } catch (networkErr) {
          const reason = networkErr instanceof Error ? networkErr.message : 'Network error';
          throw new Error(`Unable to contact authentication service: ${reason}`);
        }

        if (authErr || !authData.user || !authData.session) {
          const rawMsg = authErr?.message || '';
          const msg = rawMsg.toLowerCase();
          if (msg.includes('email not confirmed')) {
            throw new Error(
              'This legacy account is awaiting activation in Supabase Auth. Please contact support.',
            );
          }
          if (msg.includes('fetch') || msg.includes('network') || msg.includes('failed to fetch')) {
            throw new Error(
              `Unable to reach Supabase Auth (${env.supabaseUrl}): ${rawMsg || 'Failed to fetch'}. Verify VITE_SUPABASE_URL and network/CORS settings.`,
            );
          }
          if (msg.includes('invalid login credentials') || msg.includes('invalid')) {
            throw new Error('Invalid username/email or password.');
          }
          throw new Error(rawMsg || 'Invalid username/email or password.');
        }

        setProfileLoading(true);
        try {
          setSession(authData.session);
          setUser(authData.user);
          const loaded = await loadProfile(authData.user.id, authData.session.access_token);
          setProfile(loaded);
          const resolvedRole = loaded?.role ?? extractRoleFromMetadata(authData.user);
          if (!resolvedRole) {
            throw new Error(
              'Signed in, but your profile or account role could not be found. Please refresh or contact support.',
            );
          }
          return resolvedRole;
        } finally {
          setProfileLoading(false);
        }
      }

      // Username + Password login: resolve username -> email securely on FastAPI backend
      const loginData = await loginWithIdentifier(trimmed, password);
      const { data: sessionData, error: sessionErr } = await supabase.auth.setSession({
        access_token: loginData.access_token,
        refresh_token: loginData.refresh_token,
      });

      if (sessionErr || !sessionData.user) {
        throw new Error(sessionErr?.message || 'Unable to establish authenticated session.');
      }

      setProfileLoading(true);
      try {
        setSession(sessionData.session);
        setUser(sessionData.user);
        const loaded = await loadProfile(
          sessionData.user.id,
          loginData.access_token,
          loginData.user,
        );
        setProfile(loaded);
        const resolvedRole =
          loaded?.role ?? loginData.user.role ?? extractRoleFromMetadata(sessionData.user);
        if (!resolvedRole) {
          throw new Error(
            'Signed in, but your profile or account role could not be found. Please refresh or contact support.',
          );
        }
        return resolvedRole;
      } finally {
        setProfileLoading(false);
      }
    },
    [loadProfile],
  );

  const signOut = useCallback(async () => {
    manualSignOutRef.current = true;
    setSessionExpired(false);
    setProfileError(null);
    try {
      if (supabase) {
        await supabase.auth.signOut();
      }
    } finally {
      setSession(null);
      setUser(null);
      setProfile(null);
      setProfileLoading(false);
      setIsPasswordRecovery(false);
    }
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    if (!supabase) {
      throw new Error(supabaseConfigError || 'Supabase is not configured.');
    }

    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });

    if (error) {
      throw new Error(error.message);
    }
  }, []);

  const updatePassword = useCallback(async (newPassword: string) => {
    if (!supabase) {
      throw new Error(supabaseConfigError || 'Supabase is not configured.');
    }

    const { error } = await supabase.auth.updateUser({
      password: newPassword,
    });

    if (error) {
      throw new Error(error.message);
    }
    setIsPasswordRecovery(false);
  }, []);

  const updateProfile = useCallback(
    async (input: ProfileUpdateInput): Promise<UserProfile> => {
      if (!supabase || !user) {
        throw new Error('You must be signed in to update your profile.');
      }

      const { data, error } = await supabase
        .from('profiles')
        .update(input)
        .eq('id', user.id)
        .select(PROFILE_COLUMNS)
        .single();

      if (error) {
        throw new Error(error.message);
      }

      const updated = data as UserProfile;
      setProfile(updated);
      return updated;
    },
    [user],
  );

  const refreshProfile = useCallback(async (): Promise<UserProfile | null> => {
    if (!user) return null;
    setProfileLoading(true);
    try {
      const loaded = await loadProfile(user.id, session?.access_token);
      setProfile(loaded);
      return loaded;
    } finally {
      setProfileLoading(false);
    }
  }, [loadProfile, session?.access_token, user]);

  const resolvedRole = profile?.role ?? extractRoleFromMetadata(user);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user,
      profile,
      role: resolvedRole,
      loading,
      profileLoading,
      profileError,
      isConfigured: isSupabaseConfigured,
      configError: supabaseConfigError,
      apiConfigError: env.apiConfigError,
      capabilities,
      isPasswordRecovery,
      sessionExpired,
      signUp,
      signIn,
      signOut,
      requestPasswordReset,
      updatePassword,
      updateProfile,
      refreshProfile,
    }),
    [
      session,
      user,
      profile,
      resolvedRole,
      loading,
      profileLoading,
      profileError,
      capabilities,
      isPasswordRecovery,
      sessionExpired,
      signUp,
      signIn,
      signOut,
      requestPasswordReset,
      updatePassword,
      updateProfile,
      refreshProfile,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return ctx;
}

export function getDashboardPathForRole(role: UserRole | null): string {
  if (role === 'client') return '/client/dashboard';
  if (role === 'freelancer') return '/freelancer/dashboard';
  return '/login';
}
