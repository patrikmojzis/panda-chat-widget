import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_DATABASE_URL, loadConfig, loadDatabaseConfig } from './config.ts';

function env(values: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return values;
}

test('loadConfig uses local server defaults', () => {
  assert.deepEqual(loadConfig(env({})), {
    listen: {
      host: '127.0.0.1',
      port: 3000,
    },
    logger: true,
    auth: { secureCookies: false },
    pandaGateway: { credentialsMasterKey: null, publicAppOrigin: null },
    publicWriteRateLimit: { maxRequests: 60, windowMs: 60_000 },
    trustProxy: false,
  });
});

test('loadConfig parses server environment overrides', () => {
  assert.deepEqual(loadConfig(env({ HOST: '0.0.0.0', PORT: '8080', SERVER_LOGGER: 'false' })), {
    listen: {
      host: '0.0.0.0',
      port: 8080,
    },
    logger: false,
    auth: { secureCookies: false },
    pandaGateway: { credentialsMasterKey: null, publicAppOrigin: null },
    publicWriteRateLimit: { maxRequests: 60, windowMs: 60_000 },
    trustProxy: false,
  });
});

test('loadConfig trims HOST and PORT values', () => {
  assert.deepEqual(loadConfig(env({ HOST: ' localhost ', PORT: ' 4000 ', SERVER_LOGGER: '1' })), {
    listen: {
      host: 'localhost',
      port: 4000,
    },
    logger: true,
    auth: { secureCookies: false },
    pandaGateway: { credentialsMasterKey: null, publicAppOrigin: null },
    publicWriteRateLimit: { maxRequests: 60, windowMs: 60_000 },
    trustProxy: false,
  });
});

test('loadConfig rejects invalid PORT values', () => {
  for (const port of ['', '0', '65536', '3000.5', '-1', 'abc']) {
    assert.throws(
      () => loadConfig(env({ PORT: port })),
      /Invalid PORT: expected an integer from 1 to 65535/,
    );
  }
});

test('loadConfig rejects blank HOST', () => {
  assert.throws(
    () => loadConfig(env({ HOST: ' ' })),
    /Invalid HOST: expected a non-empty host/,
  );
});


test('loadConfig enables secure auth cookies from env or production NODE_ENV', () => {
  assert.deepEqual(loadConfig(env({ AUTH_COOKIE_SECURE: 'true' })).auth, { secureCookies: true });
  assert.deepEqual(loadConfig(env({ AUTH_COOKIE_SECURE: '0', NODE_ENV: 'production' })).auth, { secureCookies: false });
  assert.deepEqual(loadConfig(env({ NODE_ENV: 'production' })).auth, { secureCookies: true });
});

test('loadConfig rejects invalid AUTH_COOKIE_SECURE values', () => {
  assert.throws(
    () => loadConfig(env({ AUTH_COOKIE_SECURE: 'sometimes' })),
    /Invalid AUTH_COOKIE_SECURE: expected true, false, 1, or 0/,
  );
});

test('loadConfig parses platform Panda Gateway encryption and public origin settings', () => {
  const encodedKey = Buffer.alloc(32, 7).toString('base64url');
  const config = loadConfig(env({
    PANDA_GATEWAY_CREDENTIALS_MASTER_KEY: encodedKey,
    PUBLIC_APP_ORIGIN: ' https://chat.example.com ',
  }));
  assert.deepEqual(config.pandaGateway.credentialsMasterKey, Buffer.alloc(32, 7));
  assert.equal(config.pandaGateway.publicAppOrigin, 'https://chat.example.com');
  assert.equal(loadConfig(env({ DOMAIN: 'chat.example.com' })).pandaGateway.publicAppOrigin, 'https://chat.example.com');
  assert.throws(
    () => loadConfig(env({ PANDA_GATEWAY_CREDENTIALS_MASTER_KEY: 'too-short' })),
    /Invalid PANDA_GATEWAY_CREDENTIALS_MASTER_KEY/,
  );
  assert.throws(
    () => loadConfig(env({ PUBLIC_APP_ORIGIN: 'https:\/\/example.com\/path' })),
    /Invalid PUBLIC_APP_ORIGIN/,
  );
  assert.throws(
    () => loadConfig(env({ NODE_ENV: 'production', PUBLIC_APP_ORIGIN: 'http://chat.example.com' })),
    /Invalid PUBLIC_APP_ORIGIN/,
  );
});

