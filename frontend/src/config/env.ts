const rawApiBaseUrl = ((import.meta.env?.VITE_API_BASE_URL as string | undefined) || '')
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

export function resolveApiBaseUrl(
  rawUrl: string = rawApiBaseUrl,
  devMode: boolean = isDevBuild,
  _browserOnLocalhost: boolean = isBrowserOnLocalhost(),
): { apiBaseUrl: string; apiConfigError: string | null } {
  let normalized = rawUrl.trim().replace(/\/+$/, '');
  if (devMode) {
    // Mirror production: use same-origin relative /api/* routes so the Vite dev proxy
    // forwards requests to http://127.0.0.1:8000 unless an explicit override is provided.
    if (!rawApiUrlPresent(normalized) || normalized === '/api') {
      return {
        apiBaseUrl: '',
        apiConfigError: null,
      };
    }
    if (normalized.endsWith('/api')) {
      normalized = normalized.slice(0, -4).replace(/\/+$/, '');
    }
    return {
      apiBaseUrl: normalized,
      apiConfigError: null,
    };
  }

  // Unified single-domain Vercel deployment: default to same-origin (/api/*) when unset or '/api'.
  if (!rawApiUrlPresent(normalized) || normalized === '/api') {
    return {
      apiBaseUrl: '',
      apiConfigError: null,
    };
  }

  if (pointsToLocalhost(normalized)) {
    return {
      apiBaseUrl: '',
      apiConfigError:
        'VITE_API_BASE_URL is still pointing to localhost in production. Remove it for same-origin /api or set your deployed backend URL.',
    };
  }

  // Avoid double '/api/api/...' if someone configured a full URL ending in '/api'.
  if (normalized.endsWith('/api')) {
    normalized = normalized.slice(0, -4).replace(/\/+$/, '');
  }

  return {
    apiBaseUrl: normalized,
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
  appName: (import.meta.env?.VITE_APP_NAME as string | undefined)?.trim() || 'TwinBridge AI',
  supabaseUrl: (import.meta.env?.VITE_SUPABASE_URL as string | undefined)?.trim() || '',
  supabasePublishableKey: (import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() || '',
} as const;
