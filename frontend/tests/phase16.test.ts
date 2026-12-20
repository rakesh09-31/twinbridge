import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { computeMessageDeliveryStatus, validateChatMessageDraft } from '../src/utils/chat.ts';
import type { ChatMessage, ConversationReadState } from '../src/types/chat.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_DIR = path.resolve(__dirname, '..', 'src');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_DIR, relPath), 'utf8');
}

test('Phase 16: ClientChatWorkspacePage and MessagesPage use full-viewport responsive layout', () => {
  const workspacePage = readSrc('pages/ClientChatWorkspacePage.tsx');
  assert.ok(workspacePage.includes('h-[calc(100dvh-3.5rem)]'));
  assert.ok(workspacePage.includes('w-full'));
  assert.equal(workspacePage.includes('max-w-[1100px]'), false);
  assert.equal(workspacePage.includes('My AI Twin'), false);

  const messagesPage = readSrc('pages/MessagesPage.tsx');
  assert.ok(messagesPage.includes('h-[calc(100dvh-3.5rem)]'));
  assert.ok(messagesPage.includes('w-full'));
  assert.equal(messagesPage.includes('max-w-[960px]'), false);

  const navbar = readSrc('components/Navbar.tsx');
  assert.ok(navbar.includes('/client/workspace'));
  assert.ok(navbar.includes('max-w-none'));
});

test('Phase 16: FreelancerWorkspacePanel enforces EXACTLY two tabs (Human Chat & Freelancer AI)', () => {
  const panel = readSrc('components/workspace/FreelancerWorkspacePanel.tsx');
  assert.ok(panel.includes("type WorkspaceTab = 'human' | 'freelancer_ai';"));
  assert.ok(panel.includes('Human Chat'));
  assert.ok(panel.includes('Freelancer AI'));
  assert.ok(panel.includes('Personal AI Assistant'));
  assert.ok(panel.includes('grid-cols-2'));
  assert.ok(panel.includes('Project Details'));

  // Zero 3rd tab, zero My AI Twin tab in collaboration workspace
  assert.equal(panel.includes('my_ai_twin'), false);
  assert.equal(panel.includes('My AI Twin'), false);
  assert.equal(panel.includes('ClientAiTwinTab'), false);
  assert.equal(panel.includes('grid-cols-3'), false);
});

test('Phase 16: DirectHumanChatTab supports avatars, delivery indicators, typing, presence, attachments, and Enter/Shift+Enter', () => {
  const humanTab = readSrc('components/workspace/DirectHumanChatTab.tsx');
  assert.ok(humanTab.includes('computeMessageDeliveryStatus'));
  assert.ok(humanTab.includes("event: 'typing'"));
  assert.ok(humanTab.includes("on('presence'"));
  assert.ok(humanTab.includes('uploadConversationAttachment'));
  assert.ok(humanTab.includes('e.key === \'Enter\' && !e.shiftKey'));
  assert.ok(humanTab.includes('<textarea'));
  assert.ok(humanTab.includes('handleLoadOlder'));
});

test('Phase 16: FreelancerAiTab renders Markdown/code blocks, streaming, stop control, retry, and 4 starter prompts', () => {
  const aiTab = readSrc('components/workspace/FreelancerAiTab.tsx');
  assert.ok(aiTab.includes('What are your main skills?'));
  assert.ok(aiTab.includes("Explain this freelancer's working approach."));
  assert.ok(aiTab.includes('What technologies does this freelancer prefer?'));
  assert.ok(aiTab.includes('Help me understand the project requirements.'));
  assert.ok(aiTab.includes('<MarkdownMessage'));
  assert.ok(aiTab.includes('streamFreelancerAiAsClient'));
  assert.ok(aiTab.includes('fetchFreelancerAiConversationAsClient'));
  assert.ok(aiTab.includes('confirmFreelancerAiProjectBrief'));
  assert.ok(aiTab.includes('stopGeneration'));
  assert.ok(aiTab.includes('Retry'));
  assert.ok(aiTab.includes('Personal AI Assistant'));
});