test('loadConfig rejects invalid SERVER_LOGGER values', () => {
  assert.throws(
    () => loadConfig(env({ SERVER_LOGGER: 'sometimes' })),
    /Invalid SERVER_LOGGER: expected true, false, 1, or 0/,
  );
});

test('loadConfig parses public write rate limits and trusted proxy handling', () => {
  const config = loadConfig(env({
    PUBLIC_WRITE_RATE_LIMIT_MAX: '120',
    PUBLIC_WRITE_RATE_LIMIT_WINDOW_MS: '30000',
    TRUST_PROXY: 'true',
  }));

  assert.deepEqual(config.publicWriteRateLimit, { maxRequests: 120, windowMs: 30_000 });
  assert.equal(config.trustProxy, true);
});

test('loadConfig rejects invalid public write rate limits and TRUST_PROXY', () => {
  for (const [name, value] of [
    ['PUBLIC_WRITE_RATE_LIMIT_MAX', '0'],
    ['PUBLIC_WRITE_RATE_LIMIT_WINDOW_MS', '1.5'],
  ] as const) {
    assert.throws(
      () => loadConfig(env({ [name]: value })),
      new RegExp(`Invalid ${name}: expected a positive integer`),
    );
  }

  assert.throws(
    () => loadConfig(env({ TRUST_PROXY: 'maybe' })),
    /Invalid TRUST_PROXY: expected true, false, 1, or 0/,
  );
});

test('loadDatabaseConfig uses the local Postgres default', () => {
  assert.deepEqual(loadDatabaseConfig(env({})), {
    poolMax: 2,
    url: DEFAULT_DATABASE_URL,
    caCertificate: null,
  });
});

test('loadDatabaseConfig parses DATABASE_URL overrides', () => {
  assert.deepEqual(loadDatabaseConfig(env({ DATABASE_URL: ' postgresql://user:pass@db.example.test:5432/widget ' })), {
    poolMax: 2,
    url: 'postgresql://user:pass@db.example.test:5432/widget',
    caCertificate: null,
  });
});

test('loadDatabaseConfig accepts postgres URL aliases', () => {
  assert.deepEqual(loadDatabaseConfig(env({ DATABASE_URL: 'postgres://user:pass@localhost:5432/widget' })), {
    poolMax: 2,
    url: 'postgres://user:pass@localhost:5432/widget',
    caCertificate: null,
  });
});

test('loadDatabaseConfig accepts a managed PostgreSQL CA certificate', () => {
  const certificate = '-----BEGIN CERTIFICATE-----\nmanaged-ca\n-----END CERTIFICATE-----';

  assert.deepEqual(loadDatabaseConfig(env({ DATABASE_CA_CERT: `\n${certificate}\n` })), {
    poolMax: 2,
    url: DEFAULT_DATABASE_URL,
    caCertificate: `${certificate}\n`,
  });
});

test('loadDatabaseConfig rejects malformed database CA certificates', () => {
  for (const certificate of ['', 'not a certificate', '-----BEGIN CERTIFICATE-----']) {
    assert.throws(
      () => loadDatabaseConfig(env({ DATABASE_CA_CERT: certificate })),
      /Invalid DATABASE_CA_CERT: expected a PEM certificate/,
    );
  }
});

test('loadDatabaseConfig rejects invalid DATABASE_URL values', () => {
  for (const databaseUrl of ['', ' ', 'not a url', 'http://localhost:5432/widget']) {
    assert.throws(
      () => loadDatabaseConfig(env({ DATABASE_URL: databaseUrl })),
      /Invalid DATABASE_URL: expected a postgres:\/\/ or postgresql:\/\/ URL/,
    );
  }
});
