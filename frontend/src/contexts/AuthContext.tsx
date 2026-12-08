import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase, supabaseConfigError } from '../lib/supabase';
import { fetchAuthCapabilities, loginWithIdentifier, registerAccountWithBackend } from '../services/api';
import type {
  AuthCapabilitiesResponse,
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
  isConfigured: boolean;
  configError: string | null;
  capabilities: AuthCapabilitiesResponse | null;
  isPasswordRecovery: boolean;
  sessionExpired: boolean;
  signUp: (input: SignUpInput) => Promise<SignUpResult>;
  signIn: (input: SignInInput) => Promise<UserRole | null>;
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

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [capabilities, setCapabilities] = useState<AuthCapabilitiesResponse | null>(null);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(false);
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);
  const [manualSignOut, setManualSignOut] = useState<boolean>(false);

  const loadProfile = useCallback(async (userId: string): Promise<UserProfile | null> => {
    if (!supabase) {
      return null;
    }

    const { data, error } = await supabase
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .eq('id', userId)
      .maybeSingle();

    if (error) {
      console.error('Failed to load user profile:', error.message);
      return null;
    }

    return (data as UserProfile | null) ?? null;
  }, []);

  useEffect(() => {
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

    const initialize = async () => {
      try {
        const { data, error } = await client.auth.getSession();
        if (error) {
          console.error('Session restoration error:', error.message);
        }
        const restoredSession = data.session ?? null;
        if (!isMounted) return;

        setSession(restoredSession);
        setUser(restoredSession?.user ?? null);

        if (restoredSession?.user) {
          const loaded = await loadProfile(restoredSession.user.id);
          if (isMounted) {
            setProfile(loaded);
          }
        } else {
          setProfile(null);
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    void initialize();

    const { data: authListener } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted) return;

      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      } else if (event === 'SIGNED_OUT') {
        setIsPasswordRecovery(false);
        setSessionExpired(!manualSignOut);
        setManualSignOut(false);
      } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        setSessionExpired(false);
      }

      setSession(nextSession ?? null);
      setUser(nextSession?.user ?? null);

      if (nextSession?.user) {
        void loadProfile(nextSession.user.id).then((loaded) => {
          if (isMounted) {
            setProfile(loaded);
          }
        });
      } else {
        setProfile(null);
      }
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
        message: registered.message,
      };
    },
    [],
  );

  const signIn = useCallback(
    async ({ identifier, password }: SignInInput): Promise<UserRole | null> => {
      if (!supabase) {
        throw new Error(supabaseConfigError || 'Supabase is not configured.');
      }

      const trimmed = identifier.trim();
      if (trimmed.includes('@')) {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: trimmed.toLowerCase(),
          password,
        });

        if (error) {
          if (error.message.toLowerCase().includes('email not confirmed')) {
            throw new Error(
              'This legacy account is awaiting activation in Supabase Auth. Please contact support.',
            );
          }
          throw new Error('Invalid username/email or password.');
        }

        setSession(data.session);
        setUser(data.user);
        const loaded = await loadProfile(data.user.id);
        setProfile(loaded);
        return loaded?.role ?? extractRoleFromMetadata(data.user);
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

      setSession(sessionData.session);
      setUser(sessionData.user);
      const loaded = await loadProfile(sessionData.user.id);
      setProfile(loaded);
      return loaded?.role ?? loginData.user.role ?? extractRoleFromMetadata(sessionData.user);
    },
    [loadProfile],
  );

  const signOut = useCallback(async () => {
    setManualSignOut(true);
    setSessionExpired(false);
    try {
      if (supabase) {
        await supabase.auth.signOut();
      }
    } finally {
      setSession(null);
      setUser(null);
      setProfile(null);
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
    const loaded = await loadProfile(user.id);
    setProfile(loaded);
    return loaded;
  }, [loadProfile, user]);

  const resolvedRole = profile?.role ?? extractRoleFromMetadata(user);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user,
      profile,
      role: resolvedRole,
      loading,
      isConfigured: isSupabaseConfigured,
      configError: supabaseConfigError,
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
