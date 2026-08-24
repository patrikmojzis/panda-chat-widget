import assert from 'node:assert/strict';
import test from 'node:test';

import { createPandaConnectionCrypto } from './panda-connection-crypto.ts';
import {
  buildPandaGatewayVisitorEvent,
  classifyDeliveryFailure,
  PandaGatewayTokenCache,
  retryDelayMs,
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
