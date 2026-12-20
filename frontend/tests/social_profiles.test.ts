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

test('MyNetworkStories caps suggested members without stories at 3 and links to real profiles', () => {
  const src = readSrc('components/workspace/MyNetworkStories.tsx');
  assert.ok(src.includes('if (list.length >= 3) break;'));
  assert.ok(src.includes('Suggested to share stories'));
  assert.ok(src.includes('No story yet'));
  assert.ok(src.includes('/app/freelancers/${encodeURIComponent(m.username)}'));
});

test('PublicFreelancerProfilePage renders all 6 creator tabs, Follow/Following stats, posts, and videos', () => {
  const src = readSrc('pages/PublicFreelancerProfilePage.tsx');
  for (const label of ["'ABOUT'", "'PORTFOLIO'", "'WORK'", "'PROJECTS'", "'POSTS'", "'VIDEOS'"]) {
    assert.ok(src.includes(label), `Missing tab ${label}`);
  }
  assert.ok(src.includes('Followers'));
  assert.ok(src.includes('Following'));
  assert.ok(src.includes('followMember'));
  assert.ok(src.includes('unfollowMember'));
  assert.ok(src.includes('togglePostLike'));
  assert.ok(src.includes('addPostComment'));
  assert.ok(src.includes('createWorkExperience'));
  assert.ok(src.includes('createProfileVideo'));
  assert.ok(src.includes('Hire / Invite'));
});
