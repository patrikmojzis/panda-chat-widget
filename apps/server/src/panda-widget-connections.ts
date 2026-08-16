import type { Insertable, Selectable } from 'kysely';

import type { DatabaseClient, DatabaseExecutor, DatabaseSchema, PandaConnectionTestStatus } from './db.ts';
import type { PandaConnectionCrypto } from './panda-connection-crypto.ts';
import {
  clearPendingPandaGatewayMtlsCredentialTest,
  deletePandaGatewayMtlsCredentials,
} from './panda-mtls-credentials.ts';

export type PandaWidgetConnection = {
  widgetId: string;
  gatewayBaseUrl: string;
  eventType: string;
  clientId: string;
  encryptedClientSecret: string;
  replyTokenHash: string;
  revision: number;
  lastTestStatus: PandaConnectionTestStatus | null;
  lastTestedAt: Date | null;
  lastTestErrorCode: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type PandaWidgetConnectionRow = Selectable<DatabaseSchema['panda_widget_connections']>;
type ExistingPandaWidgetConnectionWrite = Pick<
  PandaWidgetConnectionRow,
  'created_at' | 'gateway_base_url' | 'oauth_client_id' | 'oauth_client_secret_encrypted' | 'reply_token_hash' | 'revision'
>;

export async function readPandaWidgetConnection(
  database: DatabaseExecutor,
  widgetId: string,
): Promise<PandaWidgetConnection | null> {
  const row = await database
    .selectFrom('panda_widget_connections')
    .selectAll()
    .where('widget_id', '=', widgetId)
    .executeTakeFirst();
  return row ? toConnection(row) : null;
}

export async function findWidgetIdByReplyTokenHash(
  database: DatabaseClient,
  replyTokenHash: string,
): Promise<string | null> {
  const row = await database
    .selectFrom('panda_widget_connections')
    .select('widget_id')
    .where('reply_token_hash', '=', replyTokenHash)
    .executeTakeFirst();
  return row?.widget_id ?? null;
}

export async function savePandaWidgetConnection(
  database: DatabaseClient,
  crypto: PandaConnectionCrypto,
  input: {
    widgetId: string;
    gatewayBaseUrl: string;
    eventType: string;
    clientId: string;
    clientSecret?: string;
    now?: Date;
  },
): Promise<{ connection: PandaWidgetConnection; replyToken: string | null } | { error: 'client_secret_required' }> {
  return database.transaction().execute(async (transaction) => {
    const existing = await transaction
      .selectFrom('panda_widget_connections')
      .selectAll()
      .where('widget_id', '=', input.widgetId)
      .forUpdate()
      .executeTakeFirst();
    const now = input.now ?? new Date();
    const prepared = preparePandaWidgetConnectionWrite(crypto, { ...input, now }, existing ?? null);
    if ('error' in prepared) return prepared;
    const { generatedToken, values } = prepared;

    if (existing && new URL(existing.gateway_base_url).origin !== new URL(input.gatewayBaseUrl).origin) {
      await deletePandaGatewayMtlsCredentials(transaction, input.widgetId);
    } else if (existing) {
      await clearPendingPandaGatewayMtlsCredentialTest(transaction, input.widgetId, now);
    }

    const row = await transaction
      .insertInto('panda_widget_connections')
      .values(values)
      .onConflict((conflict) => conflict.column('widget_id').doUpdateSet({
        gateway_base_url: values.gateway_base_url,
        event_type: values.event_type,
        oauth_client_id: values.oauth_client_id,
        oauth_client_secret_encrypted: values.oauth_client_secret_encrypted,
        revision: values.revision,
        last_test_status: null,
        last_tested_at: null,
        last_test_error_code: null,
        updated_at: now,
      }))
      .returningAll()
      .executeTakeFirstOrThrow();

    return { connection: toConnection(row), replyToken: generatedToken?.token ?? null };
  });
}

export function preparePandaWidgetConnectionWrite(
  crypto: PandaConnectionCrypto,
  input: {
    widgetId: string;
    gatewayBaseUrl: string;
    eventType: string;
    clientId: string;
    clientSecret?: string;
    now: Date;
  },
  existing: ExistingPandaWidgetConnectionWrite | null,
):
  | { error: 'client_secret_required' }
  | {
      generatedToken: { token: string; hash: string } | null;
      values: Insertable<DatabaseSchema['panda_widget_connections']>;
    } {
  const needsNewSecret = !existing || existing.oauth_client_id !== input.clientId;
  if (needsNewSecret && !input.clientSecret) return { error: 'client_secret_required' };

  const encryptedClientSecret = input.clientSecret
    ? crypto.encryptClientSecret(input.clientSecret, input.widgetId, input.clientId)
    : existing!.oauth_client_secret_encrypted;
  const generatedToken = existing ? null : crypto.generateReplyToken();
  return {
    generatedToken,
    values: {
      widget_id: input.widgetId,
      gateway_base_url: input.gatewayBaseUrl,
      event_type: input.eventType,
      oauth_client_id: input.clientId,
      oauth_client_secret_encrypted: encryptedClientSecret,
      reply_token_hash: generatedToken?.hash ?? existing!.reply_token_hash,
      revision: existing ? existing.revision + 1 : 1,
      last_test_status: null,
      last_tested_at: null,
      last_test_error_code: null,
      created_at: existing?.created_at ?? input.now,
      updated_at: input.now,
    },
  };
}

export async function rotatePandaWidgetReplyToken(
  database: DatabaseClient,
  crypto: PandaConnectionCrypto,
  widgetId: string,
  now = new Date(),
): Promise<string | null> {
  const generated = crypto.generateReplyToken();
  const row = await database
    .updateTable('panda_widget_connections')
    .set({ reply_token_hash: generated.hash, revision: (eb) => eb('revision', '+', 1), updated_at: now })
    .where('widget_id', '=', widgetId)
    .returning('widget_id')
    .executeTakeFirst();
  return row ? generated.token : null;
}

export async function deletePandaWidgetConnection(database: DatabaseClient, widgetId: string): Promise<boolean> {
  const row = await database
    .deleteFrom('panda_widget_connections')
    .where('widget_id', '=', widgetId)
    .returning('widget_id')
    .executeTakeFirst();
  return Boolean(row);
}

export async function recordPandaConnectionTest(
  database: DatabaseClient,
  input: { widgetId: string; revision: number; status: PandaConnectionTestStatus; errorCode: string | null; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  await database
    .updateTable('panda_widget_connections')
    .set({
      last_test_status: input.status,
      last_tested_at: now,
      last_test_error_code: input.errorCode,
      updated_at: now,
    })
    .where('widget_id', '=', input.widgetId)
    .where('revision', '=', input.revision)
    .execute();
}

function toConnection(row: PandaWidgetConnectionRow): PandaWidgetConnection {
  return {
    widgetId: row.widget_id,
    gatewayBaseUrl: row.gateway_base_url,
    eventType: row.event_type,
    clientId: row.oauth_client_id,
    encryptedClientSecret: row.oauth_client_secret_encrypted,
    replyTokenHash: row.reply_token_hash,
    revision: row.revision,
    lastTestStatus: row.last_test_status,
    lastTestedAt: row.last_tested_at,
    lastTestErrorCode: row.last_test_error_code,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
