import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createPandaConnectionCrypto,
  parsePandaGatewayCredentialsMasterKey,
} from './panda-connection-crypto.ts';

test('Panda Gateway secrets are encrypted with widget and client-bound authentication', () => {
  const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 9));
  const envelope = crypto.encryptClientSecret('super-secret', 'widget-1', 'client-1');

  assert.equal(crypto.decryptClientSecret(envelope, 'widget-1', 'client-1'), 'super-secret');
  assert.throws(() => crypto.decryptClientSecret(envelope, 'widget-2', 'client-1'), /Unable to decrypt/);
  assert.throws(() => crypto.decryptClientSecret(envelope, 'widget-1', 'client-2'), /Unable to decrypt/);
  assert.throws(() => crypto.decryptClientSecret(`${envelope}x`, 'widget-1', 'client-1'), /Unable to decrypt/);
  assert.doesNotMatch(envelope, /super-secret/);
});

test('Panda Gateway mTLS bundles are encrypted with purpose, widget, and credential binding', () => {
  const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 5));
  const bundle = {
    caCertificatePem: '-----BEGIN CERTIFICATE-----\nY2E=\n-----END CERTIFICATE-----\n',
    certificateChainPem: '-----BEGIN CERTIFICATE-----\nbGVhZg==\n-----END CERTIFICATE-----\n',
    privateKeyPem: '-----BEGIN PRIVATE KEY-----\na2V5\n-----END PRIVATE KEY-----\n',
  };
  const envelope = crypto.encryptMtlsCredential(bundle, 'widget-1', 'credential-1');

  assert.deepEqual(crypto.decryptMtlsCredential(envelope, 'widget-1', 'credential-1'), bundle);
  assert.equal(envelope.includes('PRIVATE KEY'), false);
  assert.throws(
    () => crypto.decryptMtlsCredential(envelope, 'widget-2', 'credential-1'),
    /Unable to decrypt Panda Gateway mTLS credential/,
  );
  assert.throws(
    () => crypto.decryptMtlsCredential(envelope, 'widget-1', 'credential-2'),
    /Unable to decrypt Panda Gateway mTLS credential/,
  );
  assert.throws(
    () => crypto.decryptClientSecret(envelope, 'widget-1', 'credential-1'),
    /Unable to decrypt Panda Gateway client secret/,
  );
  assert.throws(
    () => crypto.decryptMtlsCredential(`${envelope}x`, 'widget-1', 'credential-1'),
    /Unable to decrypt Panda Gateway mTLS credential/,
  );
  assert.throws(
    () => crypto.decryptMtlsCredential('v1.not-an-envelope', 'widget-1', 'credential-1'),
    /Unable to decrypt Panda Gateway mTLS credential/,
  );
  const malformed = crypto.encryptMtlsCredential({
    ...bundle,
    privateKeyPem: 'definitely-not-a-private-key',
  }, 'widget-1', 'credential-malformed');
  assert.throws(
    () => crypto.decryptMtlsCredential(malformed, 'widget-1', 'credential-malformed'),
    (error) => error instanceof Error &&
      error.message === 'Unable to decrypt Panda Gateway mTLS credential' &&
      !error.message.includes('definitely-not-a-private-key'),
  );
});

test('stored mTLS certificates without a final newline remain decryptable', () => {
  const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 6));
  const bundle = {
    caCertificatePem: '-----BEGIN CERTIFICATE-----\nY2E=\n-----END CERTIFICATE-----',
    certificateChainPem: '-----BEGIN CERTIFICATE-----\nbGVhZg==\n-----END CERTIFICATE-----',
    privateKeyPem: '-----BEGIN PRIVATE KEY-----\na2V5\n-----END PRIVATE KEY-----\n',
  };
  const envelope = crypto.encryptMtlsCredential(bundle, 'widget-existing', 'credential-existing');

  assert.deepEqual(
    crypto.decryptMtlsCredential(envelope, 'widget-existing', 'credential-existing'),
    bundle,
  );
});

test('per-widget reply tokens are random, prefixed, and represented by stable hashes', () => {
  const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 3));
  const first = crypto.generateReplyToken();
  const second = crypto.generateReplyToken();

  assert.match(first.token, /^pcwr_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first.token, second.token);
  assert.equal(first.hash, crypto.hashReplyToken(first.token));
  assert.doesNotMatch(first.hash, /pcwr_/);
});

test('Panda Gateway master keys must be exactly 32 canonical base64url bytes', () => {
  const encoded = Buffer.alloc(32, 5).toString('base64url');
  assert.deepEqual(parsePandaGatewayCredentialsMasterKey(encoded), Buffer.alloc(32, 5));
  assert.equal(parsePandaGatewayCredentialsMasterKey(undefined), null);
  assert.throws(() => parsePandaGatewayCredentialsMasterKey('abc'), /expected 32 base64url-encoded bytes/);
  assert.throws(() => parsePandaGatewayCredentialsMasterKey(`${encoded}=`), /expected 32 base64url-encoded bytes/);
});
