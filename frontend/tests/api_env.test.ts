import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveApiBaseUrl } from '../src/config/env.ts';

test('resolveApiBaseUrl defaults to same-origin empty base in production when unset or /api', () => {
  const unset = resolveApiBaseUrl('', false, false);
  assert.equal(unset.apiBaseUrl, '');
  assert.equal(unset.apiConfigError, null);

  const slashApi = resolveApiBaseUrl('/api', false, false);
  assert.equal(slashApi.apiBaseUrl, '');
  assert.equal(slashApi.apiConfigError, null);

  const slashApiTrailing = resolveApiBaseUrl('/api/', false, false);
  assert.equal(slashApiTrailing.apiBaseUrl, '');
  assert.equal(slashApiTrailing.apiConfigError, null);
});

test('resolveApiBaseUrl uses explicit production URL and avoids double /api prefix', () => {
  const res = resolveApiBaseUrl('https://twinbridge.vercel.app/', false, false);
  assert.equal(res.apiBaseUrl, 'https://twinbridge.vercel.app');
  assert.equal(res.apiConfigError, null);

  const withApi = resolveApiBaseUrl('https://twinbridge.vercel.app/api/', false, false);
  assert.equal(withApi.apiBaseUrl, 'https://twinbridge.vercel.app');
  assert.equal(withApi.apiConfigError, null);
});

test('resolveApiBaseUrl uses same-origin /api via Vite proxy in development mode', () => {
  const unset = resolveApiBaseUrl('', true, true);
  assert.equal(unset.apiBaseUrl, '');
  assert.equal(unset.apiConfigError, null);

  const slashApi = resolveApiBaseUrl('/api', true, true);
  assert.equal(slashApi.apiBaseUrl, '');
  assert.equal(slashApi.apiConfigError, null);

  const explicit = resolveApiBaseUrl('http://localhost:8000/api/', true, true);
  assert.equal(explicit.apiBaseUrl, 'http://localhost:8000');
  assert.equal(explicit.apiConfigError, null);
});

test('resolveApiBaseUrl rejects localhost URL on non-localhost production build', () => {
  const localhost = resolveApiBaseUrl('http://localhost:8000', false, false);
  assert.equal(localhost.apiBaseUrl, '');
  assert.ok(localhost.apiConfigError?.includes('localhost'));

  const localhostPreview = resolveApiBaseUrl('http://localhost:8000', false, true);
  assert.equal(localhostPreview.apiBaseUrl, '');
  assert.ok(localhostPreview.apiConfigError?.includes('localhost'));
});

test('api client rejects invalid tokens, uses redirect manual, and distinguishes deployment protection redirects', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const apiSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'services', 'api.ts'), 'utf8');

  assert.ok(apiSrc.includes("cleanToken === 'undefined' || cleanToken === 'null'"));
  assert.ok(apiSrc.includes("redirect: 'manual'"));
  assert.ok(apiSrc.includes("response.type === 'opaqueredirect'"));
  assert.ok(apiSrc.includes('Vercel Deployment Protection'));
  assert.ok(apiSrc.includes("Your session has expired. Please log in again."));
  assert.ok(apiSrc.includes("'/api/client/connected-freelancers'"));
  assert.equal(apiSrc.includes('Verify VITE_API_BASE_URL is correct'), false);
});

test('FreelancerAiTab does not hardcode qwen3:4b as the provider label', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const src = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'components', 'workspace', 'FreelancerAiTab.tsx'),
    'utf8',
  );
  assert.equal(src.includes('qwen3:4b'), false);
  assert.equal(src.includes('Qwen3:4B'), false);
  assert.ok(src.includes('Gemini'));
});
