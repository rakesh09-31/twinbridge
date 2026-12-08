import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateProfileCompletion,
  evaluatePasswordStrength,
  formatE164Phone,
  isValidE164Phone,
  isValidEmail,
  isValidHttpUrl,
  isValidUsername,
  normalizeUsername,
  validateProjectFields,
} from '../src/utils/validation.ts';
import { formatBudgetRange } from '../src/utils/format.ts';
import { formatVoiceDuration, validateVoiceAudioFile } from '../src/utils/communications.ts';
import {
  mergeUniqueMessagesChronological,
  shouldGroupWithPrevious,
  validateChatAttachmentFile,
  validateChatMessageDraft,
} from '../src/utils/chat.ts';

test('normalizeUsername trims and lowercases input', () => {
  assert.equal(normalizeUsername('  Rakesh_4821 '), 'rakesh_4821');
});

test('isValidUsername enforces mandatory 3-30 lowercase alphanumeric/underscore rules', () => {
  assert.equal(isValidUsername('rakesh_4821'), true);
  assert.equal(isValidUsername('Rakesh_4821'), true); // normalized lowercase check
  assert.equal(isValidUsername('a12'), true);
  assert.equal(isValidUsername(''), false);
  assert.equal(isValidUsername('ab'), false);
  assert.equal(isValidUsername('_rakesh'), false);
  assert.equal(isValidUsername('rakesh-4821'), false);
  assert.equal(isValidUsername('rakesh 4821'), false);
  assert.equal(isValidUsername('a'.repeat(31)), false);
});

test('isValidEmail and phone validation work cleanly', () => {
  assert.equal(isValidEmail('rakesh@example.com'), true);
  assert.equal(isValidEmail('invalid-email'), false);
  const phone = formatE164Phone('+91', '98765 43210');
  assert.equal(phone, '+919876543210');
  assert.equal(isValidE164Phone(phone), true);
  assert.equal(isValidE164Phone('+91123'), false);
});

test('evaluatePasswordStrength scores password complexity accurately', () => {
  assert.equal(evaluatePasswordStrength('').score, 0);
  assert.equal(evaluatePasswordStrength('weak').score, 1);
  assert.equal(evaluatePasswordStrength('StrongPass1!').score, 4);
});

test('validateProjectFields and isValidHttpUrl validate Phase 3 project & portfolio inputs', () => {
  assert.equal(
    validateProjectFields({
      title: 'TwinBridge Portal',
      description: 'Valid detailed description of project goals.',
      budgetMin: '1000',
      budgetMax: '2500',
      currency: 'USD',
    }),
    null,
  );
  assert.ok(
    validateProjectFields({
      title: 'Hi',
      description: 'Valid detailed description of project goals.',
      currency: 'USD',
    }),
  );
  assert.ok(
    validateProjectFields({
      title: 'Valid Title',
      description: 'Valid detailed description of project goals.',
      budgetMin: '3000',
      budgetMax: '1000',
      currency: 'USD',
    }),
  );
  assert.equal(isValidHttpUrl('https://twinbridge.ai'), true);
  assert.equal(isValidHttpUrl('ftp://bad-scheme.example'), false);
  assert.equal(formatBudgetRange(1000, 2500, 'USD'), '$1,000 – $2,500');
});

test('chat utilities validate drafts, deduplicate Realtime messages, and block audio in Phase 4', () => {
  assert.ok(validateChatMessageDraft('   ', false));
  assert.equal(validateChatMessageDraft('Hello team!', false), null);
  assert.ok(validateChatMessageDraft('x'.repeat(5001), false));

  assert.equal(validateChatAttachmentFile({ type: 'application/pdf', size: 1024 }), null);
  assert.ok(validateChatAttachmentFile({ type: 'audio/webm', size: 1024 }));
  assert.ok(validateChatAttachmentFile({ type: 'application/pdf', size: 26 * 1024 * 1024 }));

  const m1 = {
    id: 'm1',
    conversation_id: 'c1',
    project_id: 'p1',
    sender_id: 'u1',
    sender_type: 'client' as const,
    is_ai_generated: false,
    message_type: 'text' as const,
    content: 'First',
    created_at: '2026-12-05T10:00:00Z',
  };
  const m2 = {
    ...m1,
    id: 'm2',
    content: 'Second',
    created_at: '2026-12-05T10:02:00Z',
  };
  const merged = mergeUniqueMessagesChronological([m2, m1], [m1]);
  assert.deepEqual(
    merged.map((m) => m.id),
    ['m1', 'm2'],
  );
  assert.equal(shouldGroupWithPrevious(merged[0], merged[1]), true);
});

test('calculateProfileCompletion reaches 100% without blocking on email verification step', () => {
  const completion = calculateProfileCompletion(
    {
      id: 'u1',
      username: 'rakesh_0931',
      full_name: 'Palabindela Rakesh',
      email: 'rakesh@example.com',
      mobile_number: '+919876543210',
      role: 'client',
      primary_skill: null,
      email_verified: false,
      phone_verified: false,
      avatar_url: null,
      bio: 'Project owner',
      location: 'Hyderabad',
      skills: [],
      created_at: '2026-12-05T00:00:00Z',
      updated_at: '2026-12-05T00:00:00Z',
    },
    false,
    'client',
  );
  assert.equal(completion, 100);
});

test('voice utilities validate MIME/size limits and format duration', () => {
  assert.equal(validateVoiceAudioFile({ type: 'audio/webm', size: 2048 }), null);
  assert.ok(validateVoiceAudioFile({ type: 'text/plain', size: 100 }));
  assert.ok(validateVoiceAudioFile({ type: 'audio/webm', size: 16 * 1024 * 1024 }));
  assert.equal(formatVoiceDuration(65), '01:05');
});
