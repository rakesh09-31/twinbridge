import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const readSrc = (...parts: string[]) => fs.readFileSync(path.resolve(__dirname, '..', 'src', ...parts), 'utf8');

test('FreelancerDashboardPage removes Recommended Briefs, avoids duplicate Your Network, and adds Recent Chats', () => {
  const src = readSrc('pages', 'FreelancerDashboardPage.tsx');
  assert.equal(src.includes('Recommended Briefs'), false);
  assert.equal(src.includes('exploreFreelancerProjects'), false);
  assert.ok(src.includes('showNetwork={false}'));
  assert.ok(src.includes('Recent Chats'));
  assert.ok(src.includes('fetchConversations'));
  assert.ok(src.includes('MyNetworkStories'));
});

test('PortalLayout freelancer bottom nav uses Home, Explore, Freelancer AI, My Projects, Profile', () => {
  const src = readSrc('components', 'PortalLayout.tsx');
  assert.ok(src.includes("label: 'Freelancer AI', to: '/freelancer/ai-assistant'"));
  assert.ok(src.includes("label: 'My Projects', to: '/freelancer/work'"));
  assert.equal(src.includes("label: 'Jobs', to: '/freelancer/work'"), false);
  assert.equal(src.includes("label: 'Create', to: '/app/create'"), false);
  // Client nav preserved
  assert.ok(src.includes("label: 'AI Client', to: '/client/ai-twin'"));
  assert.ok(src.includes("label: 'Projects', to: '/client/projects'"));
});

test('FreelancerWorkPage uses My Projects heading and Client Workspace dark hover cards', () => {
  const src = readSrc('pages', 'FreelancerWorkPage.tsx');
  assert.ok(src.includes('title="My Projects"'));
  assert.ok(src.includes('hover:border-[#B85CFF]/60'));
  assert.ok(src.includes('dark:hover:bg-[#B85CFF]/[0.05]'));
  assert.ok(src.includes('Open Project'));
});

test('ExplorePage shows DiscoverClientsSection for freelancers with public expectations', () => {
  const explore = readSrc('pages', 'ExplorePage.tsx');
  const discover = readSrc('components', 'DiscoverClientsSection.tsx');
  assert.ok(explore.includes('DiscoverClientsSection'));
  assert.ok(discover.includes('discoverClients'));
  assert.ok(discover.includes('Looking For'));
  assert.ok(discover.includes('public_projects'));
});
