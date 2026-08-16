import 'reflect-metadata';

import {
  createHash,
  randomBytes,
  webcrypto,
  X509Certificate as NodeX509Certificate,
} from 'node:crypto';

import {
  AuthorityKeyIdentifierExtension,
  BasicConstraintsExtension,
  cryptoProvider,
  ExtendedKeyUsage,
  ExtendedKeyUsageExtension,
  KeyUsageFlags,
  KeyUsagesExtension,
  SubjectKeyIdentifierExtension,
  X509CertificateGenerator,
} from '@peculiar/x509';

const CERTIFICATE_VALIDITY_MS = 365 * 24 * 60 * 60 * 1_000;
const CLOCK_SKEW_MS = 5 * 60 * 1_000;
const ECDSA_ALGORITHM = Object.freeze({ name: 'ECDSA', namedCurve: 'P-256' });
const ECDSA_SIGNING_ALGORITHM = Object.freeze({ name: 'ECDSA', hash: 'SHA-256' });

cryptoProvider.set(webcrypto as never);

export type PandaMtlsCredentialBundle = {
  caCertificatePem: string;
  certificateChainPem: string;
  privateKeyPem: string;
};

export type GeneratedPandaMtlsCredential = {
  bundle: PandaMtlsCredentialBundle;
  caFingerprintSha256: string;
  clientFingerprintSha256: string;
  notBefore: Date;
  notAfter: Date;
};

export type PandaMtlsCertificateIssuer = {
  generate(input: { credentialId: string; widgetId: string; now?: Date }): Promise<GeneratedPandaMtlsCredential>;
};

export function createPandaMtlsCertificateIssuer(): PandaMtlsCertificateIssuer {
  return { generate: generatePandaMtlsCredential };
}

export async function generatePandaMtlsCredential(input: {
  credentialId: string;
  widgetId: string;
  now?: Date;
}): Promise<GeneratedPandaMtlsCredential> {
  const now = input.now ?? new Date();
  const notBefore = new Date(now.getTime() - CLOCK_SKEW_MS);
  const notAfter = new Date(now.getTime() + CERTIFICATE_VALIDITY_MS);
  const caKeys = await webcrypto.subtle.generateKey(ECDSA_ALGORITHM, false, ['sign', 'verify']);
  const clientKeys = await webcrypto.subtle.generateKey(ECDSA_ALGORITHM, true, ['sign', 'verify']);
  const caName = `CN=Panda Widget mTLS CA ${input.credentialId}`;

  const caCertificate = await X509CertificateGenerator.createSelfSigned({
    serialNumber: randomSerialNumber(),
    name: caName,
    notBefore,
    notAfter,
    signingAlgorithm: ECDSA_SIGNING_ALGORITHM,
    keys: caKeys,
    extensions: [
      new BasicConstraintsExtension(true, 0, true),
      new KeyUsagesExtension(KeyUsageFlags.keyCertSign | KeyUsageFlags.cRLSign, true),
      await SubjectKeyIdentifierExtension.create(caKeys.publicKey),
    ],
  });

  const clientCertificate = await X509CertificateGenerator.create({
    serialNumber: randomSerialNumber(),
    subject: `CN=Panda Widget ${input.widgetId}`,
    issuer: caName,
    notBefore,
    notAfter,
    signingAlgorithm: ECDSA_SIGNING_ALGORITHM,
    publicKey: clientKeys.publicKey,
    signingKey: caKeys.privateKey,
    extensions: [
      new BasicConstraintsExtension(false, undefined, true),
      new KeyUsagesExtension(KeyUsageFlags.digitalSignature, true),
      new ExtendedKeyUsageExtension([ExtendedKeyUsage.clientAuth], true),
      await SubjectKeyIdentifierExtension.create(clientKeys.publicKey),
      await AuthorityKeyIdentifierExtension.create(caKeys.publicKey),
    ],
  });

  const caCertificatePem = normalizePem(caCertificate.toString('pem'));
  const certificateChainPem = normalizePem(clientCertificate.toString('pem'));
  const privateKeyPem = toPem(
    'PRIVATE KEY',
    Buffer.from(await webcrypto.subtle.exportKey('pkcs8', clientKeys.privateKey)),
  );
  const caNodeCertificate = new NodeX509Certificate(caCertificatePem);
  const clientNodeCertificate = new NodeX509Certificate(certificateChainPem);

  return {
    bundle: { caCertificatePem, certificateChainPem, privateKeyPem },
    caFingerprintSha256: normalizeFingerprint(caNodeCertificate.fingerprint256),
    clientFingerprintSha256: normalizeFingerprint(clientNodeCertificate.fingerprint256),
    notBefore,
    notAfter,
  };
}

export function pandaMtlsBundleFingerprint(bundle: PandaMtlsCredentialBundle): string {
  return createHash('sha256')
    .update(bundle.caCertificatePem)
    .update('\0')
    .update(bundle.certificateChainPem)
    .update('\0')
    .update(bundle.privateKeyPem)
    .digest('hex');
}

function randomSerialNumber(): string {
  const serial = randomBytes(16);
  serial[0] = (serial[0] ?? 0) & 0x7f;
  if (serial.every((byte) => byte === 0)) serial[serial.length - 1] = 1;
  return serial.toString('hex');
}

function normalizeFingerprint(value: string): string {
  return value.replaceAll(':', '').toLowerCase();
}

function toPem(label: string, der: Buffer): string {
  const body = der.toString('base64').match(/.{1,64}/g)?.join('\n') ?? '';
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
}

function normalizePem(value: string): string {
  return `${value.replace(/\n+$/, '')}\n`;
}
