import assert from 'node:assert/strict';
import test from 'node:test';

import { sql } from 'kysely';

import { createDatabase, closeDatabase } from '../../dist/db.js';
import { createMigrator } from '../../dist/migration-runner.js';
import { createPandaConnectionCrypto } from '../../dist/panda-connection-crypto.js';
import {
  claimPandaDeliveryIntentBatch,
  markPandaDeliveryIntentSent,
  recordPandaDeliveryIntent,
} from '../../dist/panda-delivery-intents.js';
import { runPandaDeliveryBatch } from '../../dist/panda-delivery-worker.js';
import { applyPandaReplyIngressPayloadV1 } from '../../dist/panda-reply-ingress.js';
import { savePandaWidgetConnection } from '../../dist/panda-widget-connections.js';

const databaseUrl = process.env.PANDA_WIDGET_TEST_DATABASE_URL;

if (!databaseUrl) {
  throw new Error('PANDA_WIDGET_TEST_DATABASE_URL is required for PostgreSQL integration tests');
}

const ids = {
  site: '10000000-0000-4000-8000-000000000001',
  widget: '20000000-0000-4000-8000-000000000001',
  session: '30000000-0000-4000-8000-000000000001',
  conversation: '40000000-0000-4000-8000-000000000001',
};

test('PostgreSQL Panda delivery lifecycle', async (suite) => {
  const database = createDatabase({ url: databaseUrl });

  try {
    await suite.test('connection and delivery migrations round-trip without configuring existing widgets', async () => {
      await resetDatabase(database);
      const migrator = createMigrator(database);
      assertMigrationSuccess(await migrator.migrateTo('0008_panda_delivery_intent_replies'));

      await database.insertInto('sites').values({ id: ids.site, name: 'Existing site' }).execute();
      await database.insertInto('widgets').values({
        id: ids.widget,
        site_id: ids.site,
        public_key: 'existing-widget',
        name: 'Existing widget',
      }).execute();

      assertMigrationSuccess(await migrator.migrateToLatest());
      assert.equal(
        await database.selectFrom('panda_widget_connections').select('widget_id').executeTakeFirst(),
        undefined,
      );
      assert.equal(await columnExists(database, 'widgets', 'panda_route_handle'), false);
      assert.equal(await columnExists(database, 'panda_delivery_intents', 'route_handle_snapshot'), false);

      assertMigrationSuccess(await migrator.migrateDown());
      assert.equal(await columnExists(database, 'widgets', 'panda_route_handle'), true);
      assert.equal(await columnExists(database, 'panda_delivery_intents', 'route_handle_snapshot'), true);

      assertMigrationSuccess(await migrator.migrateDown());
      assert.equal(await tableExists(database, 'panda_widget_connections'), false);
    });

    await suite.test('concurrent workers claim separate rows exactly once', async () => {
      await migrateFresh(database);
      const secondDatabase = createDatabase({ url: databaseUrl });
      const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 7));
      const sentKeys = [];
      const gatewayClient = {
        acquireAccessToken: async () => ({ accessToken: 'access-token', expiresIn: 300 }),
        sendEvent: async (_credentials, _accessToken, event) => {
          sentKeys.push(event.idempotencyKey);
          return { eventId: `gateway-${event.idempotencyKey}`, replayed: false };
        },
      };

      try {
        await seedConversation(database);
        await savePandaWidgetConnection(database, crypto, {
          widgetId: ids.widget,
          gatewayBaseUrl: 'https://gateway.example.com',
          eventType: 'chat.widget.message',
          clientId: 'widget-client',
          clientSecret: 'widget-secret',
        });
        await seedIntent(database, 1);
        await seedIntent(database, 2);

        const options = {
          crypto,
          gatewayClient,
          publicAppOrigin: 'https://chat.example.com',
          now: () => new Date('2026-08-03T12:00:00.000Z'),
          batchSize: 1,
        };
        const claimedCounts = await Promise.all([
          runPandaDeliveryBatch({ ...options, database }),
          runPandaDeliveryBatch({ ...options, database: secondDatabase }),
        ]);

        assert.deepEqual(claimedCounts.sort(), [1, 1]);
        assert.equal(new Set(sentKeys).size, 2);
        const rows = await database
          .selectFrom('panda_delivery_intents')
          .select(['status', 'attempt_count', 'gateway_event_id'])
          .orderBy('client_message_id')
          .execute();
        assert.deepEqual(rows.map((row) => row.status), ['sent', 'sent']);
        assert.deepEqual(rows.map((row) => row.attempt_count), [1, 1]);
        assert.equal(rows.every((row) => row.gateway_event_id?.startsWith('gateway-panda-chat-widget-v1:')), true);
      } finally {
        await closeDatabase(secondDatabase);
      }
    });

    await suite.test('expired leases are recovered and stale claims cannot win', async () => {
      await migrateFresh(database);
      const secondDatabase = createDatabase({ url: databaseUrl });

      try {
        await seedConversation(database);
        const fixture = await seedIntent(database, 1);
        const first = await claimPandaDeliveryIntentBatch(database, {
          now: new Date('2026-08-03T12:00:00.000Z'),
          leaseMs: 60_000,
          claimId: '50000000-0000-4000-8000-000000000001',
        });
        assert.equal(first.length, 1);

        const beforeExpiry = await claimPandaDeliveryIntentBatch(secondDatabase, {
          now: new Date('2026-08-03T12:00:59.999Z'),
          claimId: '50000000-0000-4000-8000-000000000002',
        });
        assert.deepEqual(beforeExpiry, []);

        const recovered = await claimPandaDeliveryIntentBatch(secondDatabase, {
          now: new Date('2026-08-03T12:01:00.000Z'),
          claimId: '50000000-0000-4000-8000-000000000003',
        });
        assert.equal(recovered.length, 1);
        assert.equal(recovered[0].id, fixture.intentId);
        assert.equal(recovered[0].attemptCount, 2);

        assert.equal(await markPandaDeliveryIntentSent(database, {
          intentId: fixture.intentId,
          claimId: first[0].claimId,
          gatewayEventId: 'stale-event',
        }), false);
        assert.equal(await markPandaDeliveryIntentSent(secondDatabase, {
          intentId: fixture.intentId,
          claimId: recovered[0].claimId,
          gatewayEventId: 'recovered-event',
        }), true);
      } finally {
        await closeDatabase(secondDatabase);
      }
    });

    await suite.test('a correlated reply wins delivery completion races', async () => {
      await migrateFresh(database);
      const secondDatabase = createDatabase({ url: databaseUrl });

      try {
        await seedConversation(database);
        const fixture = await seedIntent(database, 1);
        const [claimed] = await claimPandaDeliveryIntentBatch(database, {
          now: new Date('2026-08-03T12:00:00.000Z'),
          claimId: '50000000-0000-4000-8000-000000000004',
        });
        assert.ok(claimed);

        const payload = {
          version: 1,
          kind: 'panda-chat-widget.reply',
          correlationIds: {
            intentId: fixture.intentId,
            widgetId: ids.widget,
            conversationId: ids.conversation,
            visitorSessionId: ids.session,
            visitorMessageId: fixture.messageId,
            clientMessageId: fixture.clientMessageId,
          },
          reply: { text: 'Race-safe reply' },
        };
        const [replyResult] = await Promise.all([
          applyPandaReplyIngressPayloadV1(database, payload, { now: new Date('2026-08-03T12:00:01.000Z') }),
          markPandaDeliveryIntentSent(secondDatabase, {
            intentId: fixture.intentId,
            claimId: claimed.claimId,
            gatewayEventId: 'possibly-racing-event',
            now: new Date('2026-08-03T12:00:01.000Z'),
          }),
        ]);

        assert.equal(replyResult.applied, true);
        const intent = await database
          .selectFrom('panda_delivery_intents')
          .select(['status', 'claim_id', 'lease_expires_at', 'replied_at'])
          .where('id', '=', fixture.intentId)
          .executeTakeFirstOrThrow();
        assert.equal(intent.status, 'replied');
        assert.equal(intent.claim_id, null);
        assert.equal(intent.lease_expires_at, null);
        assert.ok(intent.replied_at);

        const agentMessages = await database
          .selectFrom('messages')
          .select(['sender', 'body'])
          .where('conversation_id', '=', ids.conversation)
          .where('sender', '=', 'agent')
          .execute();
        assert.deepEqual(agentMessages, [{ sender: 'agent', body: 'Race-safe reply' }]);
      } finally {
        await closeDatabase(secondDatabase);
      }
    });
  } finally {
    await closeDatabase(database);
  }
});

