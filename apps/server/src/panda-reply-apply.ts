import type { Insertable, Selectable } from 'kysely';

import type { DatabaseClient, DatabaseExecutor, DatabaseSchema } from './db.ts';
import { getNextMessageSeq, type ConversationMessage } from './message.ts';
import type { PandaReplyCorrelationIds } from './panda-reply-contract.ts';

export type ApplyCorrelatedPandaReplyFailureReason =
  | 'conversation_not_found'
  | 'conversation_correlation_mismatch'
  | 'intent_not_found'
  | 'intent_not_claimed'
  | 'intent_reply_state_conflict'
  | 'intent_correlation_mismatch'
  | 'visitor_message_not_found'
  | 'visitor_message_not_visitor'
  | 'visitor_message_correlation_mismatch'
  | 'idempotency_conflict'
  | 'message_insert_conflict';

export type ApplyCorrelatedPandaReplyResult =
  | { applied: true; inserted: true; message: ConversationMessage }
  | { applied: true; inserted: false; message: ConversationMessage }
  | { applied: false; reason: ApplyCorrelatedPandaReplyFailureReason };

export type CorrelatedPandaReplyInput = {
  correlationIds: PandaReplyCorrelationIds;
  idempotencyKey: string;
  replyBody: string;
};

export type ApplyCorrelatedPandaReplyOptions = {
  now?: Date;
  lifecycle: 'local-only' | 'production';
};

type ConversationRow = Pick<
  Selectable<DatabaseSchema['conversations']>,
  'id' | 'widget_id' | 'visitor_session_id'
>;

type PandaDeliveryIntentRow = Pick<
  Selectable<DatabaseSchema['panda_delivery_intents']>,
  | 'id'
  | 'widget_id'
  | 'conversation_id'
  | 'visitor_session_id'
  | 'visitor_message_id'
  | 'client_message_id'
  | 'status'
  | 'claimed_at'
  | 'replied_at'
  | 'sent_at'
  | 'failed_at'
>;

type MessageRow = Pick<
  Selectable<DatabaseSchema['messages']>,
  'id' | 'conversation_id' | 'seq' | 'sender' | 'client_message_id' | 'body' | 'created_at'
>;

type VisitorMessageRow = Pick<
  Selectable<DatabaseSchema['messages']>,
  'id' | 'conversation_id' | 'sender' | 'client_message_id'
>;

