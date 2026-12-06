import assert from 'node:assert/strict';
import {
  createPrivateKey,
  createPublicKey,
  verify,
  X509Certificate,
} from 'node:crypto';
import test from 'node:test';

import {
  generatePandaMtlsCredential,
  pandaMtlsBundleFingerprint,
} from './panda-mtls-certificate.ts';
import { createPandaConnectionCrypto } from './panda-connection-crypto.ts';

const NOW = new Date('2026-08-16T12:00:00.000Z');

test('generated Panda mTLS credentials contain a dedicated CA and matching client key', async () => {
  const generated = await generatePandaMtlsCredential({
    credentialId: 'credential-1',
    widgetId: 'widget-1',
    now: NOW,
  });
  const ca = new X509Certificate(generated.bundle.caCertificatePem);
  const client = new X509Certificate(generated.bundle.certificateChainPem);
  const privateKey = createPrivateKey(generated.bundle.privateKeyPem);

  assert.equal(ca.publicKey.asymmetricKeyDetails?.namedCurve, 'secp384r1');
  assert.equal(client.publicKey.asymmetricKeyDetails?.namedCurve, 'secp384r1');
  assert.equal(ca.ca, true);
  assert.equal(client.ca, false);
  assert.equal(client.checkIssued(ca), true);
  assert.equal(client.verify(ca.publicKey), true);
  assert.equal(client.subject, 'CN=Panda Widget widget-1');
  assert.match(client.keyUsage?.join(',') ?? '', /1\.3\.6\.1\.5\.5\.7\.3\.2/);
  assert.equal(createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }), client.publicKey.export({ type: 'spki', format: 'pem' }));
  assert.equal(generated.notBefore.toISOString(), '2026-08-16T11:55:00.000Z');
  assert.equal(generated.notAfter.toISOString(), '2027-08-16T12:00:00.000Z');
  assert.match(generated.caFingerprintSha256, /^[0-9a-f]{64}$/);
  assert.match(generated.clientFingerprintSha256, /^[0-9a-f]{64}$/);
  assert.match(pandaMtlsBundleFingerprint(generated.bundle), /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(generated.bundle).sort(), [
    'caCertificatePem',
    'certificateChainPem',
    'privateKeyPem',
  ]);

  const payload = Buffer.from('panda-mtls-key-match');
  const signature = await import('node:crypto').then(({ sign }) => sign('sha256', payload, privateKey));
  assert.equal(verify('sha256', payload, client.publicKey, signature), true);
});

test('generated Panda mTLS credentials are unique', async () => {
  const first = await generatePandaMtlsCredential({ credentialId: 'credential-1', widgetId: 'widget-1', now: NOW });
  const second = await generatePandaMtlsCredential({ credentialId: 'credential-2', widgetId: 'widget-1', now: NOW });

  assert.notEqual(first.clientFingerprintSha256, second.clientFingerprintSha256);
  assert.notEqual(first.caFingerprintSha256, second.caFingerprintSha256);
  assert.notEqual(pandaMtlsBundleFingerprint(first.bundle), pandaMtlsBundleFingerprint(second.bundle));
});

test('generated Panda mTLS credentials survive encrypted storage', async () => {
  const generated = await generatePandaMtlsCredential({
    credentialId: 'credential-round-trip',
    widgetId: 'widget-round-trip',
    now: NOW,
  });
  const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 7));
  const envelope = crypto.encryptMtlsCredential(
    generated.bundle,
    'widget-round-trip',
    'credential-round-trip',
  );

  assert.equal(generated.bundle.caCertificatePem.endsWith('\n'), true);
  assert.equal(generated.bundle.certificateChainPem.endsWith('\n'), true);
  assert.equal(generated.bundle.privateKeyPem.endsWith('\n'), true);
  assert.deepEqual(
    crypto.decryptMtlsCredential(envelope, 'widget-round-trip', 'credential-round-trip'),
    generated.bundle,
  );
});