async function resetDatabase(database) {
  await sql`drop schema if exists public cascade`.execute(database);
  await sql`create schema public`.execute(database);
}

async function migrateFresh(database) {
  await resetDatabase(database);
  assertMigrationSuccess(await createMigrator(database).migrateToLatest());
}

function assertMigrationSuccess(result) {
  assert.equal(result.error, undefined);
  assert.equal(result.results?.every((migration) => migration.status === 'Success'), true);
}

async function tableExists(database, tableName) {
  const result = await sql`
    select exists (
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = ${tableName}
    ) as exists
  `.execute(database);
  return result.rows[0]?.exists === true;
}

async function columnExists(database, tableName, columnName) {
  const result = await sql`
    select exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = ${tableName} and column_name = ${columnName}
    ) as exists
  `.execute(database);
  return result.rows[0]?.exists === true;
}

async function seedConversation(database) {
  await database.insertInto('sites').values({ id: ids.site, name: 'Delivery site' }).execute();
  await database.insertInto('widgets').values({
    id: ids.widget,
    site_id: ids.site,
    public_key: 'delivery-widget',
    name: 'Delivery widget',
  }).execute();
  await database.insertInto('visitor_sessions').values({
    id: ids.session,
    widget_id: ids.widget,
    visitor_key: 'pvk_delivery_test',
  }).execute();
  await database.insertInto('conversations').values({
    id: ids.conversation,
    widget_id: ids.widget,
    visitor_session_id: ids.session,
  }).execute();
}

async function seedIntent(database, sequence) {
  const messageId = `60000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
  const clientMessageId = `client-message-${sequence}`;
  await database.insertInto('messages').values({
    id: messageId,
    conversation_id: ids.conversation,
    seq: sequence,
    sender: 'visitor',
    client_message_id: clientMessageId,
    body: `Visitor message ${sequence}`,
  }).execute();
  await recordPandaDeliveryIntent(database, {
    widgetId: ids.widget,
    conversationId: ids.conversation,
    visitorSessionId: ids.session,
    visitorMessageId: messageId,
    clientMessageId,
    now: new Date('2026-08-03T11:59:00.000Z'),
  });
  const row = await database
    .selectFrom('panda_delivery_intents')
    .select('id')
    .where('visitor_message_id', '=', messageId)
    .executeTakeFirstOrThrow();
  return { intentId: row.id, messageId, clientMessageId };
}
