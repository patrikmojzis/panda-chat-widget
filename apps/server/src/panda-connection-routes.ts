import { randomUUID } from 'node:crypto';

import type { FastifyInstance } from 'fastify';

import { requireAuthenticatedApi, requireUnsafeRequestCsrf, setNoStore } from './auth-guard.ts';
import type { DatabaseClient } from './db.ts';
import type { PandaConnectionCrypto } from './panda-connection-crypto.ts';
import type { PandaGatewayClient, PandaGatewayConnectionCredentials } from './panda-gateway-client.ts';
import { PandaGatewayRequestError } from './panda-gateway-client.ts';
import { normalizePandaGatewayBaseUrl } from './panda-gateway-url.ts';
import type { PandaMtlsCertificateIssuer } from './panda-mtls-certificate.ts';
import {
  activatePendingPandaGatewayMtlsCredential,
  deletePendingPandaGatewayMtlsCredential,
  disablePandaGatewayMtls,
  insertPendingPandaGatewayMtlsCredential,
  readPandaGatewayMtlsCredential,
  readPandaGatewayMtlsCredentials,
  recordPandaGatewayMtlsCredentialTest,
  type PandaGatewayMtlsCredential,
} from './panda-mtls-credentials.ts';
import {
  pandaGatewayClientTlsIdentity,
} from './panda-mtls-runtime.ts';
import {
  deletePandaWidgetConnection,
  readPandaWidgetConnection,
  recordPandaConnectionTest,
  rotatePandaWidgetReplyToken,
  savePandaWidgetConnection,
  type PandaWidgetConnection,
} from './panda-widget-connections.ts';

export type PandaConnectionRouteOptions = {
  database: DatabaseClient;
  crypto: PandaConnectionCrypto | null;
  certificateIssuer: PandaMtlsCertificateIssuer;
  gatewayClient: PandaGatewayClient;
  publicAppOrigin: string | null;
};

type WidgetParams = { siteId: string; widgetId: string };
type ConnectionRoute = { Params: WidgetParams; Body: unknown };

