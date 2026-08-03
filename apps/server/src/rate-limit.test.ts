import assert from 'node:assert/strict';
import test from 'node:test';

import {
  allowAllPublicWriteRateLimit,
  hashRateLimitBucket,
  toRateLimitErrorResponse,
} from './rate-limit.ts';

test('default public write rate-limit hook allows dev/demo requests', async () => {
  assert.deepEqual(await allowAllPublicWriteRateLimit({
    route: 'message_create',
    publicKey: 'demo-local-widget',
    clientAddress: '127.0.0.1',
    visitorSessionId: 'visitor-session-1',
    conversationId: 'conversation-1',
    clientMessageId: 'client-message-1',
  }), { allowed: true });
});

test('rate-limit rejection response shape is stable', () => {
  assert.deepEqual(toRateLimitErrorResponse({ allowed: false, reason: 'too_many_requests', retryAfterSeconds: 12 }), {
    error: 'rate_limited',
    reason: 'too_many_requests',
  });
});

test('rate-limit bucket cannot be bypassed by rotating visitor-controlled identifiers', () => {
  const input = {
    route: 'message_create' as const,
    publicKey: 'public-widget-key',
    clientAddress: '203.0.113.42',
    visitorSessionId: 'visitor-session-1',
    conversationId: 'conversation-1',
  };

  const bucket = hashRateLimitBucket(input);

  assert.match(bucket, /^[a-f0-9]{64}$/);
  assert.equal(bucket, hashRateLimitBucket({ ...input, clientMessageId: 'ignored-id' }));
  assert.equal(bucket, hashRateLimitBucket({ ...input, visitorSessionId: 'rotated-session' }));
  assert.notEqual(bucket, hashRateLimitBucket({ ...input, clientAddress: '203.0.113.43' }));
  assert.doesNotMatch(bucket, /public-widget-key|visitor-session-1/);
});
