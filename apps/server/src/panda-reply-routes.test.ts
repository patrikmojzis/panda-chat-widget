import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from './app.ts';
import type { DatabaseClient } from './db.ts';
import type { ConversationMessageEventEmitter } from './message-events.ts';
import {
  PANDA_PROGRESS_INGRESS_KIND,
  PANDA_REPLY_INGRESS_KIND,
  PANDA_REPLY_TEXT_MAX_LENGTH,
  parsePandaProgressIngressPayloadV1,
  parsePandaReplyIngressPayloadV1,
} from './panda-reply-contract.ts';
import type { ApplyPandaReplyIngressPayloadV1Result } from './panda-reply-ingress.ts';
import { validatePandaReplyIntentState } from './panda-reply-apply.ts';
import { authenticatePandaReplyRequest } from './panda-reply-auth.ts';
import { hashPandaReplyToken } from './panda-connection-crypto.ts';
import { PANDA_REPLY_INGRESS_PATH } from './panda-reply-routes.ts';

const TOKEN = 'reply-token-that-is-at-least-thirty-two-characters';
const database = {} as DatabaseClient;
const message = {
  id: 'agent-message-1',
  conversationId: 'conversation-1',
  seq: 2,
  sender: 'agent' as const,
  kind: 'message' as const,
  replyToMessageId: 'visitor-message-1',
  clientMessageId: 'panda-reply-v1:intent-1',
  body: 'Hello from Panda.',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};
const progressMessage = {
  ...message,
  id: 'progress-message-1',
  seq: 3,
  kind: 'progress' as const,
  clientMessageId: 'panda-progress-v1:intent-1:pg_progress-1',
  body: 'Still checking the records.',
};

test('reply authentication hashes a valid token and resolves exactly one widget', async () => {
  const lookups: string[] = [];
  const query = {
    select: () => query,
    where: (_column: string, _operator: string, value: string) => {
      lookups.push(value);
      return query;
    },
    executeTakeFirst: async () => ({ widget_id: 'widget-1' }),
  };
  const fakeDatabase = { selectFrom: () => query } as unknown as DatabaseClient;
  const token = `pcwr_${'A'.repeat(43)}`;

  assert.equal(await authenticatePandaReplyRequest(fakeDatabase, `Bearer ${token}`), 'widget-1');
  assert.deepEqual(lookups, [hashPandaReplyToken(token)]);
  assert.equal(await authenticatePandaReplyRequest(fakeDatabase, 'Bearer malformed'), null);
  assert.equal(lookups.length, 1);
});

test('production replies accept claimed, sent, failed, and valid replay states', () => {
  const baseIntent = {
    id: 'intent-1',
    widget_id: 'widget-1',
    conversation_id: 'conversation-1',
    visitor_session_id: 'visitor-session-1',
    visitor_message_id: 'visitor-message-1',
    client_message_id: 'client-message-1',
    status: 'claimed' as const,
    claimed_at: new Date('2026-01-01T00:00:00Z'),
    sent_at: null,
    failed_at: null,
    replied_at: null,
  };

  assert.equal(validatePandaReplyIntentState(baseIntent, 'production'), null);
  assert.equal(validatePandaReplyIntentState({ ...baseIntent, status: 'sent', sent_at: new Date() }, 'production'), null);
  assert.equal(validatePandaReplyIntentState({ ...baseIntent, status: 'failed', failed_at: new Date() }, 'production'), null);
  assert.equal(validatePandaReplyIntentState({ ...baseIntent, status: 'replied', replied_at: new Date() }, 'production'), null);
  assert.equal(
    validatePandaReplyIntentState({ ...baseIntent, status: 'sent', sent_at: null }, 'production'),
    'intent_reply_state_conflict',
  );
});

test('production reply contract accepts one exact normalized V1 payload', () => {
  assert.deepEqual(parsePandaReplyIngressPayloadV1(replyPayload('  Hello from Panda.  ')), {
    valid: true,
    payload: replyPayload('Hello from Panda.'),
  });

  for (const invalid of [
    null,
    { ...replyPayload(), version: 2 },
    { ...replyPayload(), kind: 'local-panda-reply-ingress' },
    { ...replyPayload(), extra: true },
    { ...replyPayload(), correlationIds: { ...replyPayload().correlationIds, intentId: ' intent-1' } },
    { ...replyPayload(), reply: { text: ' ' } },
    { ...replyPayload(), reply: { text: 'x'.repeat(PANDA_REPLY_TEXT_MAX_LENGTH + 1) } },
  ]) {
    assert.deepEqual(parsePandaReplyIngressPayloadV1(invalid), { valid: false, reason: 'invalid_payload' });
  }
});

