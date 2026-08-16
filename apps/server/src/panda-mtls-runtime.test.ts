import assert from 'node:assert/strict';
import test from 'node:test';

import { createPandaConnectionCrypto } from './panda-connection-crypto.ts';
import { PandaGatewayRequestError } from './panda-gateway-client.ts';
import type { PandaGatewayMtlsCredential } from './panda-mtls-credentials.ts';
import { pandaGatewayClientTlsIdentity } from './panda-mtls-runtime.ts';

const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 4));
const bundle = {
  caCertificatePem: '-----BEGIN CERTIFICATE-----\nca\n-----END CERTIFICATE-----\n',
  certificateChainPem: '-----BEGIN CERTIFICATE-----\nclient\n-----END CERTIFICATE-----\n',
  privateKeyPem: '-----BEGIN PRIVATE KEY-----\nprivate\n-----END PRIVATE KEY-----\n',
};

test('active mTLS credentials decrypt to an exact-origin identity', () => {
  const credential = fixture();
  assert.deepEqual(
    pandaGatewayClientTlsIdentity(crypto, credential, 'https://gateway.example.com/prefix', new Date('2026-08-16T12:00:00.000Z')),
    {
      origin: 'https://gateway.example.com',
      certificateChainPem: bundle.certificateChainPem,
      privateKeyPem: bundle.privateKeyPem,
    },
  );
});

test('expired, not-yet-valid, and unreadable mTLS credentials use stable secret-safe diagnostics', () => {
  assert.throws(
    () => pandaGatewayClientTlsIdentity(crypto, fixture(), 'https://gateway.example.com', new Date('2027-08-16T12:00:00.000Z')),
    hasCode('gateway_mtls_expired'),
  );
  assert.throws(
    () => pandaGatewayClientTlsIdentity(crypto, fixture(), 'https://gateway.example.com', new Date('2026-08-16T11:54:59.999Z')),
    hasCode('gateway_mtls_not_yet_valid'),
  );
  const unreadable = { ...fixture(), encryptedBundle: `${fixture().encryptedBundle}tampered` };
  assert.throws(
    () => pandaGatewayClientTlsIdentity(crypto, unreadable, 'https://gateway.example.com', new Date('2026-08-16T12:00:00.000Z')),
    (error) => hasCode('gateway_mtls_decrypt_failed')(error) &&
      error instanceof Error &&
      !error.message.includes('PRIVATE KEY') &&
      !error.message.includes('private'),
  );
});

function fixture(): PandaGatewayMtlsCredential {
  const id = '50000000-0000-4000-8000-000000000001';
  return {
    id,
    widgetId: '40000000-0000-4000-8000-000000000001',
    state: 'active',
    encryptedBundle: crypto.encryptMtlsCredential(bundle, '40000000-0000-4000-8000-000000000001', id),
    caFingerprintSha256: 'a'.repeat(64),
    clientFingerprintSha256: 'b'.repeat(64),
    notBefore: new Date('2026-08-16T11:55:00.000Z'),
    notAfter: new Date('2027-08-16T12:00:00.000Z'),
    lastTestStatus: null,
    lastTestedAt: null,
    lastTestErrorCode: null,
    createdAt: new Date('2026-08-16T12:00:00.000Z'),
    updatedAt: new Date('2026-08-16T12:00:00.000Z'),
    activatedAt: new Date('2026-08-16T12:00:00.000Z'),
  };
}

function hasCode(code: string): (error: unknown) => boolean {
  return (error) => error instanceof PandaGatewayRequestError && error.code === code;
}
