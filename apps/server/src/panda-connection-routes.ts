import type { FastifyInstance } from 'fastify';

import { requireAuthenticatedApi, requireUnsafeRequestCsrf, setNoStore } from './auth-guard.ts';
import type { DatabaseClient } from './db.ts';
import type { PandaConnectionCrypto } from './panda-connection-crypto.ts';
import type { PandaGatewayClient } from './panda-gateway-client.ts';
import { PandaGatewayRequestError } from './panda-gateway-client.ts';
import { normalizePandaGatewayBaseUrl } from './panda-gateway-url.ts';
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

    try {
      const clientSecret = options.crypto.decryptClientSecret(
        connection.encryptedClientSecret,
        connection.widgetId,
        connection.clientId,
      );
      await options.gatewayClient.acquireAccessToken({
        gatewayBaseUrl: connection.gatewayBaseUrl,
        clientId: connection.clientId,
        clientSecret,
      });
      await recordPandaConnectionTest(options.database, {
        widgetId: connection.widgetId,
        revision: connection.revision,
        status: 'success',
        errorCode: null,
      });
      return reply.send({ ok: true });
    } catch (error) {
      const code = safeConnectionErrorCode(error);
      await recordPandaConnectionTest(options.database, {
        widgetId: connection.widgetId,
        revision: connection.revision,
        status: 'failed',
        errorCode: code,
      });
      return reply.status(502).send({ error: 'panda_connection_test_failed', reason: code });
    }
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
  const delivery = connection
    ? await readDeliveryDiagnostics(options.database, connection.widgetId)
    : emptyDeliveryDiagnostics();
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
    delivery,
  };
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
