import type { FastifyInstance } from 'fastify';
import type { Insertable } from 'kysely';

import {
  parseVisitorKey,
  type VisitorSessionCreateRequest,
  type VisitorSessionCreateResponse,
} from '@panda-chat-widget/shared';
import type { DatabaseClient, DatabaseSchema } from './db.ts';
import { matchOriginToAllowedDomains } from './origin-domain.ts';
import {
  toRateLimitErrorResponse,
  type PublicWriteRateLimitHook,
  type RateLimitErrorResponse,
} from './rate-limit.ts';
import { readPublicWidgetKey, type InvalidWidgetRequestErrorResponse } from './request-validation.ts';
import { loadEnabledAllowedDomains } from './widget-bootstrap.ts';
import { findWidgetByPublicKey } from './widget-lookup.ts';
import type { PandaConnectionCrypto } from './panda-connection-crypto.ts';
import { authenticateWidgetRequest, getOrCreateAuthenticatedVisitorSession } from './widget-identity.ts';
import { readWidgetEmbedOrigin } from './widget-request-origin.ts';
import { sendWidgetIdentityError } from './widget-identity-routes.ts';

export type VisitorSessionRouteOptions = {
  database: DatabaseClient;
  publicWriteRateLimit: PublicWriteRateLimitHook;
  identityCrypto: PandaConnectionCrypto | null;
};

export type VisitorSession = VisitorSessionCreateResponse['visitorSession'];

export type VisitorSessionErrorResponse =
  | InvalidWidgetRequestErrorResponse
  | RateLimitErrorResponse
  | {
      error: 'invalid_visitor_key';
      reason: 'not_string' | 'empty' | 'invalid_format';
    }
  | {
      error: 'widget_not_found';
    }
  | {
      error: 'widget_disabled';
      reason: 'widget_disabled' | 'site_disabled';
    }
  | {
      error: 'origin_not_allowed';
      reason: 'missing_origin' | 'invalid_origin' | 'domain_not_allowed';
    };

type VisitorSessionRoute = {
  Params: {
    publicKey: string;
  };
  Body: unknown;
  Reply: VisitorSessionCreateResponse | VisitorSessionErrorResponse;
};

type VisitorSessionRequestBody = Partial<Record<keyof VisitorSessionCreateRequest, unknown>>;

type VisitorSessionRow = {
  id: string;
  visitor_key: string;
};

export function registerVisitorSessionRoutes(app: FastifyInstance, options: VisitorSessionRouteOptions): void {
  app.post<VisitorSessionRoute>('/api/widgets/:publicKey/visitor-session', async (request, reply) => {
    const publicKey = readPublicWidgetKey(request.params);

    if (publicKey.status === 'invalid') {
      return reply.status(400).send({ error: 'invalid_widget_request', reason: publicKey.reason });
    }

    const widgetLookup = await findWidgetByPublicKey(options.database, publicKey.publicKey);

    if (widgetLookup.status === 'not_found') {
      return reply.status(404).send({ error: 'widget_not_found' });
    }

    if (widgetLookup.status === 'disabled') {
      return reply.status(403).send({ error: 'widget_disabled', reason: widgetLookup.reason });
    }

    if (widgetLookup.widget.authPolicy === 'require-authenticated' && !request.headers.authorization) {
      return sendWidgetIdentityError(reply, 'auth_required');
    }

    const prevalidatedVisitorKey = request.headers.authorization
      ? null
      : parseVisitorKey(readVisitorKey(request.body));
    if (prevalidatedVisitorKey?.status === 'invalid') {
      return reply.status(400).send({ error: 'invalid_visitor_key', reason: prevalidatedVisitorKey.reason });
    }

    const allowedDomains = await loadEnabledAllowedDomains(options.database, widgetLookup.widget.id);
    const originMatch = matchOriginToAllowedDomains(readWidgetEmbedOrigin(request.headers), allowedDomains);

    if (!originMatch.allowed) {
      return reply.status(403).send({ error: 'origin_not_allowed', reason: originMatch.reason });
    }

    const identity = await authenticateWidgetRequest(options.database, options.identityCrypto, {
      widgetId: widgetLookup.widget.id,
      publicKey: widgetLookup.widget.publicKey,
      authPolicy: widgetLookup.widget.authPolicy,
      authorization: request.headers.authorization,
    });
    if (identity.status === 'error') return sendWidgetIdentityError(reply, identity.error);

    const visitorKey = identity.status === 'anonymous'
      ? (prevalidatedVisitorKey ?? parseVisitorKey(readVisitorKey(request.body)))
      : null;
    if (visitorKey?.status === 'invalid') {
      return reply.status(400).send({ error: 'invalid_visitor_key', reason: visitorKey.reason });
    }

    const rateLimit = await options.publicWriteRateLimit({
      route: 'visitor_session_create',
      publicKey: widgetLookup.widget.publicKey,
      clientAddress: request.ip,
      visitorKey: identity.status === 'authenticated'
        ? `authenticated:${identity.actor.issuer}:${identity.actor.subject}`
        : visitorKey!.visitorKey,
    });

    if (!rateLimit.allowed) {
      return reply.header('retry-after', String(rateLimit.retryAfterSeconds)).status(429).send(toRateLimitErrorResponse(rateLimit));
    }

    const visitorSession = identity.status === 'authenticated'
      ? await getOrCreateAuthenticatedVisitorSession(options.database, {
          widgetId: widgetLookup.widget.id,
          actor: identity.actor,
        })
      : await getOrCreateVisitorSession(options.database, {
          widgetId: widgetLookup.widget.id,
          visitorKey: visitorKey!.visitorKey,
        });

    return reply.send({ visitorSession });
  });
}

export type GetOrCreateVisitorSessionInput = {
  widgetId: string;
  visitorKey: string;
  now?: Date;
};

export async function getOrCreateVisitorSession(
  database: DatabaseClient,
  input: GetOrCreateVisitorSessionInput,
): Promise<VisitorSession> {
  const now = input.now ?? new Date();
  const values = {
    widget_id: input.widgetId,
    visitor_key: input.visitorKey,
    created_at: now,
    last_seen_at: now,
  } satisfies Insertable<DatabaseSchema['visitor_sessions']>;

  const row = (await database
    .insertInto('visitor_sessions')
    .values(values)
    .onConflict((oc) => oc.columns(['widget_id', 'visitor_key']).doUpdateSet({ last_seen_at: now }))
    .returning(['id', 'visitor_key'])
    .executeTakeFirstOrThrow()) as VisitorSessionRow;

  return {
    id: row.id,
    visitorKey: row.visitor_key,
  };
}

function readVisitorKey(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || !('visitorKey' in body)) {
    return undefined;
  }

  return (body as VisitorSessionRequestBody).visitorKey;
}
