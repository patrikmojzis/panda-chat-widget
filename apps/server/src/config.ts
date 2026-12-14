import type { ListenOptions } from './listen.ts';
import { parsePandaGatewayCredentialsMasterKey } from './panda-connection-crypto.ts';

export type DatabaseConfig = {
  url: string;
  caCertificate: string | null;
  poolMax?: number;
};

export type AuthConfig = {
  secureCookies: boolean;
};

export type PublicWriteRateLimitConfig = {
  maxRequests: number;
  windowMs: number;
};

export type PandaGatewayConfig = {
  credentialsMasterKey: Buffer | null;
  publicAppOrigin: string | null;
};

export type ServerConfig = {
  listen: ListenOptions;
  logger: boolean;
  auth: AuthConfig;
  pandaGateway: PandaGatewayConfig;
  publicWriteRateLimit: PublicWriteRateLimitConfig;
  trustProxy: boolean;
};

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3000;
const DEFAULT_LOGGER = true;
const DEFAULT_PUBLIC_WRITE_RATE_LIMIT_MAX = 60;
const DEFAULT_PUBLIC_WRITE_RATE_LIMIT_WINDOW_MS = 60_000;
export const DEFAULT_DATABASE_POOL_MAX = 2;
export const DEFAULT_DATABASE_URL = 'postgresql://panda_chat_widget:panda_chat_widget@127.0.0.1:5432/panda_chat_widget';

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    listen: {
      host: parseHost(env.HOST),
      port: parsePort(env.PORT),
    },
    logger: parseServerLogger(env.SERVER_LOGGER),
    auth: {
      secureCookies: parseAuthCookieSecure(env.AUTH_COOKIE_SECURE, env.NODE_ENV),
    },
    pandaGateway: {
      credentialsMasterKey: parsePandaGatewayCredentialsMasterKey(env.PANDA_GATEWAY_CREDENTIALS_MASTER_KEY),
      publicAppOrigin: parsePublicAppOrigin(env.PUBLIC_APP_ORIGIN, env.DOMAIN, env.NODE_ENV),
    },
    publicWriteRateLimit: {
      maxRequests: parsePositiveInteger(
        env.PUBLIC_WRITE_RATE_LIMIT_MAX,
        'PUBLIC_WRITE_RATE_LIMIT_MAX',
        DEFAULT_PUBLIC_WRITE_RATE_LIMIT_MAX,
      ),
      windowMs: parsePositiveInteger(
        env.PUBLIC_WRITE_RATE_LIMIT_WINDOW_MS,
        'PUBLIC_WRITE_RATE_LIMIT_WINDOW_MS',
        DEFAULT_PUBLIC_WRITE_RATE_LIMIT_WINDOW_MS,
      ),
    },
    trustProxy: parseBoolean(env.TRUST_PROXY, 'TRUST_PROXY', false),
  };
}

export function loadDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  return {
    url: parseDatabaseUrl(env.DATABASE_URL),
    caCertificate: parseDatabaseCaCertificate(env.DATABASE_CA_CERT),
    poolMax: parsePositiveInteger(env.DATABASE_POOL_MAX, 'DATABASE_POOL_MAX', DEFAULT_DATABASE_POOL_MAX),
  };
}

function parseDatabaseCaCertificate(value: string | undefined): string | null {
  if (value === undefined) return null;

  const certificate = value.trim();
  if (
    !certificate.startsWith('-----BEGIN CERTIFICATE-----') ||
    !certificate.endsWith('-----END CERTIFICATE-----')
  ) {
    throw new Error('Invalid DATABASE_CA_CERT: expected a PEM certificate');
  }

  return `${certificate}\n`;
}

function parsePublicAppOrigin(value: string | undefined, domain: string | undefined, nodeEnv: string | undefined): string | null {
  const candidate = value?.trim() || (domain?.trim() ? `https://${domain.trim()}` : '');
  if (!candidate) return null;

  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      (nodeEnv === 'production' && parsed.protocol !== 'https:') ||
      parsed.username !== '' || parsed.password !== '' || parsed.search !== '' || parsed.hash !== '' ||
      parsed.pathname !== '/'
    ) {
      throw new Error('invalid origin');
    }
    return parsed.origin;
  } catch {
    throw new Error('Invalid PUBLIC_APP_ORIGIN: expected an absolute HTTP(S) origin without a path');
  }
}

function parseHost(value: string | undefined): string {
  if (value === undefined) {
    return DEFAULT_HOST;
  }

  const host = value.trim();

  if (host.length === 0) {
    throw new Error('Invalid HOST: expected a non-empty host');
  }

  return host;
}

function parsePort(value: string | undefined): number {
  if (value === undefined) {
    return DEFAULT_PORT;
  }

  const rawPort = value.trim();

  if (!/^\d+$/.test(rawPort)) {
    throw new Error('Invalid PORT: expected an integer from 1 to 65535');
  }

  const port = Number(rawPort);

  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid PORT: expected an integer from 1 to 65535');
  }

  return port;
}

function parseServerLogger(value: string | undefined): boolean {
  if (value === undefined) {
    return DEFAULT_LOGGER;
  }

  switch (value.trim().toLowerCase()) {
    case 'true':
    case '1':
      return true;
    case 'false':
    case '0':
      return false;
    default:
      throw new Error('Invalid SERVER_LOGGER: expected true, false, 1, or 0');
  }
}

function parseBoolean(value: string | undefined, name: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;

  switch (value.trim().toLowerCase()) {
    case 'true':
    case '1':
      return true;
    case 'false':
    case '0':
      return false;
    default:
      throw new Error(`Invalid ${name}: expected true, false, 1, or 0`);
  }
}

function parsePositiveInteger(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined) return fallback;

  const normalized = value.trim();
  if (!/^\d+$/.test(normalized)) {
    throw new Error(`Invalid ${name}: expected a positive integer`);
  }

  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid ${name}: expected a positive integer`);
  }

  return parsed;
}

function parseDatabaseUrl(value: string | undefined): string {
  if (value === undefined) {
    return DEFAULT_DATABASE_URL;
  }

  const databaseUrl = value.trim();

  if (databaseUrl.length === 0) {
    throw new Error('Invalid DATABASE_URL: expected a postgres:// or postgresql:// URL');
  }

  try {
    const parsed = new URL(databaseUrl);

    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
      throw new Error('invalid protocol');
    }
  } catch {
    throw new Error('Invalid DATABASE_URL: expected a postgres:// or postgresql:// URL');
  }

  return databaseUrl;
}

function parseAuthCookieSecure(value: string | undefined, nodeEnv: string | undefined): boolean {
  if (value === undefined) {
    return nodeEnv?.trim().toLowerCase() === 'production';
  }

  switch (value.trim().toLowerCase()) {
    case 'true':
    case '1':
      return true;
    case 'false':
    case '0':
      return false;
    default:
      throw new Error('Invalid AUTH_COOKIE_SECURE: expected true, false, 1, or 0');
  }
}