export async function applyCorrelatedPandaReply(
  database: DatabaseClient,
  input: CorrelatedPandaReplyInput,
  options: ApplyCorrelatedPandaReplyOptions,
): Promise<ApplyCorrelatedPandaReplyResult> {
  const now = options.now ?? new Date();

  try {
    return await database.transaction().execute(async (transaction) => {
      const conversation = await findConversationForReply(transaction, input.correlationIds.conversationId);

      if (!conversation) {
        return { applied: false, reason: 'conversation_not_found' };
      }

      if (
        conversation.widget_id !== input.correlationIds.widgetId ||
        conversation.visitor_session_id !== input.correlationIds.visitorSessionId
      ) {
        return { applied: false, reason: 'conversation_correlation_mismatch' };
      }

      const intent = await findPandaDeliveryIntentForReply(transaction, input.correlationIds.intentId);

      if (!intent) {
        return { applied: false, reason: 'intent_not_found' };
      }

      const intentStateFailure = validatePandaReplyIntentState(intent, options.lifecycle);

      if (intentStateFailure) {
        return { applied: false, reason: intentStateFailure };
      }

      if (!intentMatchesCorrelationIds(intent, input.correlationIds)) {
        return { applied: false, reason: 'intent_correlation_mismatch' };
      }

      const visitorMessage = await findVisitorMessageForReply(transaction, input.correlationIds.visitorMessageId);

      if (!visitorMessage) {
        return { applied: false, reason: 'visitor_message_not_found' };
      }

      if (visitorMessage.sender !== 'visitor') {
        return { applied: false, reason: 'visitor_message_not_visitor' };
      }

      if (
        visitorMessage.conversation_id !== input.correlationIds.conversationId ||
        visitorMessage.client_message_id !== input.correlationIds.clientMessageId
      ) {
        return { applied: false, reason: 'visitor_message_correlation_mismatch' };
      }

      const existingMessage = await findMessageByClientMessageId(transaction, {
        conversationId: input.correlationIds.conversationId,
        clientMessageId: input.idempotencyKey,
      });

      if (existingMessage) {
        const replay = replayOrConflict(existingMessage, input.replyBody);

        if (!replay.applied) {
          return replay;
        }

        if (options.lifecycle === 'production' && intent.status !== 'replied') {
          await markIntentReplied(transaction, intent.id, now);
        }

        return replay;
      }

      if (options.lifecycle === 'production' && intent.status === 'replied') {
        return { applied: false, reason: 'intent_reply_state_conflict' };
      }

      const insertedMessage = await insertAgentReplyMessage(transaction, {
        conversationId: input.correlationIds.conversationId,
        clientMessageId: input.idempotencyKey,
        body: input.replyBody,
        now,
      });

      if (insertedMessage) {
        if (options.lifecycle === 'production') {
          await markIntentReplied(transaction, intent.id, now);
        }

        return { applied: true, inserted: true, message: insertedMessage };
      }

      const replayedMessage = await findMessageByClientMessageId(transaction, {
        conversationId: input.correlationIds.conversationId,
        clientMessageId: input.idempotencyKey,
      });

      if (replayedMessage) {
        const replay = replayOrConflict(replayedMessage, input.replyBody);

        if (replay.applied && options.lifecycle === 'production') {
          await markIntentReplied(transaction, intent.id, now);
        }

        return replay;
      }

      return { applied: false, reason: 'message_insert_conflict' };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { applied: false, reason: 'message_insert_conflict' };
    }

    throw error;
  }
}

export function validatePandaReplyIntentState(
  intent: PandaDeliveryIntentRow,
  lifecycle: ApplyCorrelatedPandaReplyOptions['lifecycle'],
): 'intent_not_claimed' | 'intent_reply_state_conflict' | null {
  if (intent.status === 'claimed') {
    return intent.claimed_at ? null : 'intent_not_claimed';
  }

  if (lifecycle === 'production' && intent.status === 'sent') {
    return intent.sent_at ? null : 'intent_reply_state_conflict';
  }

  if (lifecycle === 'production' && intent.status === 'failed') {
    return intent.failed_at ? null : 'intent_reply_state_conflict';
  }

  if (lifecycle === 'production' && intent.status === 'replied') {
    return intent.claimed_at && intent.replied_at ? null : 'intent_reply_state_conflict';
  }

  return 'intent_not_claimed';
}

async function findConversationForReply(
  database: DatabaseExecutor,
  conversationId: string,
): Promise<ConversationRow | null> {
  const row = (await database
    .selectFrom('conversations')
    .select(['id', 'widget_id', 'visitor_session_id'])
    .where('id', '=', conversationId)
    .forUpdate()
    .executeTakeFirst()) as ConversationRow | undefined;

  return row ?? null;
}

async function findPandaDeliveryIntentForReply(
  database: DatabaseExecutor,
  intentId: string,
): Promise<PandaDeliveryIntentRow | null> {
  const row = (await database
    .selectFrom('panda_delivery_intents')
    .select([
      'id',
      'widget_id',
      'conversation_id',
      'visitor_session_id',
      'visitor_message_id',
      'client_message_id',
      'status',
      'claimed_at',
      'replied_at',
      'sent_at',
      'failed_at',
    ])
    .where('id', '=', intentId)
    .forUpdate()
    .executeTakeFirst()) as PandaDeliveryIntentRow | undefined;

  return row ?? null;
}

async function findVisitorMessageForReply(
  database: DatabaseExecutor,
  visitorMessageId: string,
): Promise<VisitorMessageRow | null> {
  const row = (await database
    .selectFrom('messages')
    .select(['id', 'conversation_id', 'sender', 'client_message_id'])
    .where('id', '=', visitorMessageId)
    .executeTakeFirst()) as VisitorMessageRow | undefined;

  return row ?? null;
}

async function findMessageByClientMessageId(
  database: DatabaseExecutor,
  input: { conversationId: string; clientMessageId: string },
): Promise<ConversationMessage | null> {
  const row = (await database
    .selectFrom('messages')
    .select(['id', 'conversation_id', 'seq', 'sender', 'client_message_id', 'body', 'created_at'])
    .where('conversation_id', '=', input.conversationId)
    .where('client_message_id', '=', input.clientMessageId)
    .executeTakeFirst()) as MessageRow | undefined;

  return row ? toConversationMessage(row) : null;
}

async function insertAgentReplyMessage(
  database: DatabaseExecutor,
  input: { conversationId: string; clientMessageId: string; body: string; now: Date },
): Promise<ConversationMessage | null> {
  const seq = await getNextMessageSeq(database, input.conversationId);
  const values = {
    conversation_id: input.conversationId,
    seq,
    sender: 'agent',
    client_message_id: input.clientMessageId,
    body: input.body,
    created_at: input.now,
  } satisfies Insertable<DatabaseSchema['messages']>;

  const row = (await database
    .insertInto('messages')
    .values(values)
    .onConflict((oc) =>
      oc
        .columns(['conversation_id', 'client_message_id'])
        .where('client_message_id', 'is not', null)
        .doNothing(),
    )
    .returning(['id', 'conversation_id', 'seq', 'sender', 'client_message_id', 'body', 'created_at'])
    .executeTakeFirst()) as MessageRow | undefined;

  return row ? toConversationMessage(row) : null;
}

async function markIntentReplied(database: DatabaseExecutor, intentId: string, now: Date): Promise<void> {
  const updated = await database
    .updateTable('panda_delivery_intents')
    .set({
      status: 'replied',
      replied_at: now,
      claim_id: null,
      lease_expires_at: null,
      updated_at: now,
    })
    .where('id', '=', intentId)
    .where('status', 'in', ['claimed', 'sent', 'failed'])
    .returning('id')
    .executeTakeFirst();

  if (!updated) {
    throw new Error('Panda reply intent state changed while applying a reply');
  }
}

function replayOrConflict(
  message: ConversationMessage,
  replyBody: string,
): { applied: true; inserted: false; message: ConversationMessage } | { applied: false; reason: 'idempotency_conflict' } {
  if (message.sender === 'agent' && message.body === replyBody) {
    return { applied: true, inserted: false, message };
  }

  return { applied: false, reason: 'idempotency_conflict' };
}

function intentMatchesCorrelationIds(intent: PandaDeliveryIntentRow, correlationIds: PandaReplyCorrelationIds): boolean {
  return (
    intent.widget_id === correlationIds.widgetId &&
    intent.conversation_id === correlationIds.conversationId &&
    intent.visitor_session_id === correlationIds.visitorSessionId &&
    intent.visitor_message_id === correlationIds.visitorMessageId &&
    intent.client_message_id === correlationIds.clientMessageId
  );
}

function toConversationMessage(row: MessageRow): ConversationMessage {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    seq: row.seq,
    sender: row.sender,
    clientMessageId: row.client_message_id,
    body: row.body,
    createdAt: row.created_at,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return isRecord(error) && error.code === '23505';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
