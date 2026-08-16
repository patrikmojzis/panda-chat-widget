import 'reflect-metadata';

import assert from 'node:assert/strict';
import { randomBytes, webcrypto } from 'node:crypto';
import { createServer, request as httpsRequest } from 'node:https';
import test from 'node:test';

import {
  BasicConstraintsExtension,
  ExtendedKeyUsage,
  ExtendedKeyUsageExtension,
  KeyUsageFlags,
  KeyUsagesExtension,
  SubjectAlternativeNameExtension,
  X509CertificateGenerator,
} from '@peculiar/x509';

import {
  generatePandaMtlsCredential,
  type PandaMtlsCredentialBundle,
} from './panda-mtls-certificate.ts';

const ECDSA_ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SIGNING_ALGORITHM = { name: 'ECDSA', hash: 'SHA-256' } as const;

test('local HTTPS proxy requires the generated client identity', async () => {
  const serverIdentity = await generateServerIdentity();
  const trusted = await generatePandaMtlsCredential({ credentialId: 'trusted', widgetId: 'widget-1' });
  const wrong = await generatePandaMtlsCredential({ credentialId: 'wrong', widgetId: 'widget-1' });
  const proxy = await startProxy(serverIdentity, trusted.bundle.caCertificatePem, true);

  try {
    assert.equal(await probe(proxy.port, serverIdentity.caCertificatePem, trusted.bundle), 200);
    await assert.rejects(() => probe(proxy.port, serverIdentity.caCertificatePem), isTlsRejection);
    await assert.rejects(() => probe(proxy.port, serverIdentity.caCertificatePem, wrong.bundle), isTlsRejection);
  } finally {
    await proxy.close();
  }
});

test('local HTTPS proxy rejects an expired client identity', async () => {
  const serverIdentity = await generateServerIdentity();
  const expired = await generatePandaMtlsCredential({
    credentialId: 'expired',
    widgetId: 'widget-1',
    now: new Date(Date.now() - 366 * 24 * 60 * 60 * 1_000),
  });
  const proxy = await startProxy(serverIdentity, expired.bundle.caCertificatePem, true);

  try {
    await assert.rejects(() => probe(proxy.port, serverIdentity.caCertificatePem, expired.bundle), isTlsRejection);
  } finally {
    await proxy.close();
  }
});

test('control probe detects a proxy that does not enforce client certificates', async () => {
  const serverIdentity = await generateServerIdentity();
  const client = await generatePandaMtlsCredential({ credentialId: 'client', widgetId: 'widget-1' });
  const proxy = await startProxy(serverIdentity, client.bundle.caCertificatePem, false);

  try {
    assert.equal(await probe(proxy.port, serverIdentity.caCertificatePem, client.bundle), 200);
    assert.equal(await probe(proxy.port, serverIdentity.caCertificatePem), 200);
  } finally {
    await proxy.close();
  }
});

async function startProxy(
  serverIdentity: Awaited<ReturnType<typeof generateServerIdentity>>,
  trustedClientCaPem: string,
  enforceClientCertificate: boolean,
): Promise<{ port: number; close(): Promise<void> }> {
  const server = createServer({
    ca: trustedClientCaPem,
    cert: serverIdentity.certificatePem,
    key: serverIdentity.privateKeyPem,
    requestCert: enforceClientCertificate,
    rejectUnauthorized: enforceClientCertificate,
  }, (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"ok":true}');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    port: address.port,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

function probe(port: number, serverCaPem: string, client?: PandaMtlsCredentialBundle): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = httpsRequest({
      ca: serverCaPem,
      ...(client ? { cert: client.certificateChainPem, key: client.privateKeyPem } : {}),
      hostname: '127.0.0.1',
      method: 'POST',
      path: '/oauth/token',
      port,
      rejectUnauthorized: true,
      servername: 'localhost',
    }, (response) => {
      response.resume();
      response.once('end', () => resolve(response.statusCode ?? 0));
    });
    request.once('error', reject);
    request.end();
  });
}

function isTlsRejection(error: unknown): boolean {
  return error instanceof Error && /(?:certificate|socket|tls|alert)/i.test(error.message);
}

async function generateServerIdentity(): Promise<{
  caCertificatePem: string;
  certificatePem: string;
  privateKeyPem: string;
}> {
  const now = new Date();
  const caKeys = await webcrypto.subtle.generateKey(ECDSA_ALGORITHM, true, ['sign', 'verify']);
  const serverKeys = await webcrypto.subtle.generateKey(ECDSA_ALGORITHM, true, ['sign', 'verify']);
  const caName = 'CN=Panda Widget test server CA';
  const ca = await X509CertificateGenerator.createSelfSigned({
    keys: caKeys,
    name: caName,
    notAfter: new Date(now.getTime() + 24 * 60 * 60 * 1_000),
    notBefore: new Date(now.getTime() - 60_000),
    serialNumber: randomBytes(16).toString('hex'),
    signingAlgorithm: ECDSA_SIGNING_ALGORITHM,
    extensions: [
      new BasicConstraintsExtension(true, 0, true),
      new KeyUsagesExtension(KeyUsageFlags.keyCertSign | KeyUsageFlags.cRLSign, true),
    ],
  });
  const certificate = await X509CertificateGenerator.create({
    issuer: caName,
    notAfter: new Date(now.getTime() + 24 * 60 * 60 * 1_000),
    notBefore: new Date(now.getTime() - 60_000),
    publicKey: serverKeys.publicKey,
    serialNumber: randomBytes(16).toString('hex'),
    signingAlgorithm: ECDSA_SIGNING_ALGORITHM,
    signingKey: caKeys.privateKey,
    subject: 'CN=localhost',
    extensions: [
      new BasicConstraintsExtension(false, undefined, true),
      new KeyUsagesExtension(KeyUsageFlags.digitalSignature, true),
      new ExtendedKeyUsageExtension([ExtendedKeyUsage.serverAuth], true),
      new SubjectAlternativeNameExtension([{ type: 'dns', value: 'localhost' }]),
    ],
  });
  return {
    caCertificatePem: ca.toString('pem'),
    certificatePem: certificate.toString('pem'),
    privateKeyPem: toPrivateKeyPem(Buffer.from(await webcrypto.subtle.exportKey('pkcs8', serverKeys.privateKey))),
  };
}

function toPrivateKeyPem(value: Buffer): string {
  const body = value.toString('base64').match(/.{1,64}/g)?.join('\n') ?? '';
  return `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`;
}
