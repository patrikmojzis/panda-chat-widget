import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';

import { createPandaConnectionCrypto } from './panda-connection-crypto.ts';
import { verifyWidgetIdentityToken } from './widget-identity.ts';

const widgetId = '00000000-0000-4000-8000-000000000001';
const issuer = 'urn:metabase:site-uuid';
const publicKey = 'widget_public_key';
const now = new Date('2026-08-16T12:00:00.000Z');
const nowSeconds = Math.floor(now.getTime() / 1_000);
const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 7));
const activeSecret = 'pcwi_active-secret-value';

function provider(overrides: Record<string, unknown> = {}) {
  return {
    widget_id: widgetId,
    issuer,
    active_secret_encrypted: crypto.encryptIdentitySecret(activeSecret, widgetId, issuer),
    previous_secret_encrypted: null,
    previous_secret_valid_until: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  } as never;
}

function claims(overrides: Record<string, unknown> = {}) {
  return {
    iss: issuer,
    aud: publicKey,
    sub: '42',
    name: 'Patrik',
    email: 'patrik@example.com',
    iat: nowSeconds,
    exp: nowSeconds + 300,
    ...overrides,
  };
}

function jwt(secret: string, payload = claims(), header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' }): string {
  const headerPart = Buffer.from(JSON.stringify(header)).toString('base64url');
  const payloadPart = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const input = `${headerPart}.${payloadPart}`;
  const signature = createHmac('sha256', secret).update(input).digest('base64url');
  return `${input}.${signature}`;
}

test('identity JWT accepts one exact five-minute HS256 actor contract', () => {
  assert.deepEqual(verifyWidgetIdentityToken(jwt(activeSecret), provider(), publicKey, crypto, now), {
    status: 'authenticated',
    actor: {
      kind: 'authenticated-user',
      issuer,
      subject: '42',
      displayName: 'Patrik',
      email: 'patrik@example.com',
    },
  });
});

test('identity JWT rejects tampering, wrong algorithm, issuer, audience, and excessive lifetime', () => {
  const valid = jwt(activeSecret);
  const [headerPart, payloadPart, signaturePart] = valid.split('.');
  const tamperedPayload = Buffer.from(JSON.stringify(claims({ sub: '43' }))).toString('base64url');
  const invalidTokens = [
    `${headerPart}.${tamperedPayload}.${signaturePart}`,
    jwt(activeSecret, claims(), { alg: 'HS512', typ: 'JWT' }),
    jwt(activeSecret, claims({ iss: 'urn:metabase:other' })),
    jwt(activeSecret, claims({ aud: 'another-widget' })),
    jwt(activeSecret, claims({ exp: nowSeconds + 301 })),
  ];

  for (const token of invalidTokens) {
    assert.deepEqual(verifyWidgetIdentityToken(token, provider(), publicKey, crypto, now), {
      status: 'error',
      error: 'invalid_token',
    });
  }
});

test('identity JWT distinguishes expiry and accepts the previous secret only during rotation grace', () => {
  assert.deepEqual(
    verifyWidgetIdentityToken(jwt(activeSecret, claims({ iat: nowSeconds - 331, exp: nowSeconds - 31 })), provider(), publicKey, crypto, now),
    { status: 'error', error: 'token_expired' },
  );

  const previousSecret = 'pcwi_previous-secret-value';
  const rotatingProvider = provider({
    active_secret_encrypted: crypto.encryptIdentitySecret('pcwi_new-secret-value', widgetId, issuer),
    previous_secret_encrypted: crypto.encryptIdentitySecret(previousSecret, widgetId, issuer),
    previous_secret_valid_until: new Date(now.getTime() + 60_000),
  });
  assert.equal(verifyWidgetIdentityToken(jwt(previousSecret), rotatingProvider, publicKey, crypto, now).status, 'authenticated');
  assert.deepEqual(
    verifyWidgetIdentityToken(jwt(previousSecret), rotatingProvider, publicKey, crypto, new Date(now.getTime() + 60_001)),
    { status: 'error', error: 'invalid_token' },
  );
});
