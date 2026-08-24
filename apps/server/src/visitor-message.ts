import type { FastifyInstance } from 'fastify';

import {
  findVisitorSessionForWidget,
  type ConversationErrorResponse,
} from './conversation.ts';
import type { ConversationStatus, DatabaseClient, DatabaseExecutor } from './db.ts';
import type { PandaConnectionCrypto } from './panda-connection-crypto.ts';
import type { ConversationMessageEventEmitter } from './message-events.ts';
import {
  insertVisitorConversationMessage,
  readMessagesForConversation,
  type ConversationMessage,
} from './message.ts';
import { matchOriginToAllowedDomains } from './origin-domain.ts';
import { recordPandaDeliveryIntent } from './panda-delivery-intents.ts';
import { readPandaWidgetConnection } from './panda-widget-connections.ts';
import {
  toRateLimitErrorResponse,
  type PublicWriteRateLimitHook,
  type RateLimitErrorResponse,
} from './rate-limit.ts';
import { readPublicWidgetKey, type InvalidWidgetRequestErrorResponse } from './request-validation.ts';
import {
  serializeVisitorMessageEvents,
  shouldOpenLiveVisitorMessageEventStream,
  streamVisitorMessageEvents,
  VISITOR_MESSAGE_EVENT_STREAM_HEADERS,
} from './visitor-message-events.ts';
import { loadEnabledAllowedDomains } from './widget-bootstrap.ts';
import { findWidgetByPublicKey } from './widget-lookup.ts';
import { authenticateWidgetRequest } from './widget-identity.ts';
import { sendWidgetIdentityError } from './widget-identity-routes.ts';
import { readWidgetEmbedOrigin } from './widget-request-origin.ts';

export type VisitorMessageRouteOptions = {
  database: DatabaseClient;
  messageEvents: ConversationMessageEventEmitter;
  publicWriteRateLimit: PublicWriteRateLimitHook;
  pandaConnectionCrypto?: PandaConnectionCrypto | null;
  pandaGatewayAvailable?: boolean;
  pandaDeliveryPoke?: () => void;
};

export type VisitorMessageCreateRequest = {
  visitorSessionId: string;
  conversationId: string;
  clientMessageId: string;
  body: string;
};

export type VisitorMessageCreateResponse = {
  message: ConversationMessage;
};

export type VisitorMessageListRequest = {
  visitorSessionId: string;
  conversationId: string;
  afterSeq?: number;
};

export type VisitorMessageListResponse = {
  messages: ConversationMessage[];
};

type InvalidVisitorMessageReason =
  | 'missing_visitor_session_id'
  | 'invalid_visitor_session_id'
  | 'missing_conversation_id'
  | 'invalid_conversation_id'
  | 'missing_client_message_id'
  | 'invalid_client_message_id'
  | 'missing_body'
  | 'invalid_body'
  | 'invalid_after_seq';

export type VisitorMessageErrorResponse =
  | InvalidWidgetRequestErrorResponse
  | RateLimitErrorResponse
  | {
      error: 'invalid_message_request';
      reason: InvalidVisitorMessageReason;
    }
  | {
      error: 'visitor_session_not_found';
    }
  | {
      error: 'conversation_not_found';
    }
  | {
      error: 'conversation_closed';
    }
  | {
      error: 'panda_connection_unavailable';
      reason: 'PANDA_CONNECTION_UNAVAILABLE';
    }
  | ConversationErrorResponse;

type VisitorMessageCreateRoute = {
  Params: {
    publicKey: string;
  };
  Body: unknown;
  Reply: VisitorMessageCreateResponse | VisitorMessageErrorResponse;
};

type VisitorMessageListRoute = {
  Params: {
    publicKey: string;
  };
  Querystring: unknown;
  Reply: VisitorMessageListResponse | VisitorMessageErrorResponse;
};

type VisitorMessageEventsRoute = {
  Params: {
    publicKey: string;
  };
  Querystring: unknown;
  Reply: string | VisitorMessageErrorResponse;
};

