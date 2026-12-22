import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  _resetAuthTokenStateForTests,
  fetchWithAuthRetry,
  getJwtExpirySeconds,
  isTokenExpiringSoon,
  type AuthTokenDeps,
} from '../src/lib/authToken.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function makeJwt(expSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'user-1', exp: expSeconds })).toString('base64url');
  return `${header}.${payload}.signature`;
}

test('getJwtExpirySeconds and isTokenExpiringSoon parse JWT expiry accurately', () => {
  const now = 1_700_000_000;
  const fresh = makeJwt(now + 600);
  const expiring = makeJwt(now + 10);
  const expired = makeJwt(now - 5);

  assert.equal(getJwtExpirySeconds(fresh), now + 600);
  assert.equal(isTokenExpiringSoon(fresh, 30, () => now), false);
  assert.equal(isTokenExpiringSoon(expiring, 30, () => now), true);
  assert.equal(isTokenExpiringSoon(expired, 30, () => now), true);
  assert.equal(isTokenExpiringSoon('not-a-jwt', 30, () => now), false);
});

test('valid access token succeeds without triggering refresh', async () => {
  _resetAuthTokenStateForTests();
  const now = 1_700_000_000;
  const validToken = makeJwt(now + 600);
  let refreshCount = 0;
  let signOutCount = 0;
  const sentTokens: string[] = [];

  const deps: AuthTokenDeps = {
    nowSeconds: () => now,
    getSession: async () => ({ access_token: validToken, expires_at: now + 600 }),
    refreshSession: async () => {
      refreshCount += 1;
      return null;
    },
    signOut: async () => {
      signOutCount += 1;
    },
  };

  const { response, tokenUsed } = await fetchWithAuthRetry(
    async (tok) => {
      sentTokens.push(tok);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
    'stale-react-token',
    deps,
  );

  assert.equal(response.status, 200);
  assert.equal(tokenUsed, validToken);
  assert.deepEqual(sentTokens, [validToken]);
  assert.equal(refreshCount, 0);
  assert.equal(signOutCount, 0);
});

test('expired access token triggers proactive refresh before sending request', async () => {
  _resetAuthTokenStateForTests();
  const now = 1_700_000_000;
  const expiredToken = makeJwt(now - 60);
  const newToken = makeJwt(now + 3600);
  let refreshCount = 0;
  const sentTokens: string[] = [];

  const deps: AuthTokenDeps = {
    nowSeconds: () => now,
    getSession: async () => ({ access_token: expiredToken, expires_at: now - 60 }),
    refreshSession: async () => {
      refreshCount += 1;
      return { access_token: newToken, expires_at: now + 3600 };
    },
    signOut: async () => {},
  };

  const { response, tokenUsed } = await fetchWithAuthRetry(
    async (tok) => {
      sentTokens.push(tok);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
    expiredToken,
    deps,
  );

  assert.equal(response.status, 200);
  assert.equal(tokenUsed, newToken);
  assert.deepEqual(sentTokens, [newToken]);
  assert.equal(refreshCount, 1);
});

test('HTTP 401 triggers one controlled refresh and retries request once with new token', async () => {
  _resetAuthTokenStateForTests();
  const now = 1_700_000_000;
  const oldToken = makeJwt(now + 600);
  const newToken = makeJwt(now + 3600);
  let refreshCount = 0;
  let signOutCount = 0;
  const sentTokens: string[] = [];

  const deps: AuthTokenDeps = {
    nowSeconds: () => now,
    getSession: async () => ({ access_token: oldToken, expires_at: now + 600 }),
    refreshSession: async () => {
      refreshCount += 1;
      return { access_token: newToken, expires_at: now + 3600 };
    },
    signOut: async () => {
      signOutCount += 1;
    },
  };

  const { response, tokenUsed } = await fetchWithAuthRetry(
    async (tok) => {
      sentTokens.push(tok);
      if (tok === oldToken) return new Response(JSON.stringify({ detail: 'expired' }), { status: 401 });
      return new Response(JSON.stringify({ connections: [] }), { status: 200 });
    },
    oldToken,
    deps,
  );

  assert.equal(response.status, 200);
  assert.equal(tokenUsed, newToken);
  assert.deepEqual(sentTokens, [oldToken, newToken]);
  assert.equal(refreshCount, 1);
  assert.equal(signOutCount, 0);
});

test('invalid refresh token or persistent 401 signs out once without infinite retries', async () => {
  _resetAuthTokenStateForTests();
  const now = 1_700_000_000;
  const oldToken = makeJwt(now + 600);
  let refreshCount = 0;
  let signOutCount = 0;
  let fetchCount = 0;

  const deps: AuthTokenDeps = {
    nowSeconds: () => now,
    getSession: async () => ({ access_token: oldToken, expires_at: now + 600 }),
    refreshSession: async () => {
      refreshCount += 1;
      return null;
    },
    signOut: async () => {
      signOutCount += 1;
    },
  };

  const { response } = await fetchWithAuthRetry(
    async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ detail: 'invalid' }), { status: 401 });
    },
    oldToken,
    deps,
  );

  assert.equal(response.status, 401);
  assert.equal(fetchCount, 1);
  assert.equal(refreshCount, 1);
  assert.equal(signOutCount, 1);
});

test('concurrent requests share a single refresh call (no refresh race)', async () => {
  _resetAuthTokenStateForTests();
  const now = 1_700_000_000;
  const expiredToken = makeJwt(now - 10);
  const refreshedToken = makeJwt(now + 3600);
  let refreshCount = 0;

  const deps: AuthTokenDeps = {
    nowSeconds: () => now,
    getSession: async () => ({ access_token: expiredToken, expires_at: now - 10 }),
    refreshSession: async () => {
      refreshCount += 1;
      await new Promise((r) => setTimeout(r, 25));
      return { access_token: refreshedToken, expires_at: now + 3600 };
    },
    signOut: async () => {},
  };

  const results = await Promise.all([
    fetchWithAuthRetry(async (tok) => new Response(tok, { status: 200 }), expiredToken, deps),
    fetchWithAuthRetry(async (tok) => new Response(tok, { status: 200 }), expiredToken, deps),
    fetchWithAuthRetry(async (tok) => new Response(tok, { status: 200 }), expiredToken, deps),
  ]);

  assert.equal(refreshCount, 1);
  for (const r of results) {
    assert.equal(r.tokenUsed, refreshedToken);
    assert.equal(r.response.status, 200);
  }
});

test('dashboards suppress empty states on error and provide Retry, and AuthContext handles lifecycle events', () => {
  const clientDash = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'pages', 'ClientDashboardPage.tsx'),
    'utf8',
  );
  const freelancerDash = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'pages', 'FreelancerDashboardPage.tsx'),
    'utf8',
  );
  const authCtx = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'contexts', 'AuthContext.tsx'),
    'utf8',
  );

  assert.ok(clientDash.includes(') : error ? null : ('));
  assert.ok(clientDash.includes('onClick={() => void loadHome()}'));
  assert.ok(freelancerDash.includes(') : error ? null : ('));
  assert.ok(freelancerDash.includes('onClick={() => void loadDashboard()}'));

  assert.ok(authCtx.includes("event === 'INITIAL_SESSION'"));
  assert.ok(authCtx.includes("event === 'TOKEN_REFRESHED'"));
  assert.ok(authCtx.includes("event === 'SIGNED_IN' || event === 'USER_UPDATED'"));
  assert.ok(authCtx.includes("event === 'SIGNED_OUT'"));
});
