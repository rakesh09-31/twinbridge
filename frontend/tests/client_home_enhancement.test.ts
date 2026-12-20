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

test('ClientDashboardPage has gradient welcome banner, Your Connections heading, no repeated Connected badge, and realtime sorting', () => {
  const src = readSrc('pages/ClientDashboardPage.tsx');
  assert.ok(src.includes('tb-gradient-text'));
  assert.ok(src.includes('Your Connections ({connections.length})'));
  assert.ok(
    src.includes(
      'People in your professional network. Connect, explore profiles and continue conversations.',
    ),
  );
  assert.equal(src.includes('Connected Freelancers ('), false);
  assert.equal(src.includes('<CheckCircle2 className="h-3 w-3" /> Connected'), false);
  assert.ok(src.includes('sortByRecentChat'));
  assert.ok(src.includes("table: 'messages'"));
  assert.ok(src.includes('onDeleteStory={handleDeleteStory}'));
});

test('MyNetworkStories renders clean Instagram-style single Your story slot, hidden scrollbar, viewer controls, delete confirmation, and Highlights', () => {
  const src = readSrc('components/workspace/MyNetworkStories.tsx');
  assert.ok(src.includes('story-scroll-container'));
  assert.ok(src.includes('Your story'));
  assert.equal(src.includes('Suggested to share stories'), false);
  assert.equal(src.includes('No story yet'), false);
  assert.equal(
    />\s*Add Story\s*</.test(src),
    false,
    'Should not render duplicate separate Add Story label',
  );
  assert.ok(src.includes('Delete Story'));
  assert.ok(src.includes('Add to Highlights'));
  assert.ok(src.includes('Share Story'));
  assert.ok(src.includes("e.key === 'ArrowRight'"));
  assert.ok(src.includes("e.key === 'ArrowLeft'"));
  assert.ok(src.includes("e.key === 'Escape'"));
  assert.ok(src.includes('onMouseDown={handleDragStart}'));
  assert.ok(readSrc('pages/FreelancerDashboardPage.tsx').includes('<MyNetworkStories'));
  assert.ok(readSrc('pages/ClientDashboardPage.tsx').includes('<MyNetworkStories'));
  assert.ok(src.includes('YOUR NETWORK'));
  assert.ok(src.includes('Discover →'));
  assert.equal(src.includes('MAX_VISIBLE_OTHER_MEMBERS'), false, 'Should display ALL connections without cap');
  assert.equal(src.includes('AVATAR_PALETTE'), false, 'Should not use colorful initials backgrounds');
  assert.ok(src.includes('SegmentedRing'));
  assert.ok(src.includes('strokeDasharray="23.8 2.2"'));
  assert.ok(src.includes('{ownGroup && <SegmentedRing tone="own-active" />}'));
  assert.ok(src.includes('{ringTone && <SegmentedRing tone={ringTone} />}'));
  assert.ok(src.includes('#A855F7'));
  assert.ok(src.includes('allOtherEntries.map'));
  assert.ok(src.includes('Connect with people to see their stories here.'));
  assert.ok(readSrc('pages/ClientDashboardPage.tsx').includes("table: 'network_stories'"));
  assert.ok(readSrc('pages/FreelancerDashboardPage.tsx').includes("table: 'network_stories'"));
});

test('index.css defines hidden scrollbar for story-scroll-container and gradient text highlight', () => {
  const css = readSrc('index.css');
  assert.ok(css.includes('.story-scroll-container'));
  assert.ok(css.includes('scrollbar-width: none'));
  assert.ok(css.includes('.story-scroll-container::-webkit-scrollbar'));
  assert.ok(css.includes('.tb-gradient-text'));
});