test('Phase 16: ClientAiTwinPage & FreelancerAIAssistantPage preserve personal AI clone and memory management without project lock', () => {
  const clientTwinPage = readSrc('pages/ClientAiTwinPage.tsx');
  assert.ok(clientTwinPage.includes('fetchClientAiConversations'));
  assert.ok(clientTwinPage.includes('deleteClientAiConversation'));
  assert.ok(clientTwinPage.includes('<PersonalMemoryManager'));
  assert.ok(clientTwinPage.includes('project_id: selectedProjectId || null'));
  assert.ok(clientTwinPage.includes('fullScreenChat'));
  assert.ok(clientTwinPage.includes('<PersonalTwinChatShell'));
  assert.ok(clientTwinPage.includes('<PersonalTwinMemoryModal'));
  assert.equal(clientTwinPage.includes('disabled={sending || !selectedProjectId}'), false);
  // Ensure old dashboard clutter is removed from main chatbot pages
  assert.equal(clientTwinPage.includes('LEARNED PREFERENCES'), false);
  assert.equal(clientTwinPage.includes('Confirmed Profile ('), false);

  const freelancerPage = readSrc('pages/FreelancerAIAssistantPage.tsx');
  assert.ok(freelancerPage.includes('<PersonalMemoryManager'));
  assert.ok(freelancerPage.includes('fullScreenChat'));
  assert.ok(freelancerPage.includes('<PersonalTwinChatShell'));
  assert.ok(freelancerPage.includes('<PersonalTwinMemoryModal'));
  assert.equal(freelancerPage.includes('Recent AI Conversations'), false);
  assert.equal(freelancerPage.includes('Upcoming Deadlines'), false);

  const chatShell = readSrc('components/ai/PersonalTwinChatShell.tsx');
  assert.ok(chatShell.includes('My AI Twin'));
  assert.ok(chatShell.includes('New chat'));
  assert.ok(chatShell.includes('Stop Questions'));
  assert.ok(chatShell.includes('Pause'));
  assert.ok(chatShell.includes('Resume Learning'));
  assert.ok(chatShell.includes('<MarkdownMessage'));
  assert.ok(chatShell.includes("e.key === 'Enter' && !e.shiftKey"));
  assert.ok(chatShell.includes('flex-1 overflow-y-auto') || chatShell.includes('min-h-0 flex-1 overflow-y-auto'));

  const portalLayout = readSrc('components/PortalLayout.tsx');
  assert.ok(portalLayout.includes('fullScreenChat'));
  assert.ok(portalLayout.includes('h-[calc(100dvh-3.5rem)]'));
  assert.ok(portalLayout.includes('pb-16'));

  const memMgr = readSrc('components/ai/PersonalMemoryManager.tsx');
  assert.ok(memMgr.includes('resolvePersonalMemoryConflict'));
  assert.ok(memMgr.includes('analyzePersonalReference'));
  assert.ok(memMgr.includes('analyzePersonalZipOrDoc'));
  assert.ok(memMgr.includes('Replace Old Permanently'));
  assert.ok(memMgr.includes('Current Project Only'));
  assert.ok(memMgr.includes('pending_questions'));

  const markdown = readSrc('components/chat/MarkdownMessage.tsx');
  assert.ok(markdown.includes('Copy'));
  assert.ok(markdown.includes('navigator.clipboard'));
});

test('Phase 16: delivery status helper distinguishes sent, delivered, and read accurately', () => {
  const msg: ChatMessage = {
    id: 'msg-1',
    conversation_id: 'conv-1',
    project_id: 'proj-1',
    sender_id: 'client-1',
    sender_type: 'client',
    is_ai_generated: false,
    content: 'Hello freelancer!',
    message_type: 'text',
    created_at: '2026-12-08T10:00:00Z',
  };

  assert.equal(computeMessageDeliveryStatus(msg, [], 'client-1'), 'sent');

  const deliveredState: ConversationReadState[] = [
    {
      conversation_id: 'conv-1',
      user_id: 'freelancer-1',
      last_delivered_at: '2026-12-08T10:01:00Z',
      last_read_at: null,
    },
  ];
  assert.equal(computeMessageDeliveryStatus(msg, deliveredState, 'client-1'), 'delivered');

  const readState: ConversationReadState[] = [
    {
      conversation_id: 'conv-1',
      user_id: 'freelancer-1',
      last_delivered_at: '2026-12-08T10:01:00Z',
      last_read_at: '2026-12-08T10:02:00Z',
    },
  ];
  assert.equal(computeMessageDeliveryStatus(msg, readState, 'client-1'), 'read');
  assert.equal(validateChatMessageDraft('Hello', false), null);
});

test('Production Auth & Vercel Fixes: RegisterPage hooks order, AuthContext fallback, ProtectedRoute anti-loop, and vercel configs', () => {
  const registerPage = readSrc('pages/RegisterPage.tsx');
  const firstEffectIdx = registerPage.indexOf('useEffect(');
  const firstConditionalReturnIdx = registerPage.indexOf('if (authLoading');
  assert.ok(firstEffectIdx > 0 && firstConditionalReturnIdx > firstEffectIdx, 'useEffect must run before conditional returns');
  assert.ok(registerPage.includes('await signIn({ identifier: result.email, password })'));

  const authCtx = readSrc('contexts/AuthContext.tsx');
  assert.ok(authCtx.includes('manualSignOutRef'));
  assert.ok(authCtx.includes('fetchMeWithToken'));
  assert.ok(authCtx.includes('profileLoading'));
  assert.ok(authCtx.includes('if (!resolvedRole)'));

  const protectedRoute = readSrc('components/ProtectedRoute.tsx');
  assert.ok(protectedRoute.includes('profileLoading'));
  assert.ok(protectedRoute.includes('Profile Not Found'));

  const envFile = readSrc('config/env.ts');
  assert.ok(envFile.includes('apiConfigError'));
  assert.ok(envFile.includes('pointsToLocalhost'));
});
