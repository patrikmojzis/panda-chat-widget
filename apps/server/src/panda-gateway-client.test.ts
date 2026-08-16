import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertPublicResolvedAddresses,
  createPinnedLookup,
  createPandaGatewayClient,
  isPublicAddress,
  PandaGatewayRequestError,
  resolvePublicAddresses,
} from './panda-gateway-client.ts';
import { appendPandaGatewayPath, normalizePandaGatewayBaseUrl } from './panda-gateway-url.ts';

test('Gateway base URLs require public HTTPS shape and preserve path prefixes', () => {
  assert.deepEqual(normalizePandaGatewayBaseUrl(' https://panda.example.com/gateway/ '), {
    valid: true,
    baseUrl: 'https://panda.example.com/gateway',
  });
  assert.equal(appendPandaGatewayPath('https://panda.example.com/gateway', '/oauth/token').href, 'https://panda.example.com/gateway/oauth/token');

  for (const value of [
    'http://panda.example.com',
    'https://user:secret@panda.example.com',
    'https://panda.example.com?x=1',
    'https://panda.example.com#fragment',
    'not-a-url',
  ]) {
    assert.deepEqual(normalizePandaGatewayBaseUrl(value), { valid: false, reason: 'invalid_gateway_base_url' });
  }
});

test('Gateway address validation rejects private, metadata, reserved, mixed, and IPv6 local destinations', async () => {
  for (const address of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '192.0.2.1', '::1', 'fd00::1', 'fe80::1', '2001:db8::1']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
  assert.throws(
    () => assertPublicResolvedAddresses([{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }]),
    (error) => error instanceof PandaGatewayRequestError && error.code === 'gateway_private_address',
  );
  await assert.rejects(
    () => resolvePublicAddresses('127.0.0.1'),
    (error) => error instanceof PandaGatewayRequestError && error.code === 'gateway_private_address',
  );
  await assert.rejects(
    () => resolvePublicAddresses('[::1]'),
    (error) => error instanceof PandaGatewayRequestError && error.code === 'gateway_private_address',
  );
});

test('Gateway DNS pinning supports Node single and all-address lookup contracts', async () => {
  const lookup = createPinnedLookup({ address: '8.8.8.8', family: 4 });
  const invoke = (all: boolean) => new Promise<{ address: string | object[]; family: number | undefined }>((resolve, reject) => {
    lookup('panda.example.com', { all }, (error, address, family) => {
      if (error) reject(error);
      else resolve({ address, family });
    });
  });

  assert.deepEqual(await invoke(false), { address: '8.8.8.8', family: 4 });
  assert.deepEqual(await invoke(true), { address: [{ address: '8.8.8.8', family: 4 }], family: undefined });
});

test('Gateway client sends exact OAuth, mTLS, and wake event contracts', async () => {
  const requests: Array<{ url: URL; headers: Record<string, string>; body: string; clientTls: unknown }> = [];
  const client = createPandaGatewayClient({
    request: async (input) => {
      requests.push({ url: input.url, headers: input.headers, body: input.body, clientTls: input.clientTls });
      return requests.length === 1
        ? { statusCode: 200, headers: {}, body: { access_token: 'access-1', token_type: 'Bearer', expires_in: 900 } }
        : { statusCode: 202, headers: {}, body: { ok: true, accepted: true, eventId: 'event-1', delivery: 'wake' } };
    },
  });

  const token = await client.acquireAccessToken({
    gatewayBaseUrl: 'https://panda.example.com/gateway',
    clientId: 'widget-client',
    clientSecret: 'widget-secret',
    clientTls: {
      origin: 'https://panda.example.com',
      certificateChainPem: 'client certificate',
      privateKeyPem: 'private key',
    },
  });
  const sent = await client.sendEvent(
    {
      gatewayBaseUrl: 'https://panda.example.com/gateway',
      clientTls: {
        origin: 'https://panda.example.com',
        certificateChainPem: 'client certificate',
        privateKeyPem: 'private key',
      },
    },
    token.accessToken,
    {
      type: 'chat.widget.message',
      delivery: 'wake',
      occurredAt: '2026-08-02T10:00:00.000Z',
      text: '{"version":1}',
      idempotencyKey: 'panda-chat-widget-v1:intent-1',
    },
  );

  assert.deepEqual(token, { accessToken: 'access-1', expiresIn: 900 });
  assert.deepEqual(sent, { eventId: 'event-1', replayed: false });
  assert.equal(requests[0]?.url.href, 'https://panda.example.com/gateway/oauth/token');
  assert.deepEqual(requests[0]?.clientTls, {
    origin: 'https://panda.example.com',
    certificateChainPem: 'client certificate',
    privateKeyPem: 'private key',
  });
  assert.match(requests[0]?.body ?? '', /grant_type=client_credentials/);
  assert.equal(requests[1]?.url.href, 'https://panda.example.com/gateway/v1/events');
  assert.deepEqual(requests[1]?.clientTls, requests[0]?.clientTls);
  assert.equal(requests[1]?.headers.authorization, 'Bearer access-1');
  assert.equal(requests[1]?.headers['idempotency-key'], 'panda-chat-widget-v1:intent-1');
  assert.deepEqual(JSON.parse(requests[1]?.body ?? '{}'), {
    type: 'chat.widget.message',
    delivery: 'wake',
    occurredAt: '2026-08-02T10:00:00.000Z',
    text: '{"version":1}',
  });
});

