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

test('resolveApiBaseUrl falls back to localhost:8000 in development mode', () => {
  const res = resolveApiBaseUrl('', true, true);
  assert.equal(res.apiBaseUrl, 'http://localhost:8000');
  assert.equal(res.apiConfigError, null);
});

test('resolveApiBaseUrl rejects localhost URL on non-localhost production build', () => {
  const localhost = resolveApiBaseUrl('http://localhost:8000', false, false);
  assert.equal(localhost.apiBaseUrl, '');
  assert.ok(localhost.apiConfigError?.includes('localhost'));
});
