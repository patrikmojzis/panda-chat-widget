import assert from 'node:assert/strict';
import test from 'node:test';

import { loadDatabaseConfig } from './config.ts';
import { closeDatabase, createDatabase, createPostgresPoolConfig } from './db.ts';

test('createDatabase builds a Kysely client from explicit config without connecting the server', async () => {
  const database = createDatabase(loadDatabaseConfig({}));

  try {
    assert.equal(typeof database.selectFrom, 'function');
    assert.equal(typeof database.destroy, 'function');
  } finally {
    await closeDatabase(database);
  }
});

test('managed PostgreSQL connections verify the configured CA certificate', () => {
  const caCertificate = '-----BEGIN CERTIFICATE-----\nmanaged-ca\n-----END CERTIFICATE-----\n';

  assert.deepEqual(createPostgresPoolConfig({
    url: 'postgresql://user:pass@db.example.test:25060/widget?sslmode=require&application_name=widget',
    caCertificate,
  }), {
    max: 2,
    connectionString: 'postgresql://user:pass@db.example.test:25060/widget?application_name=widget',
    ssl: { ca: caCertificate, rejectUnauthorized: true },
  });
});

test('bound the shared HTTP and delivery pool, including when there is no custom CA', () => {
  assert.equal(createPostgresPoolConfig(loadDatabaseConfig({})).max, 2);
  assert.equal(createPostgresPoolConfig(loadDatabaseConfig({ DATABASE_POOL_MAX: '5' })).max, 5);
  for (const value of ['0', '-1', '1.5', 'many']) {
    assert.throws(() => loadDatabaseConfig({ DATABASE_POOL_MAX: value }), /Invalid DATABASE_POOL_MAX/);
  }
});
