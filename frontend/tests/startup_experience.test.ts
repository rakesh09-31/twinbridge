import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_DIR = path.resolve(__dirname, '..', 'src');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_DIR, relPath), 'utf8');
}

test('LoadingDots renders exactly three sequential animated dots with accessibility attributes', () => {
  const src = readSrc('components/LoadingDots.tsx');
  const dotMatches = src.match(/tb-loading-dot/g) ?? [];
  assert.equal(dotMatches.length, 3, 'Expected exactly 3 loading dots');
  assert.ok(src.includes('role="status"'));
  assert.ok(src.includes('aria-live="polite"'));
});

test('SplashScreen displays official TwinBridge AI logo, title, subtitle, and LoadingDots', () => {
  const src = readSrc('components/SplashScreen.tsx');
  assert.ok(src.includes('tb-hero-gradient'));
  assert.ok(src.includes('<Bot'));
  assert.ok(src.includes('TwinBridge AI'));
  assert.ok(
    src.includes('An Autonomous Dual-Agent Platform for Intelligent Client–Freelancer Collaboration'),
  );
  assert.ok(src.includes('<LoadingDots'));
  assert.ok(src.includes('dark:from-[#050505]'));
  assert.ok(src.includes('from-slate-50'));
});

test('index.css defines splash and three-dot keyframes and respects prefers-reduced-motion', () => {
  const css = readSrc('index.css');
  assert.ok(css.includes('@keyframes tb-splash-logo-in'));
  assert.ok(css.includes('@keyframes tb-dot-wave'));
  assert.ok(css.includes('.tb-loading-dot:nth-child(2)'));
  assert.ok(css.includes('.tb-loading-dot:nth-child(3)'));
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
});

test('App startup gate waits for auth session and routes root to /login or role dashboard', () => {
  const appSrc = readSrc('App.tsx');
  assert.ok(appSrc.includes('SPLASH_MIN_DURATION_MS = 1700'));
  assert.ok(appSrc.includes('<SplashScreen'));
  assert.ok(appSrc.includes('const authReady = !authLoading && !(user && profileLoading && !role);'));
  assert.ok(appSrc.includes("navigate('/login', { replace: true })"));
  assert.ok(appSrc.includes('navigate(getDashboardPathForRole(role), { replace: true })'));
});

test('LoginPage displays Welcome Back! heading, supporting text, logo, and Sign In button', () => {
  const loginSrc = readSrc('pages/LoginPage.tsx');
  assert.ok(loginSrc.includes('tb-hero-gradient'));
  assert.ok(loginSrc.includes('Welcome Back!'));
  assert.ok(loginSrc.includes('Sign in to continue your collaboration journey.'));
  assert.ok(loginSrc.includes('Sign In'));
  assert.ok(loginSrc.includes('disabled={submitting || !isConfigured}'));
  assert.ok(loginSrc.includes('Forgot password?'));
  assert.ok(loginSrc.includes('Create an account'));
});