test('production progress contract accepts only the exact normalized V1 payload', () => {
  assert.deepEqual(parsePandaProgressIngressPayloadV1(progressPayload('  Still checking the records.  ')), {
    valid: true,
    payload: progressPayload('Still checking the records.'),
  });

  for (const invalid of [
    null,
    { ...progressPayload(), version: 2 },
    { ...progressPayload(), kind: PANDA_REPLY_INGRESS_KIND },
    { ...progressPayload(), extra: true },
    { ...progressPayload(), progress: { ...progressPayload().progress, extra: true } },
    { ...progressPayload(), progress: { id: 'progress-1', text: 'Still checking.' } },
    { ...progressPayload(), progress: { id: ' pg_progress-1', text: 'Still checking.' } },
    { ...progressPayload(), progress: { id: 'x'.repeat(256), text: 'Still checking.' } },
    { ...progressPayload(), progress: { id: 'pg_progress-1', text: ' ' } },
    { ...progressPayload(), progress: { id: 'pg_progress-1', text: 'x'.repeat(PANDA_REPLY_TEXT_MAX_LENGTH + 1) } },
  ]) {
    assert.deepEqual(parsePandaProgressIngressPayloadV1(invalid), { valid: false, reason: 'invalid_payload' });
  }
});

test('reply route is always registered and rejects requests without a widget token', async () => {
  const app = buildApp({ database });

  try {
    const response = await app.inject({ method: 'POST', url: PANDA_REPLY_INGRESS_PATH, payload: replyPayload() });
    assert.equal(response.statusCode, 401);
  } finally {
    await app.close();
  }
});

test('reply route rejects missing or invalid authentication before reply application', async () => {
  let applyCount = 0;
  const app = buildReplyApp({
    applyReply: async () => {
      applyCount += 1;
      return { applied: true, inserted: true, message };
    },
  });

  try {
    for (const authorization of [undefined, 'Bearer wrong-token']) {
      const response = await app.inject({
        method: 'POST',
        url: PANDA_REPLY_INGRESS_PATH,
        ...(authorization ? { headers: { authorization } } : {}),
        payload: replyPayload(),
      });

      assert.equal(response.statusCode, 401);
      assert.deepEqual(response.json(), { error: 'unauthorized' });
      assert.equal(response.headers['cache-control'], 'no-store');
    }

    assert.equal(applyCount, 0);
  } finally {
    await app.close();
  }
});

test('reply tokens cannot submit correlation IDs for another widget', async () => {
  let applyCount = 0;
  const app = buildReplyApp({
    applyReply: async () => {
      applyCount += 1;
      return { applied: true, inserted: true, message };
    },
  });

  try {
    for (const payload of [replyPayload(), progressPayload()]) {
      const response = await app.inject({
        method: 'POST',
        url: PANDA_REPLY_INGRESS_PATH,
        headers: { authorization: `Bearer ${TOKEN}` },
        payload: {
          ...payload,
          correlationIds: { ...payload.correlationIds, widgetId: 'widget-2' },
        },
      });
      assert.equal(response.statusCode, 403);
      assert.deepEqual(response.json(), { error: 'forbidden', reason: 'widget_mismatch' });
    }
    assert.equal(applyCount, 0);
  } finally {
    await app.close();
  }
});

test('reply route inserts once, emits after insertion, and returns an idempotent replay without a duplicate event', async () => {
  const appliedPayloads: unknown[] = [];
  const emittedMessages: unknown[] = [];
  let nextResult: ApplyPandaReplyIngressPayloadV1Result = { applied: true, inserted: true, message };
  const app = buildReplyApp({
    messageEvents: eventEmitter(emittedMessages),
    applyReply: async (_database, payload) => {
      appliedPayloads.push(payload);
      return nextResult;
    },
  });

  try {
    const inserted = await app.inject({
      method: 'POST',
      url: PANDA_REPLY_INGRESS_PATH,
      headers: { authorization: `Bearer ${TOKEN}` },
      payload: replyPayload(),
    });

    assert.equal(inserted.statusCode, 201);
    assert.deepEqual(inserted.json(), {
      accepted: true,
      replayed: false,
      message: {
        id: 'agent-message-1',
        conversationId: 'conversation-1',
        seq: 2,
        kind: 'message',
        replyToMessageId: 'visitor-message-1',
      },
    });
    assert.equal(inserted.headers['cache-control'], 'no-store');
    assert.deepEqual(appliedPayloads, [replyPayload()]);
    assert.deepEqual(emittedMessages, [message]);
    assert.equal(inserted.headers['access-control-allow-origin'], undefined);

    nextResult = { applied: true, inserted: false, message };
    const replayed = await app.inject({
      method: 'POST',
      url: PANDA_REPLY_INGRESS_PATH,
      headers: { authorization: `Bearer ${TOKEN}` },
      payload: replyPayload(),
    });

    assert.equal(replayed.statusCode, 200);
    assert.equal(replayed.json().replayed, true);
    assert.deepEqual(emittedMessages, [message]);
  } finally {
    await app.close();
  }
});