export function registerPandaConnectionRoutes(app: FastifyInstance, options: PandaConnectionRouteOptions): void {
  const path = '/api/console/sites/:siteId/widgets/:widgetId/panda-connection';

  app.get<ConnectionRoute>(path, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply);
    if (!owned) return;
    const connection = await readPandaWidgetConnection(options.database, owned.widgetId);
    return reply.send(await connectionResponse(connection, options));
  });

  app.put<ConnectionRoute>(path, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply, true);
    if (!owned) return;
    if (!options.crypto || !options.publicAppOrigin) {
      return reply.status(503).send({ error: 'panda_gateway_platform_unavailable' });
    }
    const parsed = parseConnectionBody(request.body);
    if (!parsed.valid) return reply.status(400).send({ error: 'invalid_panda_connection', reason: parsed.reason });
    const saved = await savePandaWidgetConnection(options.database, options.crypto, {
      widgetId: owned.widgetId,
      ...parsed.value,
    });
    if ('error' in saved) {
      return reply.status(400).send({ error: 'invalid_panda_connection', reason: saved.error });
    }
    return reply.send({ ...(await connectionResponse(saved.connection, options)), replyToken: saved.replyToken });
  });

  app.delete<ConnectionRoute>(path, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply, true);
    if (!owned) return;
    await deletePandaWidgetConnection(options.database, owned.widgetId);
    return reply.status(204).send(null);
  });

  app.post<ConnectionRoute>(`${path}/reply-token/rotate`, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply, true);
    if (!owned) return;
    if (!options.crypto) return reply.status(503).send({ error: 'panda_gateway_platform_unavailable' });
    const token = await rotatePandaWidgetReplyToken(options.database, options.crypto, owned.widgetId);
    return token
      ? reply.send({ replyToken: token })
      : reply.status(409).send({ error: 'panda_connection_not_configured' });
  });

  app.post<ConnectionRoute>(`${path}/test`, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply, true);
    if (!owned) return;
    if (!options.crypto) return reply.status(503).send({ error: 'panda_gateway_platform_unavailable' });
    const connection = await readPandaWidgetConnection(options.database, owned.widgetId);
    if (!connection) return reply.status(409).send({ error: 'panda_connection_not_configured' });
    const activeCredential = await readPandaGatewayMtlsCredential(options.database, owned.widgetId, 'active');

    try {
      const clientSecret = options.crypto.decryptClientSecret(
        connection.encryptedClientSecret,
        connection.widgetId,
        connection.clientId,
      );
      const clientTls = activeCredential
        ? pandaGatewayClientTlsIdentity(options.crypto, activeCredential, connection.gatewayBaseUrl)
        : undefined;
      await options.gatewayClient.acquireAccessToken({
        gatewayBaseUrl: connection.gatewayBaseUrl,
        clientId: connection.clientId,
        clientSecret,
        ...(clientTls ? { clientTls } : {}),
      });
      await recordPandaConnectionTest(options.database, {
        widgetId: connection.widgetId,
        revision: connection.revision,
        status: 'success',
        errorCode: null,
      });
      if (activeCredential) {
        await recordPandaGatewayMtlsCredentialTest(options.database, {
          widgetId: connection.widgetId,
          credentialId: activeCredential.id,
          state: 'active',
          status: 'success',
          errorCode: null,
          connectionRevision: connection.revision,
        });
      }
      return reply.send({ ok: true });
    } catch (error) {
      const code = safeConnectionErrorCode(error);
      await recordPandaConnectionTest(options.database, {
        widgetId: connection.widgetId,
        revision: connection.revision,
        status: 'failed',
        errorCode: code,
      });
      if (activeCredential) {
        await recordPandaGatewayMtlsCredentialTest(options.database, {
          widgetId: connection.widgetId,
          credentialId: activeCredential.id,
          state: 'active',
          status: 'failed',
          errorCode: code,
          connectionRevision: connection.revision,
        });
      }
      return reply.status(502).send({ error: 'panda_connection_test_failed', reason: code });
    }
  });

  app.post<ConnectionRoute>(`${path}/mtls/pending`, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply, true);
    if (!owned) return;
    if (!options.crypto) return reply.status(503).send({ error: 'panda_gateway_platform_unavailable' });
    const connection = await readPandaWidgetConnection(options.database, owned.widgetId);
    if (!connection) return reply.status(409).send({ error: 'panda_connection_not_configured' });
    const credentials = await readPandaGatewayMtlsCredentials(options.database, owned.widgetId);
    if (credentials.pending) return reply.status(409).send({ error: 'panda_mtls_pending_exists' });

    const credentialId = randomUUID();
    const generated = await options.certificateIssuer.generate({
      credentialId,
      widgetId: owned.widgetId,
    });
    const result = await insertPendingPandaGatewayMtlsCredential(options.database, {
      id: credentialId,
      widgetId: owned.widgetId,
      encryptedBundle: options.crypto.encryptMtlsCredential(generated.bundle, owned.widgetId, credentialId),
      caFingerprintSha256: generated.caFingerprintSha256,
      clientFingerprintSha256: generated.clientFingerprintSha256,
      notBefore: generated.notBefore,
      notAfter: generated.notAfter,
      expectedConnectionRevision: connection.revision,
    });
    if (result === 'pending_exists') return reply.status(409).send({ error: 'panda_mtls_pending_exists' });
    if (result === 'connection_missing') return reply.status(409).send({ error: 'panda_connection_not_configured' });
    if (result === 'connection_changed') return reply.status(409).send({ error: 'panda_connection_changed' });
    return reply.status(201).send(await connectionResponse(connection, options));
  });

  app.get<ConnectionRoute>(`${path}/mtls/pending/ca.pem`, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply);
    if (!owned) return;
    if (!options.crypto) return reply.status(503).send({ error: 'panda_gateway_platform_unavailable' });
    const pending = await readPandaGatewayMtlsCredential(options.database, owned.widgetId, 'pending');
    if (!pending) return reply.status(404).send({ error: 'panda_mtls_pending_not_found' });
    try {
      const bundle = options.crypto.decryptMtlsCredential(pending.encryptedBundle, pending.widgetId, pending.id);
      return reply
        .type('application/x-pem-file')
        .header('content-disposition', `attachment; filename="panda-widget-${owned.widgetId}-client-ca.pem"`)
        .send(bundle.caCertificatePem);
    } catch {
      return reply.status(500).send({ error: 'panda_mtls_credentials_unavailable' });
    }
  });

  app.post<ConnectionRoute>(`${path}/mtls/pending/test`, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply, true);
    if (!owned) return;
    if (!options.crypto) return reply.status(503).send({ error: 'panda_gateway_platform_unavailable' });
    const [connection, pending] = await Promise.all([
      readPandaWidgetConnection(options.database, owned.widgetId),
      readPandaGatewayMtlsCredential(options.database, owned.widgetId, 'pending'),
    ]);
    if (!connection) return reply.status(409).send({ error: 'panda_connection_not_configured' });
    if (!pending) return reply.status(409).send({ error: 'panda_mtls_pending_not_found' });

    try {
      const clientSecret = options.crypto.decryptClientSecret(
        connection.encryptedClientSecret,
        connection.widgetId,
        connection.clientId,
      );
      const clientTls = pandaGatewayClientTlsIdentity(options.crypto, pending, connection.gatewayBaseUrl);
      const credentials = {
        gatewayBaseUrl: connection.gatewayBaseUrl,
        clientId: connection.clientId,
        clientSecret,
      };
      await options.gatewayClient.acquireAccessToken({ ...credentials, clientTls });
      if (await gatewayAcceptsCredentialsWithoutMtls(options.gatewayClient, credentials)) {
        throw new PandaGatewayRequestError('gateway_mtls_not_enforced');
      }
      const recorded = await recordPandaGatewayMtlsCredentialTest(options.database, {
        widgetId: owned.widgetId,
        credentialId: pending.id,
        state: 'pending',
        status: 'success',
        errorCode: null,
        connectionRevision: connection.revision,
      });
      if (!recorded) return reply.status(409).send({ error: 'panda_mtls_pending_changed' });
      return reply.send({ ok: true });
    } catch (error) {
      const code = safeConnectionErrorCode(error);
      const recorded = await recordPandaGatewayMtlsCredentialTest(options.database, {
        widgetId: owned.widgetId,
        credentialId: pending.id,
        state: 'pending',
        status: 'failed',
        errorCode: code,
        connectionRevision: connection.revision,
      });
      if (!recorded) return reply.status(409).send({ error: 'panda_mtls_pending_changed' });
      return reply.status(502).send({ error: 'panda_mtls_test_failed', reason: code });
    }
  });

  app.post<ConnectionRoute>(`${path}/mtls/pending/activate`, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply, true);
    if (!owned) return;
    const result = await activatePendingPandaGatewayMtlsCredential(options.database, owned.widgetId);
    if (result === 'connection_missing') return reply.status(409).send({ error: 'panda_connection_not_configured' });
    if (result === 'pending_missing') return reply.status(409).send({ error: 'panda_mtls_pending_not_found' });
    if (result === 'pending_expired') return reply.status(409).send({ error: 'panda_mtls_pending_expired' });
    if (result === 'pending_not_tested') return reply.status(409).send({ error: 'panda_mtls_pending_not_tested' });
    const connection = await readPandaWidgetConnection(options.database, owned.widgetId);
    return reply.send(await connectionResponse(connection, options));
  });

  app.delete<ConnectionRoute>(`${path}/mtls/pending`, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply, true);
    if (!owned) return;
    await deletePendingPandaGatewayMtlsCredential(options.database, owned.widgetId);
    return reply.status(204).send(null);
  });

  app.delete<ConnectionRoute>(`${path}/mtls`, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply, true);
    if (!owned) return;
    const result = await disablePandaGatewayMtls(options.database, owned.widgetId);
    return result === 'connection_missing'
      ? reply.status(409).send({ error: 'panda_connection_not_configured' })
      : reply.status(204).send(null);
  });
}

