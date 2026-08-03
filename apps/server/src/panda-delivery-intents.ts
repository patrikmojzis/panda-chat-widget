import { randomUUID } from 'node:crypto';
import type { Insertable, Selectable } from 'kysely';

import type { DatabaseClient, DatabaseExecutor, DatabaseSchema } from './db.ts';

export type RecordPandaDeliveryIntentInput = {
  widgetId: string;
  conversationId: string;
  visitorSessionId: string;
  visitorMessageId: string;
  clientMessageId: string;
  now?: Date;
};

export type ClaimedPandaDeliveryIntent = {
  id: string;
  widgetId: string;
  conversationId: string;
  visitorSessionId: string;
  visitorMessageId: string;
  clientMessageId: string;
  claimId: string;
  attemptCount: number;
  createdAt: Date;
  claimedAt: Date;
};

type IntentRow = Selectable<DatabaseSchema['panda_delivery_intents']>;

export async function recordPandaDeliveryIntent(
  database: DatabaseExecutor,
  input: RecordPandaDeliveryIntentInput,
): Promise<{ recorded: boolean }> {
  const now = input.now ?? new Date();
  const values = {
    widget_id: input.widgetId,
    conversation_id: input.conversationId,
    visitor_session_id: input.visitorSessionId,
    visitor_message_id: input.visitorMessageId,
    client_message_id: input.clientMessageId,
    status: 'queued',
    next_attempt_at: now,
    created_at: now,
    updated_at: now,
  } satisfies Insertable<DatabaseSchema['panda_delivery_intents']>;

  const row = await database
    .insertInto('panda_delivery_intents')
    .values(values)
    .onConflict((conflict) => conflict.column('visitor_message_id').doNothing())
    .returning('id')
    .executeTakeFirst();
  return { recorded: Boolean(row) };
}

export async function claimPandaDeliveryIntentBatch(
  database: DatabaseClient,
  options: { now?: Date; leaseMs?: number; limit?: number; claimId?: string } = {},
): Promise<ClaimedPandaDeliveryIntent[]> {
  const now = options.now ?? new Date();
  const leaseExpiresAt = new Date(now.getTime() + (options.leaseMs ?? 60_000));
  const limit = Math.max(1, Math.min(options.limit ?? 25, 100));
  const claimId = options.claimId ?? randomUUID();

  return database.transaction().execute(async (transaction) => {
    const selected = await transaction
      .selectFrom('panda_delivery_intents')
      .select('id')
      .where((eb) => eb.or([
        eb.and([eb('status', '=', 'queued'), eb('next_attempt_at', '<=', now)]),
        eb.and([eb('status', '=', 'claimed'), eb('lease_expires_at', '<=', now)]),
      ]))
      .orderBy('next_attempt_at', 'asc')
      .orderBy('created_at', 'asc')
      .orderBy('id', 'asc')
      .forUpdate()
      .skipLocked()
      .limit(limit)
      .execute();
    if (selected.length === 0) return [];

    const rows = await transaction
      .updateTable('panda_delivery_intents')
      .set({
        status: 'claimed',
        claim_id: claimId,
        claimed_at: now,
        lease_expires_at: leaseExpiresAt,
        attempt_count: (eb) => eb('attempt_count', '+', 1),
        updated_at: now,
      })
      .where('id', 'in', selected.map((row) => row.id))
      .returningAll()
      .execute();
    return rows.map(toClaimedIntent);
  });
}

export async function markPandaDeliveryIntentSent(
  database: DatabaseExecutor,
  input: { intentId: string; claimId: string; gatewayEventId: string; now?: Date },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const row = await database
    .updateTable('panda_delivery_intents')
    .set({
      status: 'sent',
      gateway_event_id: input.gatewayEventId,
      sent_at: now,
      claim_id: null,
      lease_expires_at: null,
      last_error_code: null,
      last_http_status: null,
      updated_at: now,
    })
    .where('id', '=', input.intentId)
    .where('status', '=', 'claimed')
    .where('claim_id', '=', input.claimId)
    .returning('id')
    .executeTakeFirst();
  return Boolean(row);
}

export async function retryPandaDeliveryIntent(
  database: DatabaseExecutor,
  input: { intentId: string; claimId: string; nextAttemptAt: Date; errorCode: string; httpStatus: number | null; now?: Date },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const row = await database
    .updateTable('panda_delivery_intents')
    .set({
      status: 'queued',
      claim_id: null,
      lease_expires_at: null,
      next_attempt_at: input.nextAttemptAt,
      last_error_code: input.errorCode,
      last_http_status: input.httpStatus,
      updated_at: now,
    })
    .where('id', '=', input.intentId)
    .where('status', '=', 'claimed')
    .where('claim_id', '=', input.claimId)
    .returning('id')
    .executeTakeFirst();
  return Boolean(row);
}

export async function failPandaDeliveryIntent(
  database: DatabaseExecutor,
  input: { intentId: string; claimId: string; errorCode: string; httpStatus: number | null; now?: Date },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const row = await database
    .updateTable('panda_delivery_intents')
    .set({
      status: 'failed',
      failed_at: now,
      claim_id: null,
      lease_expires_at: null,
      last_error_code: input.errorCode,
      last_http_status: input.httpStatus,
      updated_at: now,
    })
    .where('id', '=', input.intentId)
    .where('status', '=', 'claimed')
    .where('claim_id', '=', input.claimId)
    .returning('id')
    .executeTakeFirst();
  return Boolean(row);
}

function toClaimedIntent(row: IntentRow): ClaimedPandaDeliveryIntent {
  if (row.status !== 'claimed' || !row.claim_id || !row.claimed_at) {
    throw new Error(`Invalid claimed Panda delivery intent ${row.id}`);
  }
  return {
    id: row.id,
    widgetId: row.widget_id,
    conversationId: row.conversation_id,
    visitorSessionId: row.visitor_session_id,
    visitorMessageId: row.visitor_message_id,
    clientMessageId: row.client_message_id,
    claimId: row.claim_id,
    attemptCount: row.attempt_count,
    createdAt: row.created_at,
    claimedAt: row.claimed_at,
  };
}
