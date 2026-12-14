import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';

import { sql } from 'kysely';

import { buildApp } from '../../dist/app.js';
import { hashSessionToken } from '../../dist/auth-session.js';
import { createDatabase, closeDatabase } from '../../dist/db.js';
import { readMessagesForConversation } from '../../dist/message.js';
import { createMigrator } from '../../dist/migration-runner.js';
import { createPandaConnectionCrypto } from '../../dist/panda-connection-crypto.js';
import {
  activatePendingPandaGatewayMtlsCredential,
  insertPendingPandaGatewayMtlsCredential,
  readPandaGatewayMtlsCredentials,
  recordPandaGatewayMtlsCredentialTest,
} from '../../dist/panda-mtls-credentials.js';
import {
  claimPandaDeliveryIntentBatch,
  markPandaDeliveryIntentSent,
  recordPandaDeliveryIntent,
} from '../../dist/panda-delivery-intents.js';
import { runPandaDeliveryBatch } from '../../dist/panda-delivery-worker.js';
import { PandaGatewayRequestError } from '../../dist/panda-gateway-client.js';
import {
  applyPandaProgressIngressPayloadV1,
  applyPandaReplyIngressPayloadV1,
} from '../../dist/panda-reply-ingress.js';
import { readPandaWidgetConnection, savePandaWidgetConnection } from '../../dist/panda-widget-connections.js';
import { saveWidgetIdentityConfiguration } from '../../dist/widget-identity.js';

const databaseUrl = process.env.PANDA_WIDGET_TEST_DATABASE_URL;

if (!databaseUrl) {
  throw new Error('PANDA_WIDGET_TEST_DATABASE_URL is required for PostgreSQL integration tests');
}