async function authorizeOwnedWidget(
  database: DatabaseClient,
  request: { params: unknown },
  reply: Parameters<typeof requireAuthenticatedApi>[2],
  unsafe = false,
): Promise<{ widgetId: string } | null> {
  const auth = await requireAuthenticatedApi(database, request as never, reply);
  if (!auth) return null;
  if (unsafe && !(await requireUnsafeRequestCsrf(request as never, reply))) return null;
  const ids = parseIds(request.params);
  if (!ids) {
    reply.status(400).send({ error: 'invalid_panda_connection', reason: 'invalid_widget_id' });
    return null;
  }
  const row = await database
    .selectFrom('widgets')
    .innerJoin('sites', 'sites.id', 'widgets.site_id')
    .select('widgets.id as widget_id')
    .where('widgets.id', '=', ids.widgetId)
    .where('widgets.site_id', '=', ids.siteId)
    .where('sites.id', '=', ids.siteId)
    .where('sites.workspace_id', '=', auth.workspace.id)
    .executeTakeFirst();
  if (!row) {
    reply.status(404).send({ error: 'widget_not_found' });
    return null;
  }
  return { widgetId: row.widget_id };
}

async function connectionResponse(connection: PandaWidgetConnection | null, options: PandaConnectionRouteOptions) {
  const [delivery, mtlsCredentials] = connection
    ? await Promise.all([
        readDeliveryDiagnostics(options.database, connection.widgetId),
        readPandaGatewayMtlsCredentials(options.database, connection.widgetId),
      ])
    : [emptyDeliveryDiagnostics(), { active: null, pending: null }];
  return {
    status: connection ? 'configured' as const : 'not_configured' as const,
    platformConfigured: Boolean(options.crypto && options.publicAppOrigin),
    gatewayBaseUrl: connection?.gatewayBaseUrl ?? null,
    eventType: connection?.eventType ?? null,
    clientId: connection?.clientId ?? null,
    secretConfigured: Boolean(connection),
    replyTokenConfigured: Boolean(connection),
    replyApiUrl: options.publicAppOrigin
      ? `${options.publicAppOrigin}/api/integrations/panda/v1/replies`
      : null,
    revision: connection?.revision ?? null,
    lastTestStatus: connection?.lastTestStatus ?? null,
    lastTestedAt: connection?.lastTestedAt?.toISOString() ?? null,
    lastTestErrorCode: connection?.lastTestErrorCode ?? null,
    mtls: mtlsResponse(mtlsCredentials.active, mtlsCredentials.pending),
    delivery,
  };
}

