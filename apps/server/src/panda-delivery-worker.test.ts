import assert from 'node:assert/strict';
import test from 'node:test';

import { Kysely, PostgresDialect, type PostgresPoolClient } from 'kysely';

import type { DatabaseSchema } from './db.ts';
import { createPandaConnectionCrypto } from './panda-connection-crypto.ts';
import {
  buildPandaGatewayVisitorEvent,
  classifyDeliveryFailure,
  PandaGatewayTokenCache,
  retryDelayMs,
  runPandaDeliveryBatch,
} from './panda-delivery-worker.ts';
import { PandaGatewayRequestError, type PandaGatewayClient } from './panda-gateway-client.ts';
import type { PandaWidgetConnection } from './panda-widget-connections.ts';

test('Gateway visitor events contain stable correlation and a server-owned reply callback without secrets', () => {
  const event = buildPandaGatewayVisitorEvent(
    {
      id: 'intent-1',
      widgetId: 'widget-1',
      conversationId: 'conversation-1',
      visitorSessionId: 'session-1',
      visitorMessageId: 'message-1',
      clientMessageId: 'client-message-1',
    },
    { body: 'Hello Panda', createdAt: new Date('2026-08-02T10:00:00.000Z') },
    'chat.widget.message',
    'https://chat.example.com',
  );

  assert.equal(event.idempotencyKey, 'panda-chat-widget-v1:intent-1');
  assert.equal(event.delivery, 'wake');
  assert.equal(event.type, 'chat.widget.message');
  assert.deepEqual(JSON.parse(event.text), {
    version: 1,
    kind: 'panda-chat-widget.visitor-message',
    correlationIds: {
      intentId: 'intent-1',
      widgetId: 'widget-1',
      conversationId: 'conversation-1',
      visitorSessionId: 'session-1',
      visitorMessageId: 'message-1',
      clientMessageId: 'client-message-1',
    },
    visitorMessage: { text: 'Hello Panda', createdAt: '2026-08-02T10:00:00.000Z' },
    reply: {
      version: 1,
      kind: 'panda-chat-widget.reply',
      url: 'https://chat.example.com/api/integrations/panda/v1/replies',
    },
    progress: {
      version: 1,
      kind: 'panda-chat-widget.progress',
      url: 'https://chat.example.com/api/integrations/panda/v1/replies',
      maxMessages: 100,
    },
  });
  assert.doesNotMatch(event.text, /client-secret|pcwr_/);
});

test('OAuth tokens are coalesced and cached per widget connection revision', async () => {
  const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 8));
  let acquireCount = 0;
  const client: PandaGatewayClient = {
    acquireAccessToken: async () => {
      acquireCount += 1;
      await Promise.resolve();
      return { accessToken: `token-${acquireCount}`, expiresIn: 900 };
    },
    sendEvent: async () => ({ eventId: 'event-1', replayed: false }),
  };
  const cache = new PandaGatewayTokenCache(client, crypto, () => new Date('2026-08-02T10:00:00.000Z'));
  const connection = connectionFixture(crypto);

  assert.deepEqual(await Promise.all([cache.get(connection), cache.get(connection)]), ['token-1', 'token-1']);
  assert.equal(await cache.get(connection), 'token-1');
  assert.equal(acquireCount, 1);
  assert.equal(await cache.get({ ...connection, revision: 2 }), 'token-2');
  cache.invalidate(connection.widgetId);
  assert.equal(await cache.get({ ...connection, revision: 2 }), 'token-3');
});

test('delivery retry classification keeps transient failures retryable and rejects terminal event 4xx', () => {
  assert.equal(classifyDeliveryFailure(new PandaGatewayRequestError('gateway_timeout')).retryable, true);
  assert.equal(classifyDeliveryFailure(new PandaGatewayRequestError('event_rejected', { statusCode: 429 })).retryable, true);
  assert.equal(classifyDeliveryFailure(new PandaGatewayRequestError('event_rejected', { statusCode: 503 })).retryable, true);
  assert.equal(classifyDeliveryFailure(new PandaGatewayRequestError('event_rejected', { statusCode: 401 })).retryable, true);
  assert.equal(classifyDeliveryFailure(new PandaGatewayRequestError('event_rejected', { statusCode: 403 })).retryable, false);
  assert.equal(classifyDeliveryFailure(new PandaGatewayRequestError('oauth_token_rejected', { statusCode: 400 })).retryable, true);
  assert.equal(classifyDeliveryFailure(new PandaGatewayRequestError('gateway_mtls_expired')).retryable, false);
  assert.equal(classifyDeliveryFailure(new PandaGatewayRequestError('gateway_mtls_decrypt_failed')).retryable, false);
  assert.equal(classifyDeliveryFailure(new PandaGatewayRequestError('gateway_mtls_rejected')).retryable, false);
  assert.equal(retryDelayMs(1, null, 0.5), 5_000);
  assert.equal(retryDelayMs(10, null, 0.5), 300_000);
  assert.equal(retryDelayMs(1, 60, 0), 60_000);
});

