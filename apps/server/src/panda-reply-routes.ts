import type { FastifyInstance } from 'fastify';

import type { DatabaseClient } from './db.ts';
import type { ConversationMessageEventEmitter } from './message-events.ts';
import { authenticatePandaReplyRequest } from './panda-reply-auth.ts';
import { parsePandaAgentMessageIngressPayloadV1 } from './panda-reply-contract.ts';
import {
  applyPandaAgentMessageIngressPayloadV1,
  type ApplyPandaAgentMessageIngressPayloadV1Result,
} from './panda-reply-ingress.ts';
import { safeErrorForLog } from './server-logging.ts';

export const PANDA_REPLY_INGRESS_PATH = '/api/integrations/panda/v1/replies';
export const PANDA_REPLY_INGRESS_BODY_LIMIT = 32 * 1024;

export type PandaReplyRouteOptions = {
  database: DatabaseClient;
  messageEvents: ConversationMessageEventEmitter;
  applyReply?: (database: DatabaseClient, payload: unknown) => Promise<ApplyPandaAgentMessageIngressPayloadV1Result>;
  authenticate?: typeof authenticatePandaReplyRequest;
};

type PandaReplySuccessResponse = {
  accepted: true;
  replayed: boolean;
  message: {
    id: string;
    conversationId: string;
    seq: number;
    kind: 'message' | 'progress';
    replyToMessageId: string | null;
  };
};

type PandaReplyErrorResponse = {
  error: 'unauthorized' | 'forbidden' | 'invalid_reply' | 'reply_not_found' | 'reply_conflict' | 'internal_server_error';
  reason?: string;
};

type PandaReplyRoute = {
  Body: unknown;
  Reply: PandaReplySuccessResponse | PandaReplyErrorResponse;
};

export function registerPandaReplyRoutes(app: FastifyInstance, options: PandaReplyRouteOptions): void {
  const applyReply = options.applyReply ?? applyPandaAgentMessageIngressPayloadV1;
  const authenticate = options.authenticate ?? authenticatePandaReplyRequest;
  const authorizedWidgets = new WeakMap<object, string>();

  app.post<PandaReplyRoute>(
    PANDA_REPLY_INGRESS_PATH,
    {
      bodyLimit: PANDA_REPLY_INGRESS_BODY_LIMIT,
      errorHandler: (error, request, reply) => {
        if (error.statusCode === 413) {
          return reply.status(413).send({ error: 'invalid_reply', reason: 'payload_too_large' });
        }

        if (error.statusCode === 400) {
          return reply.status(400).send({ error: 'invalid_reply', reason: 'malformed_json' });
        }

        request.log.error({ error: safeErrorForLog(error) }, 'Panda reply request failed');
        return reply.status(500).send({ error: 'internal_server_error' });
      },
      onRequest: async (request, reply) => {
        reply.header('cache-control', 'no-store');

        const widgetId = await authenticate(options.database, request.headers.authorization);
        if (!widgetId) {
          return reply.status(401).send({ error: 'unauthorized' });
        }
        authorizedWidgets.set(request, widgetId);
      },
    },
    async (request, reply) => {
      const parsed = parsePandaAgentMessageIngressPayloadV1(request.body);
      if (parsed.valid && parsed.payload.correlationIds.widgetId !== authorizedWidgets.get(request)) {
        return reply.status(403).send({ error: 'forbidden', reason: 'widget_mismatch' });
      }
      const result = await applyReply(options.database, request.body);

      if (!result.applied) {
        const failure = toFailureResponse(result.reason);
        return reply.status(failure.statusCode).send(failure.body);
      }

      if (result.inserted) {
        options.messageEvents.emit(result.message);
      }

      return reply.status(result.inserted ? 201 : 200).send({
        accepted: true,
        replayed: !result.inserted,
        message: {
          id: result.message.id,
          conversationId: result.message.conversationId,
          seq: result.message.seq,
          kind: result.message.kind,
          replyToMessageId: result.message.replyToMessageId,
        },
      });
    },
  );
}

function toFailureResponse(reason: string): { statusCode: 400 | 404 | 409; body: PandaReplyErrorResponse } {
  if (reason === 'invalid_payload') {
    return { statusCode: 400, body: { error: 'invalid_reply', reason } };
  }

  if (
    reason === 'conversation_not_found' ||
    reason === 'intent_not_found' ||
    reason === 'visitor_message_not_found'
  ) {
    return { statusCode: 404, body: { error: 'reply_not_found', reason } };
  }

  return { statusCode: 409, body: { error: 'reply_conflict', reason } };
}
