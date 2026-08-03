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