const ids = {
  user: '00000000-0000-4000-8000-000000000001',
  workspace: '00000000-0000-4000-8000-000000000002',
  authSession: '00000000-0000-4000-8000-000000000003',
  site: '10000000-0000-4000-8000-000000000001',
  widget: '20000000-0000-4000-8000-000000000001',
  session: '30000000-0000-4000-8000-000000000001',
  conversation: '40000000-0000-4000-8000-000000000001',
};
const consoleSessionToken = 'R'.repeat(43);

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
      assert.equal(await tableExists(database, 'panda_gateway_mtls_credentials'), true);
      assert.equal(await tableExists(database, 'widget_identity_providers'), true);
      assert.equal(await tableExists(database, 'authenticated_visitors'), true);
      assert.equal(await columnExists(database, 'widgets', 'auth_policy'), true);
      assert.equal(await columnExists(database, 'widgets', 'locale'), true);
      assert.equal(await columnExists(database, 'widgets', 'assistant_avatar_bytes'), true);
      assert.equal(await columnExists(database, 'messages', 'message_kind'), true);
      assert.equal(await columnExists(database, 'messages', 'reply_to_message_id'), true);
      const existingDesign = await database
        .selectFrom('widgets')
        .select(['locale', 'assistant_avatar_bytes', 'assistant_avatar_sha256', 'assistant_avatar_updated_at'])
        .where('id', '=', ids.widget)
        .executeTakeFirstOrThrow();
      assert.equal(existingDesign.locale, 'en');
      assert.equal(existingDesign.assistant_avatar_bytes, null);
      assert.equal(existingDesign.assistant_avatar_sha256, null);
      assert.equal(existingDesign.assistant_avatar_updated_at, null);

      await assert.rejects(sql`
        update widgets set assistant_avatar_sha256 = ${'a'.repeat(64)} where id = ${ids.widget}
      `.execute(database), (error) => error?.code === '23514');

      assertMigrationSuccess(await migrator.migrateDown());
      assert.equal(await columnExists(database, 'messages', 'message_kind'), false);
      assert.equal(await columnExists(database, 'messages', 'reply_to_message_id'), false);
      assert.equal(await columnExists(database, 'widgets', 'locale'), true);

      assertMigrationSuccess(await migrator.migrateDown());
      assert.equal(await columnExists(database, 'widgets', 'locale'), false);
      assert.equal(await columnExists(database, 'widgets', 'assistant_avatar_bytes'), false);
      assert.equal(await tableExists(database, 'widget_identity_providers'), true);

      assertMigrationSuccess(await migrator.migrateDown());
      assert.equal(await tableExists(database, 'widget_identity_providers'), false);
      assert.equal(await tableExists(database, 'authenticated_visitors'), false);
      assert.equal(await columnExists(database, 'widgets', 'auth_policy'), false);
      assert.equal(await tableExists(database, 'panda_gateway_mtls_credentials'), true);

      assertMigrationSuccess(await migrator.migrateDown());
      assert.equal(await tableExists(database, 'panda_gateway_mtls_credentials'), false);
      assert.equal(await columnExists(database, 'widgets', 'panda_route_handle'), false);
      assert.equal(await columnExists(database, 'panda_delivery_intents', 'route_handle_snapshot'), false);

      assertMigrationSuccess(await migrator.migrateDown());
      assert.equal(await columnExists(database, 'widgets', 'panda_route_handle'), true);
      assert.equal(await columnExists(database, 'panda_delivery_intents', 'route_handle_snapshot'), true);

      assertMigrationSuccess(await migrator.migrateDown());
      assert.equal(await tableExists(database, 'panda_widget_connections'), false);
    });

    await suite.test('migration 0014 backfills terminal correlations and enforces progress shape', async () => {
      await resetDatabase(database);
      const migrator = createMigrator(database);
      assertMigrationSuccess(await migrator.migrateTo('0013_widget_design_customization'));
      await seedConversation(database);
      const fixture = await seedIntent(database, 1);
      const terminalMessageId = '70000000-0000-4000-8000-000000000001';
      await database.insertInto('messages').values({
        id: terminalMessageId,
        conversation_id: ids.conversation,
        seq: 2,
        sender: 'agent',
        client_message_id: `panda-reply-v1:${fixture.intentId}`,
        body: 'Existing terminal reply',
      }).execute();

      assertMigrationSuccess(await migrator.migrateToLatest());
      const backfilled = await database
        .selectFrom('messages')
        .select(['message_kind', 'reply_to_message_id'])
        .where('id', '=', terminalMessageId)
        .executeTakeFirstOrThrow();
      assert.deepEqual(backfilled, {
        message_kind: 'message',
        reply_to_message_id: fixture.messageId,
      });
      assert.equal(await indexExists(database, 'messages_reply_to_message_id_idx'), true);

      await assert.rejects(
        sql`insert into messages (
          id, conversation_id, seq, sender, message_kind, reply_to_message_id, client_message_id, body
        ) values (
          '70000000-0000-4000-8000-000000000002', ${ids.conversation}, 3,
          'visitor', 'progress', ${fixture.messageId}, 'panda-progress-v1:invalid', 'Invalid progress'
        )`.execute(database),
        (error) => error?.code === '23514',
      );
      await assert.rejects(
        sql`insert into messages (
          id, conversation_id, seq, sender, message_kind, reply_to_message_id, client_message_id, body
        ) values (
          '70000000-0000-4000-8000-000000000003', ${ids.conversation}, 3,
          'agent', 'progress', null, 'panda-progress-v1:uncorrelated', 'Invalid progress'
        )`.execute(database),
        (error) => error?.code === '23514',
      );
    });

    await suite.test('authenticated identities recover one account session and cannot cross account boundaries', async () => {
      await migrateFresh(database);
      const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 7));
      await database.insertInto('sites').values({ id: ids.site, name: 'Identity site' }).execute();
      await database.insertInto('widgets').values({
        id: ids.widget,
        site_id: ids.site,
        public_key: 'identity-widget',
        name: 'Identity widget',
      }).execute();
      await database.insertInto('allowed_domains').values({
        widget_id: ids.widget,
        domain: 'hub.example.com',
        enabled: true,
      }).execute();
      const configured = await saveWidgetIdentityConfiguration(database, crypto, {
        widgetId: ids.widget,
        authPolicy: 'require-authenticated',
        issuer: 'urn:metabase:test-site',
      });
      assert.ok(configured.identitySecret);

      const app = buildApp({
        database,
        pandaGateway: {
          crypto,
          publicAppOrigin: 'https://chat.example.com',
          gatewayClient: {
            acquireAccessToken: async () => ({ accessToken: 'unused', expiresIn: 300 }),
            sendEvent: async () => ({ eventId: 'unused', replayed: false }),
          },
        },
      });
      const url = '/api/widgets/identity-widget';
      const originHeaders = { origin: 'https://hub.example.com' };
      const firstToken = signIdentityJwt(configured.identitySecret, {
        iss: 'urn:metabase:test-site',
        aud: 'identity-widget',
        sub: 'user-1',
        name: 'First User',
        email: 'first@example.com',
      });
      const secondToken = signIdentityJwt(configured.identitySecret, {
        iss: 'urn:metabase:test-site',
        aud: 'identity-widget',
        sub: 'user-2',
        name: 'Second User',
        email: 'second@example.com',
      });

      try {
        const anonymous = await app.inject({
          method: 'POST',
          url: `${url}/visitor-session`,
          headers: originHeaders,
          payload: {},
        });
        assert.equal(anonymous.statusCode, 401);

        const firstHeaders = { ...originHeaders, authorization: `Bearer ${firstToken}` };
        const firstBrowser = await app.inject({ method: 'POST', url: `${url}/visitor-session`, headers: firstHeaders, payload: {} });
        const otherBrowser = await app.inject({ method: 'POST', url: `${url}/visitor-session`, headers: firstHeaders, payload: {} });
        assert.equal(firstBrowser.statusCode, 200);
        assert.equal(otherBrowser.statusCode, 200);
        assert.equal(otherBrowser.json().visitorSession.id, firstBrowser.json().visitorSession.id);

        const firstConversation = await app.inject({
          method: 'POST',
          url: `${url}/conversations`,
          headers: firstHeaders,
          payload: { visitorSessionId: firstBrowser.json().visitorSession.id },
        });
        assert.equal(firstConversation.statusCode, 200);

        const secondHeaders = { ...originHeaders, authorization: `Bearer ${secondToken}` };
        const secondVisitor = await app.inject({ method: 'POST', url: `${url}/visitor-session`, headers: secondHeaders, payload: {} });
        assert.equal(secondVisitor.statusCode, 200);
        assert.notEqual(secondVisitor.json().visitorSession.id, firstBrowser.json().visitorSession.id);

        const guessedRead = await app.inject({
          method: 'GET',
          url: `${url}/messages?visitorSessionId=${firstBrowser.json().visitorSession.id}&conversationId=${firstConversation.json().conversation.id}`,
          headers: secondHeaders,
        });
        assert.equal(guessedRead.statusCode, 404);
      } finally {
        await app.close();
      }
    });

    await suite.test('mTLS credentials enforce connection ownership, state uniqueness, hard-cut rotation, and cascade deletion', async () => {
      await migrateFresh(database);
      const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 7));
      await seedConversation(database);
      await savePandaWidgetConnection(database, crypto, {
        widgetId: ids.widget,
        gatewayBaseUrl: 'https://gateway.example.com',
        eventType: 'chat.widget.message',
        clientId: 'widget-client',
        clientSecret: 'widget-secret',
      });
      const firstConnection = await readPandaWidgetConnection(database, ids.widget);
      assert.ok(firstConnection);

      assert.equal(await insertPendingPandaGatewayMtlsCredential(database, mtlsFixture({
        credentialId: '50000000-0000-4000-8000-000000000010',
        connectionRevision: firstConnection.revision,
        crypto,
      })), 'created');
      assert.equal(await insertPendingPandaGatewayMtlsCredential(database, mtlsFixture({
        credentialId: '50000000-0000-4000-8000-000000000011',
        connectionRevision: firstConnection.revision,
        crypto,
      })), 'pending_exists');
      assert.equal(await activatePendingPandaGatewayMtlsCredential(database, ids.widget), 'pending_not_tested');

      const firstCredentialId = '50000000-0000-4000-8000-000000000010';
      assert.equal(await recordPandaGatewayMtlsCredentialTest(database, {
        widgetId: ids.widget,
        credentialId: firstCredentialId,
        state: 'pending',
        status: 'success',
        errorCode: null,
        connectionRevision: firstConnection.revision,
      }), true);
      assert.equal(await activatePendingPandaGatewayMtlsCredential(database, ids.widget), 'activated');
      const activeConnection = await readPandaWidgetConnection(database, ids.widget);
      assert.equal(activeConnection.revision, firstConnection.revision + 1);
      assert.equal((await readPandaGatewayMtlsCredentials(database, ids.widget)).active.id, firstCredentialId);

      const rotationId = '50000000-0000-4000-8000-000000000012';
      assert.equal(await insertPendingPandaGatewayMtlsCredential(database, mtlsFixture({
        credentialId: rotationId,
        connectionRevision: activeConnection.revision,
        crypto,
      })), 'created');
      assert.equal(await recordPandaGatewayMtlsCredentialTest(database, {
        widgetId: ids.widget,
        credentialId: rotationId,
        state: 'pending',
        status: 'success',
        errorCode: null,
        connectionRevision: activeConnection.revision,
      }), true);
      assert.equal(await activatePendingPandaGatewayMtlsCredential(database, ids.widget), 'activated');
      const rotated = await readPandaGatewayMtlsCredentials(database, ids.widget);
      assert.equal(rotated.active.id, rotationId);
      assert.equal(rotated.pending, null);
      assert.equal(await database.selectFrom('panda_gateway_mtls_credentials').select('id').where('id', '=', firstCredentialId).executeTakeFirst(), undefined);

      const rotatedConnection = await readPandaWidgetConnection(database, ids.widget);
      const stagedId = '50000000-0000-4000-8000-000000000014';
      assert.equal(await insertPendingPandaGatewayMtlsCredential(database, mtlsFixture({
        credentialId: stagedId,
        connectionRevision: rotatedConnection.revision,
        crypto,
      })), 'created');
      assert.equal(await recordPandaGatewayMtlsCredentialTest(database, {
        widgetId: ids.widget,
        credentialId: stagedId,
        state: 'pending',
        status: 'success',
        errorCode: null,
        connectionRevision: rotatedConnection.revision,
      }), true);
      await savePandaWidgetConnection(database, crypto, {
        widgetId: ids.widget,
        gatewayBaseUrl: 'https://gateway.example.com/changed-path',
        eventType: 'chat.widget.changed',
        clientId: 'widget-client',
      });
      assert.equal((await readPandaGatewayMtlsCredentials(database, ids.widget)).pending.lastTestStatus, null);
      assert.equal(await activatePendingPandaGatewayMtlsCredential(database, ids.widget), 'pending_not_tested');

      await savePandaWidgetConnection(database, crypto, {
        widgetId: ids.widget,
        gatewayBaseUrl: 'https://new-gateway.example.com',
        eventType: 'chat.widget.changed',
        clientId: 'widget-client',
      });
      assert.deepEqual(await readPandaGatewayMtlsCredentials(database, ids.widget), { active: null, pending: null });

      await assert.rejects(sql`
        insert into panda_gateway_mtls_credentials (
          id, widget_id, state, encrypted_bundle, ca_fingerprint_sha256,
          client_fingerprint_sha256, not_before, not_after
        ) values (
          '50000000-0000-4000-8000-000000000013', ${ids.widget}, 'broken', 'ciphertext',
          ${'a'.repeat(64)}, ${'b'.repeat(64)}, now(), now() + interval '1 day'
        )
      `.execute(database), (error) => error?.code === '23514');

      const changedConnection = await readPandaWidgetConnection(database, ids.widget);
      assert.equal(await insertPendingPandaGatewayMtlsCredential(database, mtlsFixture({
        credentialId: '50000000-0000-4000-8000-000000000015',
        connectionRevision: changedConnection.revision,
        crypto,
      })), 'created');

      await database.deleteFrom('widgets').where('id', '=', ids.widget).execute();
      assert.deepEqual(await database.selectFrom('panda_gateway_mtls_credentials').select('id').execute(), []);
      assert.equal(await readPandaWidgetConnection(database, ids.widget), null);
    });

    await suite.test('authenticated mTLS routes stage, test enforcement, expose only the CA, activate, and disable', async () => {
      await migrateFresh(database);
      const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 7));
      await seedConversation(database);
      await seedConsoleOwner(database);
      await savePandaWidgetConnection(database, crypto, {
        widgetId: ids.widget,
        gatewayBaseUrl: 'https://gateway.example.com/gateway',
        eventType: 'chat.widget.message',
        clientId: 'widget-client',
        clientSecret: 'widget-secret',
      });
      const generatedBundle = {
        caCertificatePem: '-----BEGIN CERTIFICATE-----\npublic-ca-only\n-----END CERTIFICATE-----\n',
        certificateChainPem: '-----BEGIN CERTIFICATE-----\nprivate-client-chain\n-----END CERTIFICATE-----\n',
        privateKeyPem: '-----BEGIN PRIVATE KEY-----\nnever-return-this\n-----END PRIVATE KEY-----\n',
      };
      const app = buildApp({
        database,
        pandaGateway: {
          crypto,
          publicAppOrigin: 'https://chat.example.com',
          certificateIssuer: {
            generate: async () => ({
              bundle: generatedBundle,
              caFingerprintSha256: 'a'.repeat(64),
              clientFingerprintSha256: 'b'.repeat(64),
              notBefore: new Date('2026-08-03T11:55:00.000Z'),
              notAfter: new Date('2027-08-03T12:00:00.000Z'),
            }),
          },
          gatewayClient: {
            acquireAccessToken: async (credentials) => {
              if (!credentials.clientTls) throw new PandaGatewayRequestError('gateway_network_error');
              return { accessToken: 'access-token', expiresIn: 300 };
            },
            sendEvent: async () => ({ eventId: 'unused', replayed: false }),
          },
        },
      });
      const basePath = `/api/console/sites/${ids.site}/widgets/${ids.widget}/panda-connection`;
      const authHeaders = { cookie: `pcw_session=${consoleSessionToken}`, 'x-panda-csrf': '1' };

      try {
        const initial = await app.inject({ method: 'GET', url: basePath, headers: authHeaders });
        assert.equal(initial.statusCode, 200);
        assert.equal(initial.json().mtls.status, 'disabled');

        const staged = await app.inject({ method: 'POST', url: `${basePath}/mtls/pending`, headers: authHeaders });
        assert.equal(staged.statusCode, 201);
        assert.equal(staged.json().mtls.status, 'pending');
        assert.doesNotMatch(staged.body, /BEGIN (?:CERTIFICATE|PRIVATE KEY)|never-return-this|private-client-chain/);

        const ca = await app.inject({ method: 'GET', url: `${basePath}/mtls/pending/ca.pem`, headers: authHeaders });
        assert.equal(ca.statusCode, 200);
        assert.equal(ca.body, generatedBundle.caCertificatePem);
        assert.match(ca.headers['content-disposition'], /^attachment;/);
        assert.equal(ca.headers['cache-control'], 'no-store');
        assert.doesNotMatch(ca.body, /PRIVATE KEY|never-return-this|private-client-chain/);

        const premature = await app.inject({ method: 'POST', url: `${basePath}/mtls/pending/activate`, headers: authHeaders });
        assert.equal(premature.statusCode, 409);
        assert.deepEqual(premature.json(), { error: 'panda_mtls_pending_not_tested' });

        const tested = await app.inject({ method: 'POST', url: `${basePath}/mtls/pending/test`, headers: authHeaders });
        assert.equal(tested.statusCode, 200);
        assert.deepEqual(tested.json(), { ok: true });

        const activated = await app.inject({ method: 'POST', url: `${basePath}/mtls/pending/activate`, headers: authHeaders });
        assert.equal(activated.statusCode, 200);
        assert.equal(activated.json().mtls.status, 'active');
        assert.doesNotMatch(activated.body, /BEGIN (?:CERTIFICATE|PRIVATE KEY)|never-return-this|private-client-chain/);

        const activeTest = await app.inject({ method: 'POST', url: `${basePath}/test`, headers: authHeaders });
        assert.equal(activeTest.statusCode, 200);
        const disabled = await app.inject({ method: 'DELETE', url: `${basePath}/mtls`, headers: authHeaders });
        assert.equal(disabled.statusCode, 204);
        assert.deepEqual(await readPandaGatewayMtlsCredentials(database, ids.widget), { active: null, pending: null });
      } finally {
        await app.close();
      }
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

    await suite.test('a full delivery batch shares two connections with API reads', { timeout: 15_000 }, async () => {
      await migrateFresh(database);
      await seedConversation(database);
      const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 7));
      await savePandaWidgetConnection(database, crypto, {
        widgetId: ids.widget,
        gatewayBaseUrl: 'https://gateway.example.com',
        eventType: 'chat.widget.message',
        clientId: 'widget-client',
        clientSecret: 'widget-secret',
      });
      for (let seq = 1; seq <= 25; seq++) await seedIntent(database, seq);

      const sentKeys = new Set();
      const count = await runPandaDeliveryBatch({
        database, crypto,
        publicAppOrigin: 'https://chat.example.com',
        now: () => new Date('2026-08-03T12:00:00.000Z'),
        gatewayClient: {
          acquireAccessToken: async () => ({ accessToken: 'access-token', expiresIn: 300 }),
          sendEvent: async (_credentials, _accessToken, event) => {
            // A network request must not hold a connection needed by an incoming read.
            await readMessagesForConversation(database, ids.conversation, { afterSeq: 24 });
            sentKeys.add(event.idempotencyKey);
            return { eventId: `gateway-${event.idempotencyKey}`, replayed: false };
          },
        },
      });
      assert.equal(count, 25);
      assert.equal(sentKeys.size, count);
      const rows = await database.selectFrom('panda_delivery_intents').select(['status', 'attempt_count']).execute();
      assert.equal(rows.length, count);
      assert.ok(rows.every((row) => row.status === 'sent' && row.attempt_count === 1));
    });

    await suite.test('pending mTLS never affects delivery while the active identity covers OAuth and events', async () => {
      await migrateFresh(database);
      const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 7));
      const oauthTls = [];
      const eventTls = [];
      const gatewayClient = {
        acquireAccessToken: async (credentials) => {
          oauthTls.push(credentials.clientTls);
          return { accessToken: `access-${oauthTls.length}`, expiresIn: 300 };
        },
        sendEvent: async (credentials, _accessToken, event) => {
          eventTls.push(credentials.clientTls);
          return { eventId: `gateway-${event.idempotencyKey}`, replayed: false };
        },
      };

      await seedConversation(database);
      await savePandaWidgetConnection(database, crypto, {
        widgetId: ids.widget,
        gatewayBaseUrl: 'https://gateway.example.com/gateway',
        eventType: 'chat.widget.message',
        clientId: 'widget-client',
        clientSecret: 'widget-secret',
      });
      const connection = await readPandaWidgetConnection(database, ids.widget);
      const credentialId = '50000000-0000-4000-8000-000000000020';
      assert.equal(await insertPendingPandaGatewayMtlsCredential(database, mtlsFixture({
        credentialId,
        connectionRevision: connection.revision,
        crypto,
      })), 'created');

      await seedIntent(database, 1);
      await runPandaDeliveryBatch({
        database,
        crypto,
        gatewayClient,
        publicAppOrigin: 'https://chat.example.com',
        now: () => new Date('2026-08-03T12:00:00.000Z'),
      });
      assert.equal(oauthTls[0], undefined);
      assert.equal(eventTls[0], undefined);

      assert.equal(await recordPandaGatewayMtlsCredentialTest(database, {
        widgetId: ids.widget,
        credentialId,
        state: 'pending',
        status: 'success',
        errorCode: null,
        connectionRevision: connection.revision,
      }), true);
      assert.equal(await activatePendingPandaGatewayMtlsCredential(database, ids.widget), 'activated');
      await seedIntent(database, 2);
      await runPandaDeliveryBatch({
        database,
        crypto,
        gatewayClient,
        publicAppOrigin: 'https://chat.example.com',
        now: () => new Date('2026-08-03T12:00:00.000Z'),
      });
      assert.deepEqual(oauthTls[1], {
        origin: 'https://gateway.example.com',
        certificateChainPem: '-----BEGIN CERTIFICATE-----\nclient-public\n-----END CERTIFICATE-----\n',
        privateKeyPem: '-----BEGIN PRIVATE KEY-----\nclient-private\n-----END PRIVATE KEY-----\n',
      });
      assert.deepEqual(eventTls[1], oauthTls[1]);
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

    await suite.test('durable progress is ordered, idempotent, bounded, and terminal replies close the intent', async () => {
      await migrateFresh(database);
      await seedConversation(database);
      const fixture = await seedIntent(database, 1);
      const [claimed] = await claimPandaDeliveryIntentBatch(database, {
        now: new Date('2026-08-03T12:00:00.000Z'),
        claimId: '50000000-0000-4000-8000-000000000005',
      });
      assert.ok(claimed);

      const firstPayload = progressPayload(fixture, 'pg_first', 'Checking the dashboard.');
      const first = await applyPandaProgressIngressPayloadV1(database, firstPayload, {
        now: new Date('2026-08-03T12:00:01.000Z'),
        progressLimit: 2,
      });
      assert.equal(first.applied, true);
      assert.equal(first.inserted, true);
      assert.equal(first.message.kind, 'progress');
      assert.equal(first.message.replyToMessageId, fixture.messageId);

      const replay = await applyPandaProgressIngressPayloadV1(database, firstPayload, { progressLimit: 2 });
      assert.deepEqual(
        { applied: replay.applied, inserted: replay.applied ? replay.inserted : null },
        { applied: true, inserted: false },
      );

      const conflictingReplay = await applyPandaProgressIngressPayloadV1(
        database,
        progressPayload(fixture, 'pg_first', 'Different text.'),
        { progressLimit: 2 },
      );
      assert.deepEqual(conflictingReplay, { applied: false, reason: 'idempotency_conflict' });

      const second = await applyPandaProgressIngressPayloadV1(
        database,
        progressPayload(fixture, 'pg_second', 'Checking the underlying records.'),
        { now: new Date('2026-08-03T12:00:02.000Z'), progressLimit: 2 },
      );
      assert.equal(second.applied, true);
      assert.equal(second.inserted, true);

      const overLimit = await applyPandaProgressIngressPayloadV1(
        database,
        progressPayload(fixture, 'pg_third', 'One more update.'),
        { progressLimit: 2 },
      );
      assert.deepEqual(overLimit, { applied: false, reason: 'progress_limit_reached' });

      const replyPayload = {
        version: 1,
        kind: 'panda-chat-widget.reply',
        correlationIds: correlationIds(fixture),
        reply: { text: 'The records are healthy.' },
      };
      const final = await applyPandaReplyIngressPayloadV1(database, replyPayload, {
        now: new Date('2026-08-03T12:00:03.000Z'),
      });
      assert.equal(final.applied, true);
      assert.equal(final.inserted, true);
      assert.equal(final.message.kind, 'message');
      assert.equal(final.message.replyToMessageId, fixture.messageId);

      const replayAfterFinal = await applyPandaProgressIngressPayloadV1(database, firstPayload, { progressLimit: 2 });
      assert.equal(replayAfterFinal.applied, true);
      assert.equal(replayAfterFinal.inserted, false);
      const newAfterFinal = await applyPandaProgressIngressPayloadV1(
        database,
        progressPayload(fixture, 'pg_after-final', 'Too late.'),
        { progressLimit: 2 },
      );
      assert.deepEqual(newAfterFinal, { applied: false, reason: 'intent_reply_state_conflict' });

      const durableMessages = await readMessagesForConversation(database, ids.conversation);
      assert.deepEqual(
        durableMessages.map(({ seq, sender, kind, replyToMessageId, body }) => ({
          seq,
          sender,
          kind,
          replyToMessageId,
          body,
        })),
        [
          { seq: 1, sender: 'visitor', kind: 'message', replyToMessageId: null, body: 'Visitor message 1' },
          { seq: 2, sender: 'agent', kind: 'progress', replyToMessageId: fixture.messageId, body: 'Checking the dashboard.' },
          { seq: 3, sender: 'agent', kind: 'progress', replyToMessageId: fixture.messageId, body: 'Checking the underlying records.' },
          { seq: 4, sender: 'agent', kind: 'message', replyToMessageId: fixture.messageId, body: 'The records are healthy.' },
        ],
      );

      const intent = await database
        .selectFrom('panda_delivery_intents')
        .select(['status', 'replied_at'])
        .where('id', '=', fixture.intentId)
        .executeTakeFirstOrThrow();
      assert.equal(intent.status, 'replied');
      assert.ok(intent.replied_at);
    });

    await suite.test('progress and final races serialize without writing progress after completion', async () => {
      await migrateFresh(database);
      const secondDatabase = createDatabase({ url: databaseUrl });

      try {
        await seedConversation(database);
        const fixture = await seedIntent(database, 1);
        const [claimed] = await claimPandaDeliveryIntentBatch(database, {
          now: new Date('2026-08-03T12:00:00.000Z'),
          claimId: '50000000-0000-4000-8000-000000000006',
        });
        assert.ok(claimed);

        const [progress, final] = await Promise.all([
          applyPandaProgressIngressPayloadV1(
            database,
            progressPayload(fixture, 'pg_race', 'Race-safe progress.'),
            { now: new Date('2026-08-03T12:00:01.000Z') },
          ),
          applyPandaReplyIngressPayloadV1(secondDatabase, {
            version: 1,
            kind: 'panda-chat-widget.reply',
            correlationIds: correlationIds(fixture),
            reply: { text: 'Race-safe final.' },
          }, { now: new Date('2026-08-03T12:00:01.000Z') }),
        ]);

        assert.equal(final.applied, true);
        assert.ok(progress.applied || progress.reason === 'intent_reply_state_conflict');
        const agentMessages = await database
          .selectFrom('messages')
          .select(['seq', 'message_kind'])
          .where('conversation_id', '=', ids.conversation)
          .where('sender', '=', 'agent')
          .orderBy('seq', 'asc')
          .execute();
        assert.equal(agentMessages.at(-1)?.message_kind, 'message');
        assert.equal(agentMessages.filter((message) => message.message_kind === 'message').length, 1);
      } finally {
        await closeDatabase(secondDatabase);
      }
    });

    await suite.test('concurrent visitor sends share the progress/final conversation sequence lock', async () => {
      await migrateFresh(database);
      await seedConversation(database);
      await database.insertInto('allowed_domains').values({
        widget_id: ids.widget,
        domain: 'localhost',
        enabled: true,
      }).execute();
      const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 7));
      await savePandaWidgetConnection(database, crypto, {
        widgetId: ids.widget,
        gatewayBaseUrl: 'https://gateway.example.com',
        eventType: 'chat.widget.message',
        clientId: 'widget-client',
        clientSecret: 'widget-secret',
      });
      await sql`
        create function delay_concurrent_visitor_insert() returns trigger
        language plpgsql as $$
        begin
          if new.sender = 'visitor' and new.client_message_id like 'concurrent-client-%' then
            perform pg_sleep(0.02);
          end if;
          return new;
        end
        $$
      `.execute(database);
      await sql`
        create trigger delay_concurrent_visitor_insert
          before insert on messages
          for each row execute function delay_concurrent_visitor_insert()
      `.execute(database);
      const app = buildApp({
        database,
        pandaGateway: {
          crypto,
          publicAppOrigin: 'https://chat.example.com',
          gatewayClient: {
            acquireAccessToken: async () => ({ accessToken: 'unused', expiresIn: 300 }),
            sendEvent: async () => ({ eventId: 'unused', replayed: false }),
          },
        },
      });

      try {
        const responses = await Promise.all(Array.from({ length: 8 }, (_, index) => app.inject({
          method: 'POST',
          url: '/api/widgets/delivery-widget/messages',
          headers: { origin: 'http://localhost:5173' },
          payload: {
            visitorSessionId: ids.session,
            conversationId: ids.conversation,
            clientMessageId: `concurrent-client-${index + 1}`,
            body: `Concurrent visitor message ${index + 1}`,
          },
        })));

        assert.deepEqual(responses.map((response) => response.statusCode), Array(8).fill(200));
        const messages = await database
          .selectFrom('messages')
          .select(['seq', 'client_message_id'])
          .where('conversation_id', '=', ids.conversation)
          .orderBy('seq', 'asc')
          .execute();
        assert.deepEqual(messages.map((message) => message.seq), [1, 2, 3, 4, 5, 6, 7, 8]);
        assert.equal(new Set(messages.map((message) => message.client_message_id)).size, 8);
      } finally {
        await app.close();
      }
    });

    await suite.test('the production progress limit is exactly 100 durable items per intent', async () => {
      await migrateFresh(database);
      await seedConversation(database);
      const fixture = await seedIntent(database, 1);
      const [claimed] = await claimPandaDeliveryIntentBatch(database, {
        now: new Date('2026-08-03T12:00:00.000Z'),
        claimId: '50000000-0000-4000-8000-000000000007',
      });
      assert.ok(claimed);

      await database.insertInto('messages').values(Array.from({ length: 100 }, (_, index) => ({
        conversation_id: ids.conversation,
        seq: index + 2,
        sender: 'agent',
        message_kind: 'progress',
        reply_to_message_id: fixture.messageId,
        client_message_id: `panda-progress-v1:${fixture.intentId}:pg_seed-${index + 1}`,
        body: `Progress ${index + 1}`,
      }))).execute();

      const result = await applyPandaProgressIngressPayloadV1(
        database,
        progressPayload(fixture, 'pg_over-limit', 'This is item 101.'),
      );
      assert.deepEqual(result, { applied: false, reason: 'progress_limit_reached' });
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

async function indexExists(database, indexName) {
  const result = await sql`
    select exists (
      select 1 from pg_indexes
      where schemaname = 'public' and indexname = ${indexName}
    ) as exists
  `.execute(database);
  return result.rows[0]?.exists === true;
}

function mtlsFixture({ credentialId, connectionRevision, crypto }) {
  return {
    id: credentialId,
    widgetId: ids.widget,
    encryptedBundle: crypto.encryptMtlsCredential({
      caCertificatePem: '-----BEGIN CERTIFICATE-----\nca-public\n-----END CERTIFICATE-----\n',
      certificateChainPem: '-----BEGIN CERTIFICATE-----\nclient-public\n-----END CERTIFICATE-----\n',
      privateKeyPem: '-----BEGIN PRIVATE KEY-----\nclient-private\n-----END PRIVATE KEY-----\n',
    }, ids.widget, credentialId),
    caFingerprintSha256: 'a'.repeat(64),
    clientFingerprintSha256: 'b'.repeat(64),
    notBefore: new Date('2026-08-03T11:55:00.000Z'),
    notAfter: new Date('2027-08-03T12:00:00.000Z'),
    expectedConnectionRevision: connectionRevision,
    now: new Date('2026-08-03T12:00:00.000Z'),
  };
}

async function seedConsoleOwner(database) {
  const now = new Date('2026-08-03T12:00:00.000Z');
  await database.insertInto('users').values({
    id: ids.user,
    email: 'owner@example.test',
    password_hash: 'unused-in-session-auth',
    created_at: now,
    updated_at: now,
  }).execute();
  await database.insertInto('workspaces').values({
    id: ids.workspace,
    owner_user_id: ids.user,
    name: 'mTLS workspace',
    created_at: now,
    updated_at: now,
  }).execute();
  await database.updateTable('sites').set({ workspace_id: ids.workspace }).where('id', '=', ids.site).execute();
  await database.insertInto('auth_sessions').values({
    id: ids.authSession,
    user_id: ids.user,
    token_hash: hashSessionToken(consoleSessionToken),
    created_at: now,
    last_seen_at: now,
    expires_at: new Date('2030-01-01T00:00:00.000Z'),
    revoked_at: null,
  }).execute();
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

function correlationIds(fixture) {
  return {
    intentId: fixture.intentId,
    widgetId: ids.widget,
    conversationId: ids.conversation,
    visitorSessionId: ids.session,
    visitorMessageId: fixture.messageId,
    clientMessageId: fixture.clientMessageId,
  };
}

function progressPayload(fixture, id, text) {
  return {
    version: 1,
    kind: 'panda-chat-widget.progress',
    correlationIds: correlationIds(fixture),
    progress: { id, text },
  };
}

function signIdentityJwt(secret, claims) {
  const now = Math.floor(Date.now() / 1_000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ ...claims, iat: now, exp: now + 300 })).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const signature = createHmac('sha256', secret).update(signingInput).digest('base64url');
  return `${signingInput}.${signature}`;
}