function mtlsResponse(active: PandaGatewayMtlsCredential | null, pending: PandaGatewayMtlsCredential | null) {
  return {
    status: active && pending
      ? 'rotation_pending' as const
      : active
        ? 'active' as const
        : pending
          ? 'pending' as const
          : 'disabled' as const,
    active: credentialMetadata(active),
    pending: credentialMetadata(pending),
  };
}

function credentialMetadata(credential: PandaGatewayMtlsCredential | null) {
  return credential ? {
    id: credential.id,
    caFingerprintSha256: credential.caFingerprintSha256,
    clientFingerprintSha256: credential.clientFingerprintSha256,
    notBefore: credential.notBefore.toISOString(),
    notAfter: credential.notAfter.toISOString(),
    lastTestStatus: credential.lastTestStatus,
    lastTestedAt: credential.lastTestedAt?.toISOString() ?? null,
    lastTestErrorCode: credential.lastTestErrorCode,
  } : null;
}

async function gatewayAcceptsCredentialsWithoutMtls(
  gatewayClient: PandaGatewayClient,
  credentials: PandaGatewayConnectionCredentials,
): Promise<boolean> {
  try {
    await gatewayClient.acquireAccessToken(credentials);
    return true;
  } catch {
    return false;
  }
}

async function readDeliveryDiagnostics(database: DatabaseClient, widgetId: string) {
  const aggregate = await database
    .selectFrom('panda_delivery_intents')
    .select((eb) => [
      eb.fn.count('id').filterWhere('status', '=', 'queued').as('queued'),
      eb.fn.count('id').filterWhere('status', '=', 'claimed').as('claimed'),
      eb.fn.count('id').filterWhere('status', '=', 'sent').as('sent'),
      eb.fn.count('id').filterWhere('status', '=', 'replied').as('replied'),
      eb.fn.count('id').filterWhere('status', '=', 'failed').as('failed'),
    ])
    .where('widget_id', '=', widgetId)
    .executeTakeFirst();
  const latestFailure = await database
    .selectFrom('panda_delivery_intents')
    .select(['last_error_code', 'last_http_status', 'failed_at'])
    .where('widget_id', '=', widgetId)
    .where('status', '=', 'failed')
    .orderBy('failed_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  return {
    queued: toCount(aggregate?.queued),
    claimed: toCount(aggregate?.claimed),
    sent: toCount(aggregate?.sent),
    replied: toCount(aggregate?.replied),
    failed: toCount(aggregate?.failed),
    latestFailure: latestFailure ? {
      errorCode: latestFailure.last_error_code,
      httpStatus: latestFailure.last_http_status,
      failedAt: latestFailure.failed_at?.toISOString() ?? null,
    } : null,
  };
}

