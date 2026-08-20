import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  type BinaryLike,
} from 'node:crypto';

import type { PandaMtlsCredentialBundle } from './panda-mtls-certificate.ts';

const ENVELOPE_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const REPLY_TOKEN_BYTES = 32;
const IDENTITY_SECRET_BYTES = 32;

export type PandaConnectionCrypto = {
  decryptClientSecret(envelope: string, widgetId: string, clientId: string): string;
  decryptMtlsCredential(envelope: string, widgetId: string, credentialId: string): PandaMtlsCredentialBundle;
  encryptClientSecret(secret: string, widgetId: string, clientId: string): string;
  encryptMtlsCredential(bundle: PandaMtlsCredentialBundle, widgetId: string, credentialId: string): string;
  decryptIdentitySecret(envelope: string, widgetId: string, issuer: string): string;
  encryptIdentitySecret(secret: string, widgetId: string, issuer: string): string;
  generateIdentitySecret(): string;
  generateReplyToken(): { token: string; hash: string };
  hashReplyToken(token: string): string;
};

export function parsePandaGatewayCredentialsMasterKey(value: string | undefined): Buffer | null {
  if (value === undefined || value.trim() === '') return null;

  let key: Buffer;
  try {
    key = Buffer.from(value.trim(), 'base64url');
  } catch {
    throw new Error('Invalid PANDA_GATEWAY_CREDENTIALS_MASTER_KEY: expected 32 base64url-encoded bytes');
  }

  if (key.length !== 32 || key.toString('base64url') !== value.trim()) {
    throw new Error('Invalid PANDA_GATEWAY_CREDENTIALS_MASTER_KEY: expected 32 base64url-encoded bytes');
  }

  return key;
}

export function createPandaConnectionCrypto(masterKey: Uint8Array): PandaConnectionCrypto {
  const key = Buffer.from(masterKey);
  if (key.length !== 32) throw new Error('Panda Gateway credentials master key must be 32 bytes');

  return {
    encryptClientSecret(secret, widgetId, clientId) {
      return encryptEnvelope(key, secret, clientSecretAad(widgetId, clientId));
    },

    decryptClientSecret(envelope, widgetId, clientId) {
      try {
        return decryptEnvelope(key, envelope, clientSecretAad(widgetId, clientId));
      } catch {
        throw new Error('Unable to decrypt Panda Gateway client secret');
      }
    },

    encryptMtlsCredential(bundle, widgetId, credentialId) {
      return encryptEnvelope(key, JSON.stringify(bundle), mtlsCredentialAad(widgetId, credentialId));
    },

    decryptMtlsCredential(envelope, widgetId, credentialId) {
      try {
        const parsed: unknown = JSON.parse(decryptEnvelope(key, envelope, mtlsCredentialAad(widgetId, credentialId)));
        if (!isPandaMtlsCredentialBundle(parsed)) throw new Error('invalid credential bundle');
        return parsed;
      } catch {
        throw new Error('Unable to decrypt Panda Gateway mTLS credential');
      }
    },

    encryptIdentitySecret(secret, widgetId, issuer) {
      return encryptEnvelope(key, secret, identitySecretAad(widgetId, issuer));
    },

    decryptIdentitySecret(envelope, widgetId, issuer) {
      try {
        return decryptEnvelope(key, envelope, identitySecretAad(widgetId, issuer));
      } catch {
        throw new Error('Unable to decrypt widget identity secret');
      }
    },

    generateIdentitySecret() {
      return `pcwi_${randomBytes(IDENTITY_SECRET_BYTES).toString('base64url')}`;
    },

    generateReplyToken() {
      const token = `pcwr_${randomBytes(REPLY_TOKEN_BYTES).toString('base64url')}`;
      return { token, hash: hashPandaReplyToken(token) };
    },

    hashReplyToken: hashPandaReplyToken,
  };
}

function encryptEnvelope(key: Buffer, plaintext: string, aad: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [ENVELOPE_VERSION, iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.');
}

function decryptEnvelope(key: Buffer, envelope: string, aad: Buffer): string {
  const [version, ivPart, tagPart, ciphertextPart, extra] = envelope.split('.');
  if (version !== ENVELOPE_VERSION || !ivPart || !tagPart || ciphertextPart === undefined || extra !== undefined) {
    throw new Error('invalid encrypted envelope');
  }
  const iv = decodeCanonicalBase64Url(ivPart);
  const tag = decodeCanonicalBase64Url(tagPart);
  const ciphertext = decodeCanonicalBase64Url(ciphertextPart);
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('invalid encrypted envelope');
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function decodeCanonicalBase64Url(value: string): Buffer {
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.toString('base64url') !== value) throw new Error('non-canonical base64url');
  return decoded;
}

function clientSecretAad(widgetId: string, clientId: string): Buffer {
  return Buffer.from(`panda-chat-widget:gateway-secret:v1:${widgetId}:${clientId}`, 'utf8');
}

function mtlsCredentialAad(widgetId: string, credentialId: string): Buffer {
  return Buffer.from(`panda-chat-widget:gateway-mtls:v1:${widgetId}:${credentialId}`, 'utf8');
}

function identitySecretAad(widgetId: string, issuer: string): Buffer {
  return Buffer.from(`panda-chat-widget:identity-secret:v1:${widgetId}:${issuer}`, 'utf8');
}

function isPandaMtlsCredentialBundle(value: unknown): value is PandaMtlsCredentialBundle {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === 3 &&
    isPem(record.caCertificatePem, 'CERTIFICATE') &&
    isPem(record.certificateChainPem, 'CERTIFICATE') &&
    isPem(record.privateKeyPem, 'PRIVATE KEY');
}

function isPem(value: unknown, label: string): value is string {
  const footer = `-----END ${label}-----`;
  return typeof value === 'string' &&
    value.startsWith(`-----BEGIN ${label}-----\n`) &&
    (value.endsWith(footer) || value.endsWith(`${footer}\n`)) &&
    value.length <= 32_768;
}

export function hashPandaReplyToken(token: BinaryLike): string {
  return createHash('sha256').update(token).digest('hex');
}
