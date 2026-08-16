import type { Insertable, Selectable } from 'kysely';

import type {
  DatabaseClient,
  DatabaseExecutor,
  DatabaseSchema,
  PandaConnectionTestStatus,
  PandaGatewayMtlsCredentialState,
} from './db.ts';

export type PandaGatewayMtlsCredential = {
  id: string;
  widgetId: string;
  state: PandaGatewayMtlsCredentialState;
  encryptedBundle: string;
  caFingerprintSha256: string;
  clientFingerprintSha256: string;
  notBefore: Date;
  notAfter: Date;
  lastTestStatus: PandaConnectionTestStatus | null;
  lastTestedAt: Date | null;
  lastTestErrorCode: string | null;
  createdAt: Date;
  updatedAt: Date;
  activatedAt: Date | null;
};

export type PandaGatewayMtlsCredentialSet = {
  active: PandaGatewayMtlsCredential | null;
  pending: PandaGatewayMtlsCredential | null;
};

type PandaGatewayMtlsCredentialRow = Selectable<DatabaseSchema['panda_gateway_mtls_credentials']>;

export async function readPandaGatewayMtlsCredentials(
  database: DatabaseExecutor,
  widgetId: string,
): Promise<PandaGatewayMtlsCredentialSet> {
  const rows = await database
    .selectFrom('panda_gateway_mtls_credentials')
    .selectAll()
    .where('widget_id', '=', widgetId)
    .execute();
  const credentials = rows.map(toCredential);
  return {
    active: credentials.find((credential) => credential.state === 'active') ?? null,
    pending: credentials.find((credential) => credential.state === 'pending') ?? null,
  };
}

export async function readPandaGatewayMtlsCredential(
  database: DatabaseExecutor,
  widgetId: string,
  state: PandaGatewayMtlsCredentialState,
): Promise<PandaGatewayMtlsCredential | null> {
  const row = await database
    .selectFrom('panda_gateway_mtls_credentials')
    .selectAll()
    .where('widget_id', '=', widgetId)
    .where('state', '=', state)
    .executeTakeFirst();
  return row ? toCredential(row) : null;
}

export async function insertPendingPandaGatewayMtlsCredential(
  database: DatabaseClient,
  input: {
    id: string;
    widgetId: string;
    encryptedBundle: string;
    caFingerprintSha256: string;
    clientFingerprintSha256: string;
    notBefore: Date;
    notAfter: Date;
    expectedConnectionRevision: number;
    now?: Date;
  },
): Promise<'created' | 'connection_changed' | 'connection_missing' | 'pending_exists'> {
  const now = input.now ?? new Date();
  const values: Insertable<DatabaseSchema['panda_gateway_mtls_credentials']> = {
    id: input.id,
    widget_id: input.widgetId,
    state: 'pending',
    encrypted_bundle: input.encryptedBundle,
    ca_fingerprint_sha256: input.caFingerprintSha256,
    client_fingerprint_sha256: input.clientFingerprintSha256,
    not_before: input.notBefore,
    not_after: input.notAfter,
    last_test_status: null,
    last_tested_at: null,
    last_test_error_code: null,
    created_at: now,
    updated_at: now,
    activated_at: null,
  };

  return database.transaction().execute(async (transaction) => {
    const connection = await transaction
      .selectFrom('panda_widget_connections')
      .select(['widget_id', 'revision'])
      .where('widget_id', '=', input.widgetId)
      .forUpdate()
      .executeTakeFirst();
    if (!connection) return 'connection_missing';
    if (connection.revision !== input.expectedConnectionRevision) return 'connection_changed';
    const inserted = await transaction
      .insertInto('panda_gateway_mtls_credentials')
      .values(values)
      .onConflict((conflict) => conflict.columns(['widget_id', 'state']).doNothing())
      .returning('id')
      .executeTakeFirst();
    return inserted ? 'created' : 'pending_exists';
  });
}

export async function recordPandaGatewayMtlsCredentialTest(
  database: DatabaseClient,
  input: {
    widgetId: string;
    credentialId: string;
    state: PandaGatewayMtlsCredentialState;
    status: PandaConnectionTestStatus;
    errorCode: string | null;
    connectionRevision?: number;
    now?: Date;
  },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const update = async (executor: DatabaseExecutor) => executor
    .updateTable('panda_gateway_mtls_credentials')
    .set({
      last_test_status: input.status,
      last_tested_at: now,
      last_test_error_code: input.errorCode,
      updated_at: now,
    })
    .where('widget_id', '=', input.widgetId)
    .where('id', '=', input.credentialId)
    .where('state', '=', input.state)
    .returning('id')
    .executeTakeFirst();
  if (input.connectionRevision === undefined) return Boolean(await update(database));
  return database.transaction().execute(async (transaction) => {
    const connection = await transaction
      .selectFrom('panda_widget_connections')
      .select('revision')
      .where('widget_id', '=', input.widgetId)
      .forUpdate()
      .executeTakeFirst();
    if (connection?.revision !== input.connectionRevision) return false;
    return Boolean(await update(transaction));
  });
}