function emptyDeliveryDiagnostics() {
  return { queued: 0, claimed: 0, sent: 0, replied: 0, failed: 0, latestFailure: null };
}

function toCount(value: string | number | bigint | undefined): number {
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string') return Number.parseInt(value, 10) || 0;
  return value ?? 0;
}

function parseConnectionBody(body: unknown):
  | { valid: true; value: { gatewayBaseUrl: string; eventType: string; clientId: string; clientSecret?: string } }
  | { valid: false; reason: string } {
  if (!isRecord(body)) return { valid: false, reason: 'invalid_body' };
  if (Object.keys(body).some((key) => !['gatewayBaseUrl', 'eventType', 'clientId', 'clientSecret'].includes(key))) {
    return { valid: false, reason: 'unknown_field' };
  }
  const gateway = normalizePandaGatewayBaseUrl(body.gatewayBaseUrl);
  if (!gateway.valid) return gateway;
  const eventType = readText(body.eventType, 255);
  if (!eventType) return { valid: false, reason: 'invalid_event_type' };
  const clientId = readText(body.clientId, 255);
  if (!clientId) return { valid: false, reason: 'invalid_client_id' };
  const clientSecret = body.clientSecret === undefined ? undefined : readText(body.clientSecret, 4096);
  if (body.clientSecret !== undefined && !clientSecret) return { valid: false, reason: 'invalid_client_secret' };
  return { valid: true, value: { gatewayBaseUrl: gateway.baseUrl, eventType, clientId, ...(clientSecret ? { clientSecret } : {}) } };
}

function parseIds(value: unknown): WidgetParams | null {
  if (!isRecord(value) || typeof value.siteId !== 'string' || typeof value.widgetId !== 'string') return null;
  if (!UUID.test(value.siteId) || !UUID.test(value.widgetId)) return null;
  return { siteId: value.siteId, widgetId: value.widgetId };
}

function readText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text && text.length <= maxLength && !/[\u0000-\u001f]/.test(text) ? text : null;
}

function safeConnectionErrorCode(error: unknown): string {
  if (error instanceof PandaGatewayRequestError) return error.code;
  if (error instanceof Error && error.message === 'Unable to decrypt Panda Gateway client secret') return 'credentials_decrypt_failed';
  return 'connection_test_failed';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
