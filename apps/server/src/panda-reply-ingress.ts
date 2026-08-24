import type { DatabaseClient } from './db.ts';
import {
  applyCorrelatedPandaAgentMessage,
  applyCorrelatedPandaReply,
  type ApplyCorrelatedPandaAgentMessageFailureReason,
  type ApplyCorrelatedPandaAgentMessageResult,
  type ApplyCorrelatedPandaReplyFailureReason,
  type ApplyCorrelatedPandaReplyResult,
} from './panda-reply-apply.ts';
import {
  parsePandaAgentMessageIngressPayloadV1,
  parsePandaProgressIngressPayloadV1,
  parsePandaReplyIngressPayloadV1,
} from './panda-reply-contract.ts';

export type ApplyPandaReplyIngressPayloadV1FailureReason =
  | 'invalid_payload'
  | ApplyCorrelatedPandaReplyFailureReason;

export type ApplyPandaReplyIngressPayloadV1Result =
  | Exclude<ApplyCorrelatedPandaReplyResult, { applied: false }>
  | { applied: false; reason: ApplyPandaReplyIngressPayloadV1FailureReason };

export type ApplyPandaReplyIngressPayloadV1Options = {
  now?: Date;
  progressLimit?: number;
};

export type ApplyPandaAgentMessageIngressPayloadV1FailureReason =
  | 'invalid_payload'
  | ApplyCorrelatedPandaAgentMessageFailureReason;

export type ApplyPandaAgentMessageIngressPayloadV1Result =
  | Exclude<ApplyCorrelatedPandaAgentMessageResult, { applied: false }>
  | { applied: false; reason: ApplyPandaAgentMessageIngressPayloadV1FailureReason };

export async function applyPandaReplyIngressPayloadV1(
  database: DatabaseClient,
  payload: unknown,
  options: ApplyPandaReplyIngressPayloadV1Options = {},
): Promise<ApplyPandaReplyIngressPayloadV1Result> {
  const parsed = parsePandaReplyIngressPayloadV1(payload);

  if (!parsed.valid) {
    return { applied: false, reason: parsed.reason };
  }

  return applyCorrelatedPandaReply(
    database,
    {
      correlationIds: parsed.payload.correlationIds,
      idempotencyKey: `panda-reply-v1:${parsed.payload.correlationIds.intentId}`,
      replyBody: parsed.payload.reply.text,
    },
    { lifecycle: 'production', ...options },
  );
}

export async function applyPandaProgressIngressPayloadV1(
  database: DatabaseClient,
  payload: unknown,
  options: ApplyPandaReplyIngressPayloadV1Options = {},
): Promise<ApplyPandaAgentMessageIngressPayloadV1Result> {
  const parsed = parsePandaProgressIngressPayloadV1(payload);

  if (!parsed.valid) {
    return { applied: false, reason: parsed.reason };
  }

  return applyCorrelatedPandaAgentMessage(
    database,
    {
      correlationIds: parsed.payload.correlationIds,
      idempotencyKey: `panda-progress-v1:${parsed.payload.correlationIds.intentId}:${parsed.payload.progress.id}`,
      kind: 'progress',
      body: parsed.payload.progress.text,
    },
    { lifecycle: 'production', ...options },
  );
}

export async function applyPandaAgentMessageIngressPayloadV1(
  database: DatabaseClient,
  payload: unknown,
  options: ApplyPandaReplyIngressPayloadV1Options = {},
): Promise<ApplyPandaAgentMessageIngressPayloadV1Result> {
  const parsed = parsePandaAgentMessageIngressPayloadV1(payload);

  if (!parsed.valid) {
    return { applied: false, reason: parsed.reason };
  }

  return parsed.payload.kind === 'panda-chat-widget.reply'
    ? applyPandaReplyIngressPayloadV1(database, parsed.payload, options)
    : applyPandaProgressIngressPayloadV1(database, parsed.payload, options);
}
