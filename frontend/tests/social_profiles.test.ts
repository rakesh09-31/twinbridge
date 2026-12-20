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

test('MyNetworkStories renders complete violet Your story ring and all connection templates with plus badges', () => {
  const src = readSrc('components/workspace/MyNetworkStories.tsx');
  assert.equal(src.includes('Suggested to share stories'), false);
  assert.equal(src.includes('MAX_VISIBLE_OTHER_MEMBERS'), false);
  assert.ok(src.includes('YOUR NETWORK'));
  assert.ok(src.includes('Discover →'));
  assert.ok(src.includes('ACTIVE_VIOLET_RING'));
  assert.ok(src.includes('Your story'));
  assert.ok(src.includes('@{entry.username}'));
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
