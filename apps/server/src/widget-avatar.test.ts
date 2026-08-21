import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { buildApp } from './app.ts';
import type { DatabaseClient } from './db.ts';

const avatarBytes = Buffer.from('normalized-png');
const avatarDigest = createHash('sha256').update(avatarBytes).digest('hex');

function createAvatarDatabase(options: { widgetEnabled?: boolean; siteEnabled?: boolean } = {}): DatabaseClient {
  return {
    selectFrom(table: string) {
      if (table !== 'widgets') throw new Error(`Unexpected table ${table}`);
      let joined = false;
      let requestedDigest: string | null = null;
      const query = {
        innerJoin() { joined = true; return query; },
        select() { return query; },
        where(column: string, _operator: string, value: string) {
          if (column === 'assistant_avatar_sha256') requestedDigest = value;
          return query;
        },
        async executeTakeFirst() {
          if (joined) {
            return {
              widgetId: 'widget-id',
              siteId: 'site-id',
              publicKey: 'public-key',
              widgetEnabled: options.widgetEnabled ?? true,
              siteEnabled: options.siteEnabled ?? true,
              authPolicy: 'allow-anonymous',
            };
          }
          return requestedDigest === avatarDigest
            ? { assistant_avatar_bytes: avatarBytes, assistant_avatar_sha256: avatarDigest }
            : undefined;
        },
      };
      return query;
    },
  } as unknown as DatabaseClient;
}

test('widget avatar serves exact digest PNG bytes with immutable security headers', async () => {
  const app = buildApp({ database: createAvatarDatabase() });
  try {
    const response = await app.inject({ method: 'GET', url: `/api/widgets/public-key/avatar/${avatarDigest}.png` });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.rawPayload, avatarBytes);
    assert.equal(response.headers['content-type'], 'image/png');
    assert.equal(response.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin');
  } finally {
    await app.close();
  }
});

test('widget avatar rejects digest mismatches, malformed paths, and disabled widgets', async () => {
  const app = buildApp({ database: createAvatarDatabase() });
  const disabledApp = buildApp({ database: createAvatarDatabase({ widgetEnabled: false }) });
  try {
    assert.equal((await app.inject({ method: 'GET', url: `/api/widgets/public-key/avatar/${'b'.repeat(64)}.png` })).statusCode, 404);
    assert.equal((await app.inject({ method: 'GET', url: '/api/widgets/public-key/avatar/not-a-digest.png' })).statusCode, 400);
    assert.equal((await disabledApp.inject({ method: 'GET', url: `/api/widgets/public-key/avatar/${avatarDigest}.png` })).statusCode, 403);
  } finally {
    await Promise.all([app.close(), disabledApp.close()]);
  }
});
