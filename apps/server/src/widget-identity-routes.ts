import type { FastifyInstance, FastifyReply } from 'fastify';

import { requireAuthenticatedApi, requireUnsafeRequestCsrf, setNoStore } from './auth-guard.ts';
import type { DatabaseClient, WidgetAuthPolicy } from './db.ts';
import { matchOriginToAllowedDomains } from './origin-domain.ts';
import type { PandaConnectionCrypto } from './panda-connection-crypto.ts';
import { readPublicWidgetKey } from './request-validation.ts';
import { loadEnabledAllowedDomains } from './widget-bootstrap.ts';
import {
  authenticateWidgetRequest,
  parseWidgetIdentityIssuer,
  readWidgetIdentityConfiguration,
  rotateWidgetIdentitySecret,
  saveWidgetIdentityConfiguration,
  type WidgetIdentityError,
} from './widget-identity.ts';
import { findWidgetByPublicKey } from './widget-lookup.ts';
import { readWidgetEmbedOrigin } from './widget-request-origin.ts';

export type WidgetIdentityRouteOptions = {
  database: DatabaseClient;
  crypto: PandaConnectionCrypto | null;
};

type WidgetParams = { siteId: string; widgetId: string };
type ConsoleIdentityRoute = { Params: WidgetParams; Body: unknown };
type VerifyIdentityRoute = { Params: { publicKey: string } };

export function registerWidgetIdentityRoutes(app: FastifyInstance, options: WidgetIdentityRouteOptions): void {
  const consolePath = '/api/console/sites/:siteId/widgets/:widgetId/identity-provider';

  app.get<ConsoleIdentityRoute>(consolePath, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply);
    if (!owned) return;
    return reply.send(identityConfigurationResponse(
      await readWidgetIdentityConfiguration(options.database, owned.widgetId),
      Boolean(options.crypto),
    ));
  });

  app.put<ConsoleIdentityRoute>(consolePath, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply, true);
    if (!owned) return;
    if (!options.crypto) return reply.status(503).send({ error: 'identity_platform_unavailable' });
    const parsed = parseIdentityConfigurationBody(request.body);
    if (!parsed.valid) return reply.status(400).send({ error: 'invalid_identity_configuration', reason: parsed.reason });

    const saved = await saveWidgetIdentityConfiguration(options.database, options.crypto, {
      widgetId: owned.widgetId,
      ...parsed.value,
    });
    return reply.send({
      ...identityConfigurationResponse(saved.configuration, true),
      identitySecret: saved.identitySecret,
    });
  });

  app.post<ConsoleIdentityRoute>(`${consolePath}/rotate`, async (request, reply) => {
    setNoStore(reply);
    const owned = await authorizeOwnedWidget(options.database, request, reply, true);
    if (!owned) return;
    if (!options.crypto) return reply.status(503).send({ error: 'identity_platform_unavailable' });
    const rotated = await rotateWidgetIdentitySecret(options.database, options.crypto, owned.widgetId);
    if (!rotated) return reply.status(409).send({ error: 'identity_provider_not_configured' });
    return reply.send({
      ...identityConfigurationResponse(rotated.configuration, true),
      identitySecret: rotated.identitySecret,
    });
  });

  app.post<VerifyIdentityRoute>('/api/widgets/:publicKey/auth/verify', async (request, reply) => {
    setNoStore(reply);
    const publicKey = readPublicWidgetKey(request.params);
    if (publicKey.status === 'invalid') {
      return reply.status(400).send({ error: 'invalid_widget_request', reason: publicKey.reason });
    }
    const widgetLookup = await findWidgetByPublicKey(options.database, publicKey.publicKey);
    if (widgetLookup.status === 'not_found') return reply.status(404).send({ error: 'widget_not_found' });
    if (widgetLookup.status === 'disabled') {
      return reply.status(403).send({ error: 'widget_disabled', reason: widgetLookup.reason });
    }

    const allowedDomains = await loadEnabledAllowedDomains(options.database, widgetLookup.widget.id);
    const originMatch = matchOriginToAllowedDomains(readWidgetEmbedOrigin(request.headers), allowedDomains);
    if (!originMatch.allowed) {
      return reply.status(403).send({ error: 'origin_not_allowed', reason: originMatch.reason });
    }

    const identity = await authenticateWidgetRequest(options.database, options.crypto, {
      widgetId: widgetLookup.widget.id,
      publicKey: widgetLookup.widget.publicKey,
      authPolicy: widgetLookup.widget.authPolicy,
      authorization: request.headers.authorization,
    });
    if (identity.status === 'error') return sendWidgetIdentityError(reply, identity.error);
    if (identity.status !== 'authenticated') return reply.status(401).send({ error: 'auth_required' });
    return reply.send({ actor: identity.actor });
  });
}

export function sendWidgetIdentityError(reply: FastifyReply, error: WidgetIdentityError) {
  if (error === 'identity_unavailable') return reply.status(503).send({ error });
  return reply.status(401).send({ error });
}

function identityConfigurationResponse(
  configuration: Awaited<ReturnType<typeof readWidgetIdentityConfiguration>>,
  platformConfigured: boolean,
) {
  return {
    authPolicy: configuration.authPolicy,
    platformConfigured,
    issuer: configuration.issuer,
    secretConfigured: configuration.secretConfigured,
    previousSecretValidUntil: configuration.previousSecretValidUntil?.toISOString() ?? null,
    createdAt: configuration.createdAt?.toISOString() ?? null,
    updatedAt: configuration.updatedAt?.toISOString() ?? null,
  };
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
    reply.status(400).send({ error: 'invalid_identity_configuration', reason: 'invalid_widget_id' });
    return null;
  }
  const row = await database
    .selectFrom('widgets')
    .innerJoin('sites', 'sites.id', 'widgets.site_id')
    .select('widgets.id as widget_id')
    .where('widgets.id', '=', ids.widgetId)
    .where('widgets.site_id', '=', ids.siteId)
    .where('sites.workspace_id', '=', auth.workspace.id)
    .executeTakeFirst();
  if (!row) {
    reply.status(404).send({ error: 'widget_not_found' });
    return null;
  }
  return { widgetId: row.widget_id };
}

function parseIdentityConfigurationBody(body: unknown):
  | { valid: true; value: { authPolicy: WidgetAuthPolicy; issuer: string } }
  | { valid: false; reason: string } {
  if (!isRecord(body)) return { valid: false, reason: 'invalid_body' };
  if (Object.keys(body).some((key) => !['authPolicy', 'issuer'].includes(key))) {
    return { valid: false, reason: 'unknown_field' };
  }
  if (body.authPolicy !== 'allow-anonymous' && body.authPolicy !== 'require-authenticated') {
    return { valid: false, reason: 'invalid_auth_policy' };
  }
  if (typeof body.issuer !== 'string') return { valid: false, reason: 'invalid_issuer' };
  try {
    return { valid: true, value: { authPolicy: body.authPolicy, issuer: parseWidgetIdentityIssuer(body.issuer) } };
  } catch {
    return { valid: false, reason: 'invalid_issuer' };
  }
}

function parseIds(value: unknown): WidgetParams | null {
  if (!isRecord(value) || typeof value.siteId !== 'string' || typeof value.widgetId !== 'string') return null;
  if (!UUID.test(value.siteId) || !UUID.test(value.widgetId)) return null;
  return { siteId: value.siteId, widgetId: value.widgetId };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
