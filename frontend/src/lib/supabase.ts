import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env';
import { setDefaultAuthTokenDeps } from './authToken';

function validateSupabaseEnv(): string | null {
  if (!env.supabaseUrl || !env.supabasePublishableKey) {
    return 'Supabase environment variables (VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY) are not configured yet.';
  }
  try {
    const parsed = new URL(env.supabaseUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return 'VITE_SUPABASE_URL must start with https:// or http://.';
    }
  } catch {
    return 'VITE_SUPABASE_URL is not a valid URL.';
  }
  if (env.supabasePublishableKey.startsWith('sb_secret_')) {
    return 'VITE_SUPABASE_PUBLISHABLE_KEY must not contain a Supabase secret key.';
  }
  return null;
}

export const supabaseConfigError: string | null = validateSupabaseEnv();
export const isSupabaseConfigured = supabaseConfigError === null;

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(env.supabaseUrl, env.supabasePublishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

if (supabase) {
  const client = supabase;
  setDefaultAuthTokenDeps({
    getSession: async () => {
      const { data, error } = await client.auth.getSession();
      if (error || !data?.session) return null;
      return {
        access_token: data.session.access_token,
        expires_at: data.session.expires_at ?? null,
      };
    },
    refreshSession: async () => {
      const { data, error } = await client.auth.refreshSession();
      if (error || !data?.session) return null;
      return {
        access_token: data.session.access_token,
        expires_at: data.session.expires_at ?? null,
      };
    },
    signOut: async () => {
      await client.auth.signOut().catch(() => {});
    },
  });
}

export interface FrontendSupabaseCheck {
  initialized: boolean;
  reachable: boolean;
  message: string;
}

export async function verifyFrontendSupabaseConnection(): Promise<FrontendSupabaseCheck> {
  if (!supabase) {
    return {
      initialized: false,
      reachable: false,
      message: supabaseConfigError || 'Supabase client is not initialized.',
    };
  }

  try {
    const { error } = await supabase.auth.getSession();
    if (error) {
      return {
        initialized: true,
        reachable: false,
        message: `Supabase client session check failed: ${error.message}`,
      };
    }

    const baseUrl = env.supabaseUrl.replace(/\/+$/, '');
    const resp = await fetch(`${baseUrl}/auth/v1/settings`, {
      method: 'GET',
      headers: {
        apikey: env.supabasePublishableKey,
      },
    });

    if (!resp.ok) {
      return {
        initialized: true,
        reachable: false,
        message: `Supabase publishable key check returned HTTP ${resp.status}.`,
      };
    }

    return {
      initialized: true,
      reachable: true,
      message: 'Supabase JS client initialized and project Auth API is reachable.',
    };
  } catch (err) {
    return {
      initialized: true,
      reachable: false,
      message: err instanceof Error ? err.message : 'Unable to reach Supabase from browser.',
    };
  }
}