export async function clearPendingPandaGatewayMtlsCredentialTest(
  database: DatabaseExecutor,
  widgetId: string,
  now = new Date(),
): Promise<void> {
  await database
    .updateTable('panda_gateway_mtls_credentials')
    .set({
      last_test_status: null,
      last_tested_at: null,
      last_test_error_code: null,
      updated_at: now,
    })
    .where('widget_id', '=', widgetId)
    .where('state', '=', 'pending')
    .execute();
}

export async function activatePendingPandaGatewayMtlsCredential(
  database: DatabaseClient,
  widgetId: string,
  now = new Date(),
): Promise<'activated' | 'connection_missing' | 'pending_expired' | 'pending_missing' | 'pending_not_tested'> {
  return database.transaction().execute(async (transaction) => {
    const connection = await transaction
      .selectFrom('panda_widget_connections')
      .select(['widget_id', 'revision'])
      .where('widget_id', '=', widgetId)
      .forUpdate()
      .executeTakeFirst();
    if (!connection) return 'connection_missing';

    const pendingRow = await transaction
      .selectFrom('panda_gateway_mtls_credentials')
      .selectAll()
      .where('widget_id', '=', widgetId)
      .where('state', '=', 'pending')
      .forUpdate()
      .executeTakeFirst();
    const pending = pendingRow ? toCredential(pendingRow) : null;
    if (!pending) return 'pending_missing';
    if (pending.notAfter.getTime() <= now.getTime()) return 'pending_expired';
    if (pending.lastTestStatus !== 'success') return 'pending_not_tested';

    await transaction
      .deleteFrom('panda_gateway_mtls_credentials')
      .where('widget_id', '=', widgetId)
      .where('state', '=', 'active')
      .execute();
    await transaction
      .updateTable('panda_gateway_mtls_credentials')
      .set({ state: 'active', activated_at: now, updated_at: now })
      .where('id', '=', pending.id)
      .where('widget_id', '=', widgetId)
      .where('state', '=', 'pending')
      .executeTakeFirstOrThrow();
    await transaction
      .updateTable('panda_widget_connections')
      .set({
        revision: connection.revision + 1,
        last_test_status: null,
        last_tested_at: null,
        last_test_error_code: null,
        updated_at: now,
      })
      .where('widget_id', '=', widgetId)
      .where('revision', '=', connection.revision)
      .executeTakeFirstOrThrow();
    return 'activated';
  });
}

export async function deletePendingPandaGatewayMtlsCredential(
  database: DatabaseClient,
  widgetId: string,
): Promise<boolean> {
  return database.transaction().execute(async (transaction) => {
    await transaction
      .selectFrom('panda_widget_connections')
      .select('widget_id')
      .where('widget_id', '=', widgetId)
      .forUpdate()
      .executeTakeFirst();
    const row = await transaction
      .deleteFrom('panda_gateway_mtls_credentials')
      .where('widget_id', '=', widgetId)
      .where('state', '=', 'pending')
      .returning('id')
      .executeTakeFirst();
    return Boolean(row);
  });
}

export async function disablePandaGatewayMtls(
  database: DatabaseClient,
  widgetId: string,
  now = new Date(),
): Promise<'disabled' | 'connection_missing'> {
  return database.transaction().execute(async (transaction) => {
    const connection = await transaction
      .selectFrom('panda_widget_connections')
      .select(['widget_id', 'revision'])
      .where('widget_id', '=', widgetId)
      .forUpdate()
      .executeTakeFirst();
    if (!connection) return 'connection_missing';
    await transaction
      .deleteFrom('panda_gateway_mtls_credentials')
      .where('widget_id', '=', widgetId)
      .execute();
    await transaction
      .updateTable('panda_widget_connections')
      .set({
        revision: connection.revision + 1,
        last_test_status: null,
        last_tested_at: null,
        last_test_error_code: null,
        updated_at: now,
      })
      .where('widget_id', '=', widgetId)
      .where('revision', '=', connection.revision)
      .executeTakeFirstOrThrow();
    return 'disabled';
  });
}

export async function deletePandaGatewayMtlsCredentials(
  database: DatabaseExecutor,
  widgetId: string,
): Promise<void> {
  await database
    .deleteFrom('panda_gateway_mtls_credentials')
    .where('widget_id', '=', widgetId)
    .execute();
}

function toCredential(row: PandaGatewayMtlsCredentialRow): PandaGatewayMtlsCredential {
  return {
    id: row.id,
    widgetId: row.widget_id,
    state: row.state,
    encryptedBundle: row.encrypted_bundle,
    caFingerprintSha256: row.ca_fingerprint_sha256,
    clientFingerprintSha256: row.client_fingerprint_sha256,
    notBefore: row.not_before,
    notAfter: row.not_after,
    lastTestStatus: row.last_test_status,
    lastTestedAt: row.last_tested_at,
    lastTestErrorCode: row.last_test_error_code,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    activatedAt: row.activated_at,
  };
}
