import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const readSrc = (...parts: string[]) => fs.readFileSync(path.resolve(__dirname, '..', 'src', ...parts), 'utf8');

test('FreelancerDashboardPage unifies with Client Home, loads accepted connections separately, and shows My Connections', () => {
  const src = readSrc('pages', 'FreelancerDashboardPage.tsx');
  assert.equal(src.includes('Recommended Briefs'), false);
  assert.equal(src.includes('exploreFreelancerProjects'), false);
  assert.equal(src.includes('SocialFeedSection'), false);
  assert.equal(src.includes('fetchFreelancerPortfolio'), false);
  assert.ok(src.includes('<PortalLayout portalRole="freelancer" wide>'));
  assert.ok(src.includes('fetchConnectedClients'));
  assert.ok(src.includes('My Connections ({connections.length})'));
  assert.ok(src.includes('filteredConnections.map'));
  assert.ok(src.includes('/freelancer/workspace/'));
  assert.ok(src.includes('Search connections by name, @username, or project'));
  assert.ok(src.includes('MyNetworkStories'));
});

test('FreelancerClientWorkspacePage provides compact centered Human Chat and Client AI Chat tabs with no sidebar', () => {
  const src = readSrc('pages', 'FreelancerClientWorkspacePage.tsx');
  assert.ok(src.includes('Human Chat'));
  assert.ok(src.includes('Client AI Chat'));
  assert.ok(src.includes('max-w-[760px]'));
  assert.equal(src.includes('DirectUserChatPanel'), false);
  assert.ok(src.includes('createOrGetDirectConversation'));
  assert.ok(src.includes('fetchClientAiHistoryForFreelancer'));
  assert.ok(src.includes('sendClientAiChatForFreelancer'));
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

test('FreelancerWorkPage uses full-width grid, removes empty right panel, and routes to /freelancer/work/:projectId', () => {
  const src = readSrc('pages', 'FreelancerWorkPage.tsx');
  const app = readSrc('App.tsx');
  assert.ok(src.includes('title="My Projects"'));
  assert.ok(src.includes('hover:border-[#B85CFF]/60'));
  assert.ok(src.includes('dark:hover:bg-[#B85CFF]/[0.05]'));
  assert.ok(src.includes('Open Project'));
  assert.ok(src.includes('Pending Invitations'));
  assert.ok(src.includes('View Client'));
  assert.ok(src.includes('Retry'));
  assert.ok(src.includes('Back to My Projects'));
  assert.equal(src.includes('Select an accepted project on the left'), false);
  assert.ok(app.includes('path="/freelancer/work/:projectId"'));
});

test('ExplorePage shows DiscoverClientsSection only for freelancers (no Projects/Portfolios feeds)', () => {
  const explore = readSrc('pages', 'ExplorePage.tsx');
  const discover = readSrc('components', 'DiscoverClientsSection.tsx');
  assert.ok(explore.includes("if (portalRole === 'freelancer')"));
  assert.ok(explore.includes('<DiscoverClientsSection />'));
  assert.ok(discover.includes('discoverClients'));
  assert.ok(discover.includes('Message'));
  assert.ok(discover.includes('Retry'));
  assert.ok(discover.includes('error && clients.length === 0 ? null'));
});