test('Gateway clients reject redirects and revalidate DNS on every request', async () => {
  const redirecting = createPandaGatewayClient({
    request: async () => ({ statusCode: 302, headers: { location: 'http://169.254.169.254/' }, body: null }),
  });
  await assert.rejects(
    () => redirecting.acquireAccessToken({ gatewayBaseUrl: 'https://panda.example.com', clientId: 'client', clientSecret: 'secret' }),
    (error) => error instanceof PandaGatewayRequestError && error.statusCode === 302,
  );

  let resolution = 0;
  const rebinding = createPandaGatewayClient({
    resolve: async () => {
      resolution += 1;
      return assertPublicResolvedAddresses(resolution === 1
        ? [{ address: '8.8.8.8', family: 4 }]
        : [{ address: '127.0.0.1', family: 4 }]);
    },
    request: async (input) => {
      await input.resolve(input.url.hostname);
      return { statusCode: 200, headers: {}, body: { access_token: 'token', token_type: 'Bearer', expires_in: 60 } };
    },
  });
  const credentials = { gatewayBaseUrl: 'https://panda.example.com', clientId: 'client', clientSecret: 'secret' };
  await rebinding.acquireAccessToken(credentials);
  await assert.rejects(
    () => rebinding.acquireAccessToken(credentials),
    (error) => error instanceof PandaGatewayRequestError && error.code === 'gateway_private_address',
  );
  assert.equal(resolution, 2);
});

test('Gateway client never forwards an mTLS identity outside its exact origin', async () => {
  let requests = 0;
  const client = createPandaGatewayClient({
    request: async () => {
      requests += 1;
      return { statusCode: 200, headers: {}, body: { access_token: 'token', token_type: 'Bearer', expires_in: 60 } };
    },
  });
  await assert.rejects(
    () => client.acquireAccessToken({
      gatewayBaseUrl: 'https://panda.example.com/gateway',
      clientId: 'client',
      clientSecret: 'secret',
      clientTls: {
        origin: 'https://other.example.com',
        certificateChainPem: 'client certificate',
        privateKeyPem: 'private key',
      },
    }),
    (error) => error instanceof PandaGatewayRequestError && error.code === 'gateway_mtls_origin_mismatch',
  );
  assert.equal(requests, 0);
});

test('Gateway event idempotent replays and policy downgrades remain successful deliveries', async () => {
  const client = createPandaGatewayClient({
    request: async () => ({
      statusCode: 200,
      headers: {},
      body: { ok: true, accepted: true, eventId: 'event-existing', delivery: 'queue' },
    }),
  });
  const result = await client.sendEvent(
    { gatewayBaseUrl: 'https://panda.example.com' },
    'access-token',
    {
      type: 'chat.widget.message',
      delivery: 'wake',
      occurredAt: '2026-08-02T10:00:00.000Z',
      text: '{}',
      idempotencyKey: 'panda-chat-widget-v1:intent-1',
    },
  );
  assert.deepEqual(result, { eventId: 'event-existing', replayed: true });
});
