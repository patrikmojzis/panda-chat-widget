import type { DatabaseClient } from './db.ts';
import {
  applyCorrelatedPandaReply,
  type ApplyCorrelatedPandaReplyFailureReason,
  type ApplyCorrelatedPandaReplyResult,
} from './panda-reply-apply.ts';
import { parsePandaReplyIngressPayloadV1 } from './panda-reply-contract.ts';

export type ApplyPandaReplyIngressPayloadV1FailureReason =
  | 'invalid_payload'
  | ApplyCorrelatedPandaReplyFailureReason;

export type ApplyPandaReplyIngressPayloadV1Result =
  | Exclude<ApplyCorrelatedPandaReplyResult, { applied: false }>
  | { applied: false; reason: ApplyPandaReplyIngressPayloadV1FailureReason };

export type ApplyPandaReplyIngressPayloadV1Options = {
  now?: Date;
};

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
