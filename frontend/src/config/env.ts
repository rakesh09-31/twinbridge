const rawApiBaseUrl = ((import.meta.env.VITE_API_BASE_URL as string | undefined) || '')
  .trim()
  .replace(/\/+$/, '');

const isDevBuild = Boolean(import.meta.env?.DEV);

function isBrowserOnLocalhost(): boolean {
  if (typeof window === 'undefined' || !window.location?.hostname) {
    return true;
  }
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function pointsToLocalhost(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|\/|$)/i.test(url);
}

function resolveApiBaseUrl(): { apiBaseUrl: string; apiConfigError: string | null } {
  if (isDevBuild) {
    return {
      apiBaseUrl: rawApiBaseUrl || 'http://localhost:8000',
      apiConfigError: null,
    };
  }

  // Production build safety checks (never allow browser on a deployed domain to hit localhost)
  if (!rawApiUrlPresent(rawApiBaseUrl)) {
    return {
      apiBaseUrl: isBrowserOnLocalhost() ? 'http://localhost:8000' : '',
      apiConfigError: isBrowserOnLocalhost()
        ? null
        : 'Backend API URL (VITE_API_BASE_URL) is not configured for production. Set VITE_API_BASE_URL in Vercel and redeploy.',
    };
  }

  if (pointsToLocalhost(rawApiBaseUrl) && !isBrowserOnLocalhost()) {
    return {
      apiBaseUrl: '',
      apiConfigError:
        'VITE_API_BASE_URL is still pointing to localhost in production. Update it to your deployed Vercel backend URL and redeploy.',
    };
  }

  return {
    apiBaseUrl: rawApiBaseUrl,
    apiConfigError: null,
  };
}

function rawApiUrlPresent(url: string): boolean {
  return Boolean(url && url.length > 0);
}

const resolved = resolveApiBaseUrl();

export const env = {
  apiBaseUrl: resolved.apiBaseUrl,
  apiConfigError: resolved.apiConfigError,
  appName: (import.meta.env.VITE_APP_NAME as string | undefined)?.trim() || 'TwinBridge AI',
  supabaseUrl: (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '',
  supabasePublishableKey: (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() || '',
} as const;
