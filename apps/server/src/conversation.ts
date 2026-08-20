import type { FastifyInstance } from 'fastify';
import type { Insertable } from 'kysely';

import type { VisitorSessionReference } from '@panda-chat-widget/shared';
import type { ConversationStatus, DatabaseClient, DatabaseSchema } from './db.ts';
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
import { authenticateWidgetRequest, type WidgetRequestIdentity } from './widget-identity.ts';
import { sendWidgetIdentityError } from './widget-identity-routes.ts';
import { readWidgetEmbedOrigin } from './widget-request-origin.ts';

export type ConversationRouteOptions = {
  database: DatabaseClient;
  publicWriteRateLimit: PublicWriteRateLimitHook;
  identityCrypto: PandaConnectionCrypto | null;
};

export type ActiveConversation = {
  id: string;
  visitorSessionId: string;
  status: 'open';
};

export type ConversationCreateResponse = {
  conversation: ActiveConversation;
};

export type ConversationErrorResponse =
  | InvalidWidgetRequestErrorResponse
  | RateLimitErrorResponse
  | {
      error: 'invalid_visitor_session';
      reason: 'missing_visitor_session_id' | 'invalid_visitor_session_id';
    }
  | {
      error: 'visitor_session_not_found';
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

type ConversationRoute = {
  Params: {
    publicKey: string;
  };
  Body: unknown;
  Reply: ConversationCreateResponse | ConversationErrorResponse;
};

type ConversationRequestBody = Partial<Record<keyof VisitorSessionReference, unknown>>;

type ConversationRow = {
  id: string;
  visitor_session_id: string | null;
  status: ConversationStatus;
};

type VisitorSessionRow = {
  id: string;
};

export function registerConversationRoutes(app: FastifyInstance, options: ConversationRouteOptions): void {
  app.post<ConversationRoute>('/api/widgets/:publicKey/conversations', async (request, reply) => {
    const publicKey = readPublicWidgetKey(request.params);

    if (publicKey.status === 'invalid') {
      return reply.status(400).send({ error: 'invalid_widget_request', reason: publicKey.reason });
    }

    const visitorSessionId = readVisitorSessionId(request.body);

    if (visitorSessionId.status === 'invalid') {
      return reply.status(400).send({ error: 'invalid_visitor_session', reason: visitorSessionId.reason });
    }

    const widgetLookup = await findWidgetByPublicKey(options.database, publicKey.publicKey);

    if (widgetLookup.status === 'not_found') {
      return reply.status(404).send({ error: 'widget_not_found' });
    }

    if (widgetLookup.status === 'disabled') {
      return reply.status(403).send({ error: 'widget_disabled', reason: widgetLookup.reason });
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

    const visitorSession = await findVisitorSessionForWidget(options.database, {
      widgetId: widgetLookup.widget.id,
      visitorSessionId: visitorSessionId.visitorSessionId,
      identity,
    });

    if (!visitorSession) {
      return reply.status(404).send({ error: 'visitor_session_not_found' });
    }

    const rateLimit = await options.publicWriteRateLimit({
      route: 'conversation_create',
      publicKey: widgetLookup.widget.publicKey,
      clientAddress: request.ip,
      visitorSessionId: visitorSession.visitorSessionId,
    });

    if (!rateLimit.allowed) {
      return reply.header('retry-after', String(rateLimit.retryAfterSeconds)).status(429).send(toRateLimitErrorResponse(rateLimit));
    }

    const conversation = await getOrCreateDefaultConversation(options.database, {
      widgetId: widgetLookup.widget.id,
      visitorSessionId: visitorSession.visitorSessionId,
    });

    return reply.send({ conversation });
  });
}

export type FindVisitorSessionForWidgetInput = {
  widgetId: string;
  visitorSessionId: string;
  identity?: WidgetRequestIdentity;
};

export async function findVisitorSessionForWidget(
  database: DatabaseClient,
  input: FindVisitorSessionForWidgetInput,
): Promise<VisitorSessionReference | null> {
  if (input.identity?.status === 'authenticated') {
    const row = await database
      .selectFrom('visitor_sessions')
      .innerJoin('authenticated_visitors', 'authenticated_visitors.id', 'visitor_sessions.authenticated_visitor_id')
      .select('visitor_sessions.id as id')
      .where('visitor_sessions.id', '=', input.visitorSessionId)
      .where('visitor_sessions.widget_id', '=', input.widgetId)
      .where('authenticated_visitors.issuer', '=', input.identity.actor.issuer)
      .where('authenticated_visitors.subject', '=', input.identity.actor.subject)
      .executeTakeFirst();
    return row ? { visitorSessionId: row.id } : null;
  }

  let query = database
    .selectFrom('visitor_sessions')
    .select('id')
    .where('id', '=', input.visitorSessionId)
    .where('widget_id', '=', input.widgetId);
  if (input.identity?.status === 'anonymous') {
    query = query.where('authenticated_visitor_id', 'is', null);
  }
  const row = (await query.executeTakeFirst()) as VisitorSessionRow | undefined;

  if (!row) {
    return null;
  }

  return { visitorSessionId: row.id };
}

export type GetOrCreateDefaultConversationInput = {
  widgetId: string;
  visitorSessionId: string;
  now?: Date;
};

export async function getOrCreateDefaultConversation(
  database: DatabaseClient,
  input: GetOrCreateDefaultConversationInput,
): Promise<ActiveConversation> {
  const existingConversation = (await database
    .selectFrom('conversations')
    .select(['id', 'visitor_session_id', 'status'])
    .where('widget_id', '=', input.widgetId)
    .where('visitor_session_id', '=', input.visitorSessionId)
    .where('status', '=', 'open')
    .orderBy('created_at', 'asc')
    .executeTakeFirst()) as ConversationRow | undefined;

  if (existingConversation) {
    return toActiveConversation(existingConversation, input.visitorSessionId);
  }

  const now = input.now ?? new Date();
  const values = {
    widget_id: input.widgetId,
    visitor_session_id: input.visitorSessionId,
    status: 'open',
    created_at: now,
    updated_at: now,
  } satisfies Insertable<DatabaseSchema['conversations']>;

  const newConversation = (await database
    .insertInto('conversations')
    .values(values)
    .returning(['id', 'visitor_session_id', 'status'])
    .executeTakeFirstOrThrow()) as ConversationRow;

  return toActiveConversation(newConversation, input.visitorSessionId);
}

type VisitorSessionIdReadResult =
  | {
      status: 'valid';
      visitorSessionId: string;
    }
  | {
      status: 'invalid';
      reason: 'missing_visitor_session_id' | 'invalid_visitor_session_id';
    };

function readVisitorSessionId(body: unknown): VisitorSessionIdReadResult {
  if (typeof body !== 'object' || body === null || !('visitorSessionId' in body)) {
    return { status: 'invalid', reason: 'missing_visitor_session_id' };
  }

  const value = (body as ConversationRequestBody).visitorSessionId;

  if (typeof value !== 'string') {
    return { status: 'invalid', reason: 'invalid_visitor_session_id' };
  }

  const visitorSessionId = value.trim();

  if (!visitorSessionId) {
    return { status: 'invalid', reason: 'missing_visitor_session_id' };
  }

  return { status: 'valid', visitorSessionId };
}

function toActiveConversation(row: ConversationRow, visitorSessionId: string): ActiveConversation {
  return {
    id: row.id,
    visitorSessionId,
    status: 'open',
  };
}