test('PostgreSQL connection exhaustion records a retry without exposing database or visitor details', async () => {
  const failure = Object.assign(new Error('private database details'), { code: '53300', detail: 'private detail' });
  const result = await failedAttempt({ readError: failure });
  assert.deepEqual(result.logs, [{
    intentId: 'intent-1', attempt: 8, stage: 'load_payload', errorCode: 'db_connection_limit',
    sqlState: '53300', httpStatus: null, retryDelayMs: 300_000,
  }]);
  assert.equal(result.write[0], 'queued');
  assert.ok(result.write.includes('db_connection_limit'));
  assert.ok(result.write.some((value) => value instanceof Date && value.getTime() === 300_000));
  assert.equal(result.gatewayCalls, 0);
});

test('terminal delivery failures record the failing stage and HTTP status without a retry', async () => {
  const result = await failedAttempt({ gatewayError: new PandaGatewayRequestError('event_rejected', { statusCode: 403 }) });
  assert.deepEqual(result.logs, [{
    intentId: 'intent-1', attempt: 8, stage: 'send_event', errorCode: 'event_rejected',
    sqlState: null, httpStatus: 403, retryDelayMs: null,
  }]);
  assert.equal(result.write[0], 'failed');
  assert.equal(result.gatewayCalls, 1);
});

test('unrecognized error codes, names and messages are never copied to delivery logs', async () => {
  const readError = Object.assign(new Error('private message'), { name: 'PrivateError', code: 'TOKEN' });
  for (const result of [
    await failedAttempt({ readError }),
    await failedAttempt({ gatewayError: new PandaGatewayRequestError('private_gateway_token') }),
  ]) {
    assert.equal(result.logs.length, 1);
    assert.match(JSON.stringify(result.logs), /delivery_unexpected_error/);
    assert.doesNotMatch(JSON.stringify(result.logs), /private|token/i);
  }
});

async function failedAttempt(input: { readError?: Error; gatewayError?: Error }) {
  const logs: unknown[] = [];
  let write: readonly unknown[] = [];
  let gatewayCalls = 0;
  const now = new Date(0);
  const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 8));
  const connection = connectionFixture(crypto);
  const intent = {
    id: 'intent-1', widget_id: connection.widgetId, conversation_id: 'private-conversation',
    visitor_message_id: 'private-message', visitor_session_id: 'private-session', client_message_id: 'private-client',
    status: 'claimed', claim_id: 'private-claim', claimed_at: now, created_at: now, attempt_count: 8,
  };
  const client = {
    release() {},
    async query(sql: string, values: readonly unknown[]) {
      if (sql.includes('from "panda_delivery_intents"')) return { rows: [{ id: intent.id }] };
      if (sql.startsWith('update "panda_delivery_intents"')) {
        if (values[0] !== 'claimed') write = values;
        return { rows: [intent], command: 'UPDATE', rowCount: 1 };
      }
      if (sql.includes('from "panda_widget_connections"')) return { rows: [{
        widget_id: connection.widgetId, gateway_base_url: connection.gatewayBaseUrl, event_type: connection.eventType,
        oauth_client_id: connection.clientId, oauth_client_secret_encrypted: connection.encryptedClientSecret,
        revision: connection.revision,
      }] };
      if (sql.includes('from "messages"')) {
        if (input.readError) throw input.readError;
        return { rows: [{
          id: intent.visitor_message_id, conversation_id: intent.conversation_id, sender: 'visitor',
          client_message_id: intent.client_message_id, body: 'private message', created_at: now,
        }] };
      }
      return { rows: [] };
    },
  } as unknown as PostgresPoolClient;
  const database = new Kysely<DatabaseSchema>({
    dialect: new PostgresDialect({ pool: { options: {}, connect: async () => client, async end() {} } }),
  });
  try {
    await runPandaDeliveryBatch({
      database, crypto, publicAppOrigin: 'https://chat.example.com',
      gatewayClient: {
        acquireAccessToken: async () => ({ accessToken: 'private-token', expiresIn: 900 }),
        sendEvent: async () => { gatewayCalls += 1; throw input.gatewayError; },
      },
      logger: { error: (value) => logs.push(value) },
      now: () => now,
      random: () => 0.5,
    });
    return { logs, write, gatewayCalls };
  } finally {
    await database.destroy();
  }
}

function connectionFixture(crypto: ReturnType<typeof createPandaConnectionCrypto>): PandaWidgetConnection {
  const now = new Date('2026-08-02T10:00:00.000Z');
  return {
    widgetId: 'widget-1',
    gatewayBaseUrl: 'https://panda.example.com/gateway',
    eventType: 'chat.widget.message',
    clientId: 'client-1',
    encryptedClientSecret: crypto.encryptClientSecret('secret-1', 'widget-1', 'client-1'),
    replyTokenHash: 'hash',
    revision: 1,
    lastTestStatus: null,
    lastTestedAt: null,
    lastTestErrorCode: null,
    createdAt: now,
    updatedAt: now,
  };
}