test('the existing reply URL persists and emits progress as a distinct durable message', async () => {
  const appliedPayloads: unknown[] = [];
  const emittedMessages: unknown[] = [];
  const app = buildReplyApp({
    messageEvents: eventEmitter(emittedMessages),
    applyReply: async (_database, payload) => {
      appliedPayloads.push(payload);
      return { applied: true, inserted: true, message: progressMessage };
    },
  });

  try {
    const response = await app.inject({
      method: 'POST',
      url: PANDA_REPLY_INGRESS_PATH,
      headers: { authorization: `Bearer ${TOKEN}` },
      payload: progressPayload(),
    });

    assert.equal(response.statusCode, 201);
    assert.deepEqual(response.json(), {
      accepted: true,
      replayed: false,
      message: {
        id: 'progress-message-1',
        conversationId: 'conversation-1',
        seq: 3,
        kind: 'progress',
        replyToMessageId: 'visitor-message-1',
      },
    });
    assert.deepEqual(appliedPayloads, [progressPayload()]);
    assert.deepEqual(emittedMessages, [progressMessage]);
  } finally {
    await app.close();
  }
});

test('reply route maps validation, lookup, and state failures to stable HTTP responses', async () => {
  const cases: Array<{
    result: ApplyPandaReplyIngressPayloadV1Result;
    statusCode: number;
    body: Record<string, unknown>;
  }> = [
    {
      result: { applied: false, reason: 'invalid_payload' },
      statusCode: 400,
      body: { error: 'invalid_reply', reason: 'invalid_payload' },
    },
    {
      result: { applied: false, reason: 'intent_not_found' },
      statusCode: 404,
      body: { error: 'reply_not_found', reason: 'intent_not_found' },
    },
    {
      result: { applied: false, reason: 'intent_correlation_mismatch' },
      statusCode: 409,
      body: { error: 'reply_conflict', reason: 'intent_correlation_mismatch' },
    },
  ];

  for (const testCase of cases) {
    const app = buildReplyApp({ applyReply: async () => testCase.result });

    try {
      const response = await app.inject({
        method: 'POST',
        url: PANDA_REPLY_INGRESS_PATH,
        headers: { authorization: `Bearer ${TOKEN}` },
        payload: replyPayload(),
      });

      assert.equal(response.statusCode, testCase.statusCode);
      assert.deepEqual(response.json(), testCase.body);
    } finally {
      await app.close();
    }
  }
});

test('reply route bounds request bodies before reply application', async () => {
  let applyCount = 0;
  const app = buildReplyApp({
    applyReply: async () => {
      applyCount += 1;
      return { applied: true, inserted: true, message };
    },
  });

  try {
    const response = await app.inject({
      method: 'POST',
      url: PANDA_REPLY_INGRESS_PATH,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      payload: JSON.stringify(replyPayload('x'.repeat(40_000))),
    });

    assert.equal(response.statusCode, 413);
    assert.equal(applyCount, 0);
  } finally {
    await app.close();
  }
});

test('reply route masks malformed JSON and unexpected apply failures', async () => {
  const app = buildReplyApp({
    applyReply: async () => {
      throw new Error('reply body and database secret must not escape');
    },
  });

  try {
    const malformed = await app.inject({
      method: 'POST',
      url: PANDA_REPLY_INGRESS_PATH,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      payload: '{',
    });
    assert.equal(malformed.statusCode, 400);
    assert.deepEqual(malformed.json(), { error: 'invalid_reply', reason: 'malformed_json' });

    const unexpected = await app.inject({
      method: 'POST',
      url: PANDA_REPLY_INGRESS_PATH,
      headers: { authorization: `Bearer ${TOKEN}` },
      payload: replyPayload(),
    });
    assert.equal(unexpected.statusCode, 500);
    assert.deepEqual(unexpected.json(), { error: 'internal_server_error' });
    assert.doesNotMatch(unexpected.body, /reply body|database secret/);
  } finally {
    await app.close();
  }
});

function buildReplyApp(options: {
  applyReply: (database: DatabaseClient, payload: unknown) => Promise<ApplyPandaReplyIngressPayloadV1Result>;
  messageEvents?: ConversationMessageEventEmitter;
}) {
  return buildApp({
    database,
    messageEvents: options.messageEvents ?? eventEmitter([]),
    pandaReplyIngress: {
      authenticate: async (_database, authorization) => authorization === `Bearer ${TOKEN}` ? 'widget-1' : null,
      applyReply: options.applyReply,
    },
  });
}

function eventEmitter(emittedMessages: unknown[]): ConversationMessageEventEmitter {
  return {
    subscribe: () => ({ close: () => undefined }),
    emit: (emittedMessage) => emittedMessages.push(emittedMessage),
  };
}

function replyPayload(text = 'Hello from Panda.') {
  return {
    version: 1 as const,
    kind: PANDA_REPLY_INGRESS_KIND,
    correlationIds: {
      intentId: 'intent-1',
      widgetId: 'widget-1',
      conversationId: 'conversation-1',
      visitorSessionId: 'visitor-session-1',
      visitorMessageId: 'visitor-message-1',
      clientMessageId: 'client-message-1',
    },
    reply: { text },
  };
}

function progressPayload(text = 'Still checking the records.') {
  return {
    version: 1 as const,
    kind: PANDA_PROGRESS_INGRESS_KIND,
    correlationIds: replyPayload().correlationIds,
    progress: {
      id: 'pg_progress-1',
      text,
    },
  };
}
