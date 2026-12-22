export interface AuthTokenDeps {
  getSession: () => Promise<{ access_token?: string | null; expires_at?: number | null } | null>;
  refreshSession: () => Promise<{ access_token?: string | null; expires_at?: number | null } | null>;
  signOut: () => Promise<void>;
  nowSeconds?: () => number;
}

const DEFAULT_EXPIRY_SKEW_SECONDS = 30;
let defaultDeps: AuthTokenDeps | null = null;

export function setDefaultAuthTokenDeps(deps: AuthTokenDeps | null): void {
  defaultDeps = deps;
}

function sanitizeToken(token: unknown): string {
  if (typeof token !== 'string') return '';
  const cleaned = token.trim();
  if (!cleaned || cleaned === 'undefined' || cleaned === 'null') return '';
  return cleaned;
}

function decodeBase64Url(input: string): string | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4;
    const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
    return typeof atob === 'function' ? atob(padded) : null;
  } catch {
    return null;
  }
}

export function getJwtExpirySeconds(token: string): number | null {
  const clean = sanitizeToken(token);
  const parts = clean.split('.');
  if (parts.length !== 3) return null;
  const decoded = decodeBase64Url(parts[1]);
  if (!decoded) return null;
  try {
    const payload = JSON.parse(decoded) as { exp?: unknown };
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp : null;
  } catch {
    return null;
  }
}

export function isTokenExpiringSoon(
  token: string,
  skewSeconds: number = DEFAULT_EXPIRY_SKEW_SECONDS,
  nowSeconds: () => number = () => Math.floor(Date.now() / 1000),
): boolean {
  const exp = getJwtExpirySeconds(token);
  if (exp === null) return false;
  return exp <= nowSeconds() + skewSeconds;
}

function getDefaultDeps(): AuthTokenDeps | null {
  return defaultDeps;
}

let inFlightRefresh: Promise<string | null> | null = null;
let inFlightSignOut: Promise<void> | null = null;

/**
 * Reset internal single-flight state (for unit tests only).
 */
export function _resetAuthTokenStateForTests(): void {
  inFlightRefresh = null;
  inFlightSignOut = null;
}

/**
 * Perform a single-flight Supabase session refresh so concurrent API requests
 * share one refresh operation and never overwrite newer sessions with older ones.
 */
export function refreshAccessTokenSingleFlight(deps?: AuthTokenDeps | null): Promise<string | null> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }
  const activeDeps = deps === undefined ? getDefaultDeps() : deps;
  if (!activeDeps) {
    return Promise.resolve(null);
  }

  inFlightRefresh = (async () => {
    try {
      const refreshed = await activeDeps.refreshSession();
      const token = sanitizeToken(refreshed?.access_token);
      return token || null;
    } catch {
      return null;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export function signOutOnce(deps?: AuthTokenDeps | null): Promise<void> {
  if (inFlightSignOut) {
    return inFlightSignOut;
  }
  const activeDeps = deps === undefined ? getDefaultDeps() : deps;
  if (!activeDeps) {
    return Promise.resolve();
  }

  inFlightSignOut = (async () => {
    try {
      await activeDeps.signOut();
    } catch {
      // ignore sign-out transport errors; caller still surfaces session-expired state
    } finally {
      inFlightSignOut = null;
    }
  })();

  return inFlightSignOut;
}

/**
 * Resolve the freshest valid access token from the live Supabase session.
 * Refreshes proactively via single-flight if the current token is expired or near expiry.
 */
export async function resolveFreshAccessToken(
  fallbackToken: string,
  deps?: AuthTokenDeps | null,
): Promise<string> {
  const activeDeps = deps === undefined ? getDefaultDeps() : deps;
  const fallbackClean = sanitizeToken(fallbackToken);
  const nowFn = activeDeps?.nowSeconds || (() => Math.floor(Date.now() / 1000));

  if (!activeDeps) {
    return fallbackClean;
  }

  let sessionToken = '';
  let sessionExpiresAt: number | null = null;
  try {
    const current = await activeDeps.getSession();
    sessionToken = sanitizeToken(current?.access_token);
    sessionExpiresAt = typeof current?.expires_at === 'number' ? current.expires_at : null;
  } catch {
    sessionToken = '';
  }

  const candidate = sessionToken || fallbackClean;
  if (!candidate) {
    return '';
  }

  const expiringBySession =
    sessionToken && sessionExpiresAt !== null && sessionExpiresAt <= nowFn() + DEFAULT_EXPIRY_SKEW_SECONDS;
  const expiringByJwt = isTokenExpiringSoon(candidate, DEFAULT_EXPIRY_SKEW_SECONDS, nowFn);

  if (expiringBySession || expiringByJwt) {
    const refreshed = await refreshAccessTokenSingleFlight(activeDeps);
    if (refreshed) {
      return refreshed;
    }
    // If refresh failed and token is strictly expired (<= now), treat as invalid.
    const exp = getJwtExpirySeconds(candidate);
    if ((sessionExpiresAt !== null && sessionExpiresAt <= nowFn()) || (exp !== null && exp <= nowFn())) {
      await signOutOnce(activeDeps);
      return '';
    }
  }

  return candidate;
}

/**
 * Execute an authenticated fetch with proactive token resolution, single-flight
 * refresh on HTTP 401, and at most one retry. Never loops infinitely.
 */
export async function fetchWithAuthRetry(
  doFetch: (token: string) => Promise<Response>,
  fallbackToken: string,
  deps?: AuthTokenDeps | null,
): Promise<{ response: Response; tokenUsed: string }> {
  const activeDeps = deps === undefined ? getDefaultDeps() : deps;
  const initialToken = await resolveFreshAccessToken(fallbackToken, activeDeps);
  if (!initialToken) {
    throw new Error('SESSION_EXPIRED');
  }

  const firstResponse = await doFetch(initialToken);
  if (firstResponse.status !== 401) {
    return { response: firstResponse, tokenUsed: initialToken };
  }

  if (!activeDeps) {
    return { response: firstResponse, tokenUsed: initialToken };
  }

  const refreshedToken = await refreshAccessTokenSingleFlight(activeDeps);
  if (!refreshedToken || refreshedToken === initialToken) {
    await signOutOnce(activeDeps);
    return { response: firstResponse, tokenUsed: initialToken };
  }

  const retryResponse = await doFetch(refreshedToken);
  if (retryResponse.status === 401) {
    await signOutOnce(activeDeps);
  }
  return { response: retryResponse, tokenUsed: refreshedToken };
}
