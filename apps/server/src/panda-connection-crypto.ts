import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  type BinaryLike,
} from 'node:crypto';

const ENVELOPE_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const REPLY_TOKEN_BYTES = 32;

export type PandaConnectionCrypto = {
  decryptClientSecret(envelope: string, widgetId: string, clientId: string): string;
  encryptClientSecret(secret: string, widgetId: string, clientId: string): string;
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
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(connectionAad(widgetId, clientId));
      const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();

      return [ENVELOPE_VERSION, iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.');
    },

    decryptClientSecret(envelope, widgetId, clientId) {
      const [version, ivPart, tagPart, ciphertextPart, extra] = envelope.split('.');
      if (version !== ENVELOPE_VERSION || !ivPart || !tagPart || ciphertextPart === undefined || extra !== undefined) {
        throw new Error('Invalid encrypted Panda Gateway client secret envelope');
      }

      try {
        const iv = decodeCanonicalBase64Url(ivPart);
        const tag = decodeCanonicalBase64Url(tagPart);
        const ciphertext = decodeCanonicalBase64Url(ciphertextPart);
        if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('invalid envelope');
        const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
        decipher.setAAD(connectionAad(widgetId, clientId));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      } catch {
        throw new Error('Unable to decrypt Panda Gateway client secret');
      }
    },

    generateReplyToken() {
      const token = `pcwr_${randomBytes(REPLY_TOKEN_BYTES).toString('base64url')}`;
      return { token, hash: hashPandaReplyToken(token) };
    },

    hashReplyToken: hashPandaReplyToken,
  };
}

function decodeCanonicalBase64Url(value: string): Buffer {
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.toString('base64url') !== value) throw new Error('non-canonical base64url');
  return decoded;
}

function connectionAad(widgetId: string, clientId: string): Buffer {
  return Buffer.from(`panda-chat-widget:gateway-secret:v1:${widgetId}:${clientId}`, 'utf8');
}

export function hashPandaReplyToken(token: BinaryLike): string {
  return createHash('sha256').update(token).digest('hex');
}
