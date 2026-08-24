import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../../../', import.meta.url);

test('production container runs compiled Node 24 artifacts as an unprivileged user', async () => {
  const dockerfile = await readFile(new URL('Dockerfile', root), 'utf8');

  assert.match(dockerfile, /FROM node:24-alpine AS runtime/);
  assert.match(dockerfile, /USER widget/);
  assert.match(dockerfile, /CMD \["node", "dist\/main\.js"\]/);
  assert.match(dockerfile, /pnpm build/);
});

test('production compose gates app and TLS proxy on migration and readiness', async () => {
  const compose = await readFile(new URL('compose.production.yaml', root), 'utf8');
  const caddyfile = await readFile(new URL('deploy/Caddyfile', root), 'utf8');

  assert.match(compose, /service_completed_successfully/);
  assert.match(compose, /\/readyz/);
  assert.match(compose, /TRUST_PROXY: "true"/);
  assert.doesNotMatch(compose, /5432:5432/);
  assert.match(caddyfile, /reverse_proxy app:3000/);
});

test('production example keeps secrets out of compose and documents explicit operations', async () => {
  const example = await readFile(new URL('.env.production.example', root), 'utf8');
  const deployment = await readFile(new URL('docs/deployment.md', root), 'utf8');

  assert.match(example, /POSTGRES_PASSWORD=replace-/);
  assert.match(example, /PANDA_GATEWAY_CREDENTIALS_MASTER_KEY=replace-/);
  assert.match(deployment, /Back up PostgreSQL/);
  assert.match(deployment, /\/healthz/);
  assert.match(deployment, /\/readyz/);
  assert.match(deployment, /shutdown stops the worker/);
  assert.match(deployment, /api\/integrations\/panda\/v1\/replies/);
  assert.match(deployment, /CHAT_WIDGET_REPLY_API_TOKEN/);
  assert.match(deployment, /PANDA_GATEWAY_CREDENTIALS_MASTER_KEY/);
  assert.match(deployment, /panda-widget reply/);
  assert.match(deployment, /panda-widget progress/);
  assert.match(deployment, /CLI `0\.2\.0`/);
  assert.match(deployment, /Migrating `0014` down keeps message bodies but discards their progress kind and reply correlation/);
});
