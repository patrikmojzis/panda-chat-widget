import assert from 'node:assert/strict';
import test from 'node:test';

import Fastify from 'fastify';

import { buildApp } from './app.ts';
import { registerHealthRoutes } from './health.ts';

test('GET /healthz returns a minimal ok response', async () => {
  const app = buildApp();

  try {
    const response = await app.inject({ method: 'GET', url: '/healthz' });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { ok: true });
  } finally {
    await app.close();
  }
});

test('GET /readyz fails closed when no database is configured', async () => {
  const app = buildApp();

  try {
    const response = await app.inject({ method: 'GET', url: '/readyz' });

    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), { ok: false, reason: 'database_unavailable' });
  } finally {
    await app.close();
  }
});

test('GET /readyz reports database readiness and masks failures', async () => {
  for (const testCase of [
    { name: 'ready', checkDatabase: async () => undefined, statusCode: 200, body: { ok: true } },
    {
      name: 'unavailable',
      checkDatabase: async () => { throw new Error('secret database failure'); },
      statusCode: 503,
      body: { ok: false, reason: 'database_unavailable' },
    },
  ]) {
    const app = Fastify();
    registerHealthRoutes(app, { checkDatabase: testCase.checkDatabase });

    try {
      const response = await app.inject({ method: 'GET', url: '/readyz' });

      assert.equal(response.statusCode, testCase.statusCode, testCase.name);
      assert.deepEqual(response.json(), testCase.body, testCase.name);
      assert.doesNotMatch(response.body, /secret database failure/, testCase.name);
    } finally {
      await app.close();
    }
  }
});

test('GET /readyz bounds a stuck database check', async () => {
  const app = Fastify();
  registerHealthRoutes(app, {
    checkDatabase: () => new Promise(() => undefined),
    readinessTimeoutMs: 5,
  });

  try {
    const response = await app.inject({ method: 'GET', url: '/readyz' });
    assert.equal(response.statusCode, 503);
  } finally {
    await app.close();
  }
});