type VisitorMessageRequestValues = Partial<Record<keyof VisitorMessageCreateRequest | 'afterSeq', unknown>>;

type ConversationOwnershipRow = {
  id: string;
  status: ConversationStatus;
};

type ConversationOwnershipResult =
  | {
      status: 'open';
      conversationId: string;
    }
  | {
      status: 'closed';
    }
  | {
      status: 'not_found';
    };

export function registerVisitorMessageRoutes(app: FastifyInstance, options: VisitorMessageRouteOptions): void {
  app.post<VisitorMessageCreateRoute>('/api/widgets/:publicKey/messages', async (request, reply) => {
    const publicKey = readPublicWidgetKey(request.params);

    if (publicKey.status === 'invalid') {
      return reply.status(400).send({ error: 'invalid_widget_request', reason: publicKey.reason });
    }

    const messageRequest = parseVisitorMessageRequest(request.body);

    if (messageRequest.status === 'invalid') {
      return reply.status(400).send({ error: 'invalid_message_request', reason: messageRequest.reason });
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

    const identity = await authenticateWidgetRequest(options.database, options.pandaConnectionCrypto ?? null, {
      widgetId: widgetLookup.widget.id,
      publicKey: widgetLookup.widget.publicKey,
      authPolicy: widgetLookup.widget.authPolicy,
      authorization: request.headers.authorization,
    });
    if (identity.status === 'error') return sendWidgetIdentityError(reply, identity.error);

    const visitorSession = await findVisitorSessionForWidget(options.database, {
      widgetId: widgetLookup.widget.id,
      visitorSessionId: messageRequest.request.visitorSessionId,
      identity,
    });

    if (!visitorSession) {
      return reply.status(404).send({ error: 'visitor_session_not_found' });
    }

    const conversation = await findConversationForVisitorMessage(options.database, {
      widgetId: widgetLookup.widget.id,
      visitorSessionId: visitorSession.visitorSessionId,
      conversationId: messageRequest.request.conversationId,
    });

    if (conversation.status === 'not_found') {
      return reply.status(404).send({ error: 'conversation_not_found' });
    }

    if (conversation.status === 'closed') {
      return reply.status(409).send({ error: 'conversation_closed' });
    }

    const rateLimit = await options.publicWriteRateLimit({
      route: 'message_create',
      publicKey: widgetLookup.widget.publicKey,
      clientAddress: request.ip,
      visitorSessionId: visitorSession.visitorSessionId,
      conversationId: conversation.conversationId,
      clientMessageId: messageRequest.request.clientMessageId,
    });

    if (!rateLimit.allowed) {
      return reply.header('retry-after', String(rateLimit.retryAfterSeconds)).status(429).send(toRateLimitErrorResponse(rateLimit));
    }

    let messageWrite;
    try {
      messageWrite = await options.database.transaction().execute(async (transaction) => {
        const lockedConversation = await findConversationForVisitorMessage(
          transaction,
          {
            widgetId: widgetLookup.widget.id,
            visitorSessionId: visitorSession.visitorSessionId,
            conversationId: conversation.conversationId,
          },
          { forUpdate: true },
        );

        if (lockedConversation.status !== 'open') {
          return lockedConversation;
        }

        const messageResult = await insertVisitorConversationMessage(transaction, {
          conversationId: lockedConversation.conversationId,
          sender: 'visitor',
          clientMessageId: messageRequest.request.clientMessageId,
          body: messageRequest.request.body,
        });

        if (messageResult.inserted) {
          const connection = await readPandaWidgetConnection(transaction, widgetLookup.widget.id);
          if (!connection || !options.pandaConnectionCrypto || options.pandaGatewayAvailable !== true) {
            throw new PandaConnectionUnavailableError();
          }
          try {
            options.pandaConnectionCrypto.decryptClientSecret(
              connection.encryptedClientSecret,
              connection.widgetId,
              connection.clientId,
            );
          } catch {
            throw new PandaConnectionUnavailableError();
          }
          const deliveryIntent = await recordPandaDeliveryIntent(transaction, {
            widgetId: widgetLookup.widget.id,
            conversationId: conversation.conversationId,
            visitorSessionId: visitorSession.visitorSessionId,
            visitorMessageId: messageResult.message.id,
            clientMessageId: messageRequest.request.clientMessageId,
          });
          if (!deliveryIntent.recorded) {
            throw new Error('Panda delivery intent was not recorded for a newly inserted visitor message');
          }
        }

        return {
          status: 'written' as const,
          messageResult,
          messagesToEmit: messageResult.inserted ? [messageResult.message] : [],
        };
      });
    } catch (error) {
      if (error instanceof PandaConnectionUnavailableError) {
        return reply.status(503).send({
          error: 'panda_connection_unavailable',
          reason: 'PANDA_CONNECTION_UNAVAILABLE',
        });
      }
      throw error;
    }

    if (messageWrite.status === 'not_found') {
      return reply.status(404).send({ error: 'conversation_not_found' });
    }

    if (messageWrite.status === 'closed') {
      return reply.status(409).send({ error: 'conversation_closed' });
    }

    for (const message of messageWrite.messagesToEmit) {
      options.messageEvents.emit(message);
    }
    if (messageWrite.messageResult.inserted) options.pandaDeliveryPoke?.();

    return reply.send({ message: messageWrite.messageResult.message });
  });

  app.get<VisitorMessageListRoute>('/api/widgets/:publicKey/messages', async (request, reply) => {
    const publicKey = readPublicWidgetKey(request.params);

    if (publicKey.status === 'invalid') {
      return reply.status(400).send({ error: 'invalid_widget_request', reason: publicKey.reason });
    }

    const messageRequest = parseVisitorMessageListQuery(request.query);

    if (messageRequest.status === 'invalid') {
      return reply.status(400).send({ error: 'invalid_message_request', reason: messageRequest.reason });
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

    const identity = await authenticateWidgetRequest(options.database, options.pandaConnectionCrypto ?? null, {
      widgetId: widgetLookup.widget.id,
      publicKey: widgetLookup.widget.publicKey,
      authPolicy: widgetLookup.widget.authPolicy,
      authorization: request.headers.authorization,
    });
    if (identity.status === 'error') return sendWidgetIdentityError(reply, identity.error);

    const visitorSession = await findVisitorSessionForWidget(options.database, {
      widgetId: widgetLookup.widget.id,
      visitorSessionId: messageRequest.request.visitorSessionId,
      identity,
    });

    if (!visitorSession) {
      return reply.status(404).send({ error: 'visitor_session_not_found' });
    }

    const conversation = await findConversationForVisitorMessage(options.database, {
      widgetId: widgetLookup.widget.id,
      visitorSessionId: visitorSession.visitorSessionId,
      conversationId: messageRequest.request.conversationId,
    });

    if (conversation.status === 'not_found') {
      return reply.status(404).send({ error: 'conversation_not_found' });
    }

    if (conversation.status === 'closed') {
      return reply.status(409).send({ error: 'conversation_closed' });
    }

    const readOptions =
      messageRequest.request.afterSeq === undefined ? {} : { afterSeq: messageRequest.request.afterSeq };
    const messages = await readMessagesForConversation(options.database, conversation.conversationId, readOptions);

    return reply.send({ messages });
  });

  app.get<VisitorMessageEventsRoute>('/api/widgets/:publicKey/messages/events', async (request, reply) => {
    const publicKey = readPublicWidgetKey(request.params);

    if (publicKey.status === 'invalid') {
      return reply.status(400).send({ error: 'invalid_widget_request', reason: publicKey.reason });
    }

    const messageRequest = parseVisitorMessageListQuery(request.query);

    if (messageRequest.status === 'invalid') {
      return reply.status(400).send({ error: 'invalid_message_request', reason: messageRequest.reason });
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

    const identity = await authenticateWidgetRequest(options.database, options.pandaConnectionCrypto ?? null, {
      widgetId: widgetLookup.widget.id,
      publicKey: widgetLookup.widget.publicKey,
      authPolicy: widgetLookup.widget.authPolicy,
      authorization: request.headers.authorization,
    });
    if (identity.status === 'error') return sendWidgetIdentityError(reply, identity.error);

    const visitorSession = await findVisitorSessionForWidget(options.database, {
      widgetId: widgetLookup.widget.id,
      visitorSessionId: messageRequest.request.visitorSessionId,
      identity,
    });

    if (!visitorSession) {
      return reply.status(404).send({ error: 'visitor_session_not_found' });
    }

    const conversation = await findConversationForVisitorMessage(options.database, {
      widgetId: widgetLookup.widget.id,
      visitorSessionId: visitorSession.visitorSessionId,
      conversationId: messageRequest.request.conversationId,
    });

    if (conversation.status === 'not_found') {
      return reply.status(404).send({ error: 'conversation_not_found' });
    }

    if (conversation.status === 'closed') {
      return reply.status(409).send({ error: 'conversation_closed' });
    }

    const readOptions =
      messageRequest.request.afterSeq === undefined ? {} : { afterSeq: messageRequest.request.afterSeq };
    const messages = await readMessagesForConversation(options.database, conversation.conversationId, readOptions);

    if (shouldOpenLiveVisitorMessageEventStream(request.headers.accept)) {
      reply.hijack();
      reply.raw.writeHead(200, VISITOR_MESSAGE_EVENT_STREAM_HEADERS);
      streamVisitorMessageEvents({
        conversationId: conversation.conversationId,
        initialMessages: messages,
        messageEvents: options.messageEvents,
        response: reply.raw,
        request: request.raw,
        ...(messageRequest.request.afterSeq === undefined
          ? {}
          : { afterSeq: messageRequest.request.afterSeq }),
        readMessages: (afterSeq) => readMessagesForConversation(
          options.database,
          conversation.conversationId,
          { afterSeq },
        ),
      });

      return;
    }

    return reply
      .header('content-type', VISITOR_MESSAGE_EVENT_STREAM_HEADERS['content-type'])
      .header('cache-control', VISITOR_MESSAGE_EVENT_STREAM_HEADERS['cache-control'])
      .header('connection', VISITOR_MESSAGE_EVENT_STREAM_HEADERS.connection)
      .send(serializeVisitorMessageEvents(messages));
  });
}

class PandaConnectionUnavailableError extends Error {}

export type FindConversationForVisitorMessageInput = {
  widgetId: string;
  visitorSessionId: string;
  conversationId: string;
};

export async function findConversationForVisitorMessage(
  database: DatabaseExecutor,
  input: FindConversationForVisitorMessageInput,
  options: { forUpdate?: boolean } = {},
): Promise<ConversationOwnershipResult> {
  let query = database
    .selectFrom('conversations')
    .select(['id', 'status'])
    .where('id', '=', input.conversationId)
    .where('widget_id', '=', input.widgetId)
    .where('visitor_session_id', '=', input.visitorSessionId);

  if (options.forUpdate) {
    query = query.forUpdate();
  }

  const row = (await query.executeTakeFirst()) as ConversationOwnershipRow | undefined;

  if (!row) {
    return { status: 'not_found' };
  }

  if (row.status !== 'open') {
    return { status: 'closed' };
  }

  return { status: 'open', conversationId: row.id };
}

type VisitorMessageParseResult =
  | {
      status: 'valid';
      request: VisitorMessageCreateRequest;
    }
  | {
      status: 'invalid';
      reason: InvalidVisitorMessageReason;
    };

function parseVisitorMessageRequest(body: unknown): VisitorMessageParseResult {
  if (typeof body !== 'object' || body === null) {
    return { status: 'invalid', reason: 'missing_visitor_session_id' };
  }

  const requestBody = body as VisitorMessageRequestValues;
  const visitorSessionId = readRequiredString(requestBody, 'visitorSessionId', {
    missing: 'missing_visitor_session_id',
    invalid: 'invalid_visitor_session_id',
  });

  if (visitorSessionId.status === 'invalid') {
    return visitorSessionId;
  }

  const conversationId = readRequiredString(requestBody, 'conversationId', {
    missing: 'missing_conversation_id',
    invalid: 'invalid_conversation_id',
  });

  if (conversationId.status === 'invalid') {
    return conversationId;
  }

  const clientMessageId = readRequiredString(requestBody, 'clientMessageId', {
    missing: 'missing_client_message_id',
    invalid: 'invalid_client_message_id',
  });

  if (clientMessageId.status === 'invalid') {
    return clientMessageId;
  }

  const messageBody = readRequiredString(requestBody, 'body', {
    missing: 'missing_body',
    invalid: 'invalid_body',
  });

  if (messageBody.status === 'invalid') {
    return messageBody;
  }

  return {
    status: 'valid',
    request: {
      visitorSessionId: visitorSessionId.value,
      conversationId: conversationId.value,
      clientMessageId: clientMessageId.value,
      body: messageBody.value,
    },
  };
}


type VisitorMessageListParseResult =
  | {
      status: 'valid';
      request: VisitorMessageListRequest;
    }
  | {
      status: 'invalid';
      reason: InvalidVisitorMessageReason;
    };

function parseVisitorMessageListQuery(query: unknown): VisitorMessageListParseResult {
  if (typeof query !== 'object' || query === null) {
    return { status: 'invalid', reason: 'missing_visitor_session_id' };
  }

  const requestQuery = query as VisitorMessageRequestValues;
  const visitorSessionId = readRequiredString(requestQuery, 'visitorSessionId', {
    missing: 'missing_visitor_session_id',
    invalid: 'invalid_visitor_session_id',
  });

  if (visitorSessionId.status === 'invalid') {
    return visitorSessionId;
  }

  const conversationId = readRequiredString(requestQuery, 'conversationId', {
    missing: 'missing_conversation_id',
    invalid: 'invalid_conversation_id',
  });

  if (conversationId.status === 'invalid') {
    return conversationId;
  }

  const afterSeq = readOptionalAfterSeq(requestQuery);

  if (afterSeq.status === 'invalid') {
    return afterSeq;
  }

  const request: VisitorMessageListRequest = {
    visitorSessionId: visitorSessionId.value,
    conversationId: conversationId.value,
  };

  if (afterSeq.value !== undefined) {
    request.afterSeq = afterSeq.value;
  }

  return { status: 'valid', request };
}

type RequiredStringError = InvalidVisitorMessageReason;

type RequiredStringResult =
  | {
      status: 'valid';
      value: string;
    }
  | {
      status: 'invalid';
      reason: RequiredStringError;
    };

function readRequiredString(
  body: VisitorMessageRequestValues,
  key: keyof VisitorMessageCreateRequest,
  reasons: { missing: RequiredStringError; invalid: RequiredStringError },
): RequiredStringResult {
  if (!(key in body)) {
    return { status: 'invalid', reason: reasons.missing };
  }

  const value = body[key];

  if (typeof value !== 'string') {
    return { status: 'invalid', reason: reasons.invalid };
  }

  const trimmedValue = value.trim();

  if (trimmedValue.length === 0) {
    return { status: 'invalid', reason: reasons.missing };
  }

  return { status: 'valid', value: trimmedValue };
}

type OptionalAfterSeqResult =
  | {
      status: 'valid';
      value?: number;
    }
  | {
      status: 'invalid';
      reason: 'invalid_after_seq';
    };

function readOptionalAfterSeq(query: VisitorMessageRequestValues): OptionalAfterSeqResult {
  if (!('afterSeq' in query)) {
    return { status: 'valid' };
  }

  const value = query.afterSeq;

  if (typeof value !== 'string') {
    return { status: 'invalid', reason: 'invalid_after_seq' };
  }

  const trimmedValue = value.trim();

  if (!/^\d+$/.test(trimmedValue)) {
    return { status: 'invalid', reason: 'invalid_after_seq' };
  }

  const afterSeq = Number(trimmedValue);

  if (!Number.isSafeInteger(afterSeq)) {
    return { status: 'invalid', reason: 'invalid_after_seq' };
  }

  return { status: 'valid', value: afterSeq };
}
