import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

import { appendPandaGatewayPath } from './panda-gateway-url.ts';

const RESPONSE_BODY_LIMIT = 128 * 1024;
const TOKEN_TIMEOUT_MS = 10_000;
const EVENT_TIMEOUT_MS = 15_000;

export type PandaGatewayConnectionCredentials = {
  gatewayBaseUrl: string;
  clientId: string;
  clientSecret: string;
  clientTls?: PandaGatewayClientTlsIdentity;
};

export type PandaGatewayClientTlsIdentity = {
  origin: string;
  certificateChainPem: string;
  privateKeyPem: string;
};

export type PandaGatewayAccessToken = {
  accessToken: string;
  expiresIn: number;
};

export type PandaGatewayEvent = {
  type: string;
  delivery: 'wake';
  occurredAt: string;
  text: string;
  idempotencyKey: string;
};

export type PandaGatewayEventResult = {
  eventId: string;
  replayed: boolean;
};

export type PandaGatewayClient = {
  acquireAccessToken(credentials: PandaGatewayConnectionCredentials): Promise<PandaGatewayAccessToken>;
  sendEvent(
    credentials: Pick<PandaGatewayConnectionCredentials, 'gatewayBaseUrl' | 'clientTls'>,
    accessToken: string,
    event: PandaGatewayEvent,
  ): Promise<PandaGatewayEventResult>;
};

export type PandaGatewayClientDependencies = {
  resolve?: (hostname: string) => Promise<ResolvedAddress[]>;
  request?: typeof requestJson;
};

export class PandaGatewayRequestError extends Error {
  readonly code: string;
  readonly statusCode: number | null;
  readonly retryAfterSeconds: number | null;

  constructor(code: string, options: { statusCode?: number; retryAfterSeconds?: number } = {}) {
    super(code);
    this.name = 'PandaGatewayRequestError';
    this.code = code;
    this.statusCode = options.statusCode ?? null;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
  }
}

export function createPandaGatewayClient(dependencies: PandaGatewayClientDependencies = {}): PandaGatewayClient {
  const resolve = dependencies.resolve ?? resolvePublicAddresses;
  const performRequest = dependencies.request ?? requestJson;

  return {
    async acquireAccessToken(credentials) {
      const body = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
      }).toString();
      const url = appendPandaGatewayPath(credentials.gatewayBaseUrl, '/oauth/token');
      assertClientTlsOrigin(url, credentials.clientTls);
      const response = await performRequest({
        url,
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/x-www-form-urlencoded',
          'content-length': String(Buffer.byteLength(body)),
        },
        body,
        timeoutMs: TOKEN_TIMEOUT_MS,
        resolve,
        clientTls: credentials.clientTls,
      });

      if (response.statusCode !== 200) {
        throw responseError('oauth_token_rejected', response);
      }
      if (!isRecord(response.body)) throw new PandaGatewayRequestError('oauth_token_invalid_response');
      const accessToken = response.body.access_token;
      const expiresIn = response.body.expires_in;
      if (
        typeof accessToken !== 'string' || accessToken === '' ||
        response.body.token_type !== 'Bearer' ||
        typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0
      ) {
        throw new PandaGatewayRequestError('oauth_token_invalid_response');
      }

      return { accessToken, expiresIn };
    },

    async sendEvent(credentials, accessToken, event) {
      const body = JSON.stringify({
        type: event.type,
        delivery: event.delivery,
        occurredAt: event.occurredAt,
        text: event.text,
      });
      const url = appendPandaGatewayPath(credentials.gatewayBaseUrl, '/v1/events');
      assertClientTlsOrigin(url, credentials.clientTls);
      const response = await performRequest({
        url,
        method: 'POST',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(body)),
          'idempotency-key': event.idempotencyKey,
        },
        body,
        timeoutMs: EVENT_TIMEOUT_MS,
        resolve,
        clientTls: credentials.clientTls,
      });

      if (response.statusCode !== 200 && response.statusCode !== 202) {
        throw responseError('event_rejected', response);
      }
      if (
        !isRecord(response.body) || response.body.ok !== true || response.body.accepted !== true ||
        typeof response.body.eventId !== 'string' || response.body.eventId === '' ||
        (response.body.delivery !== 'wake' && response.body.delivery !== 'queue')
      ) {
        throw new PandaGatewayRequestError('event_invalid_response');
      }

      return { eventId: response.body.eventId, replayed: response.statusCode === 200 };
    },
  };
}

type JsonResponse = {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
};

type JsonRequest = {
  url: URL;
  method: 'POST';
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
  resolve: (hostname: string) => Promise<ResolvedAddress[]>;
  clientTls?: PandaGatewayClientTlsIdentity | undefined;
};

type ResolvedAddress = { address: string; family: 4 | 6 };

async function requestJson(input: JsonRequest): Promise<JsonResponse> {
  assertClientTlsOrigin(input.url, input.clientTls);
  const addresses = await input.resolve(input.url.hostname);
  if (addresses.length === 0) throw new PandaGatewayRequestError('gateway_dns_empty');
  const selected = addresses[0]!;

  return new Promise<JsonResponse>((resolve, reject) => {
    const request = httpsRequest(input.url, {
      method: input.method,
      headers: input.headers,
      agent: false,
      rejectUnauthorized: true,
      ...(input.clientTls ? {
        cert: input.clientTls.certificateChainPem,
        key: input.clientTls.privateKeyPem,
      } : {}),
      lookup: createPinnedLookup(selected),
    }, (response) => {
      const statusCode = response.statusCode ?? 0;
      if (statusCode >= 300 && statusCode < 400) {
        response.resume();
        reject(new PandaGatewayRequestError('gateway_redirect_rejected', { statusCode }));
        return;
      }

      const chunks: Buffer[] = [];
      let byteLength = 0;
      response.on('data', (chunk: Buffer) => {
        byteLength += chunk.length;
        if (byteLength > RESPONSE_BODY_LIMIT) {
          request.destroy(new PandaGatewayRequestError('gateway_response_too_large', { statusCode }));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        let body: unknown = null;
        if (rawBody !== '') {
          try {
            body = JSON.parse(rawBody);
          } catch {
            reject(new PandaGatewayRequestError('gateway_invalid_json', { statusCode }));
            return;
          }
        }
        resolve({ statusCode, headers: response.headers, body });
      });
    });

    request.setTimeout(input.timeoutMs, () => {
      request.destroy(new PandaGatewayRequestError('gateway_timeout'));
    });
    request.on('error', (error) => {
      reject(error instanceof PandaGatewayRequestError ? error : gatewayNetworkError(error, Boolean(input.clientTls)));
    });
    request.end(input.body);
  });
}

export function createPinnedLookup(selected: ResolvedAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) {
      callback(null, [selected]);
      return;
    }
    callback(null, selected.address, selected.family);
  };
}

function assertClientTlsOrigin(url: URL, clientTls: PandaGatewayClientTlsIdentity | undefined): void {
  if (clientTls && url.origin !== clientTls.origin) {
    throw new PandaGatewayRequestError('gateway_mtls_origin_mismatch');
  }
}

function gatewayNetworkError(error: Error, usedClientTls: boolean): PandaGatewayRequestError {
  const code = 'code' in error && typeof error.code === 'string' ? error.code : '';
  if (usedClientTls && (
    code.startsWith('ERR_SSL_') ||
    /(?:tls|ssl).*alert|alert.*(?:certificate|required|unknown ca|bad certificate)/i.test(error.message)
  )) {
    return new PandaGatewayRequestError('gateway_mtls_rejected');
  }
  return new PandaGatewayRequestError('gateway_network_error');
}

export async function resolvePublicAddresses(hostname: string): Promise<ResolvedAddress[]> {
  const normalizedHostname = hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
  let addresses: ResolvedAddress[];
  try {
    addresses = isIP(normalizedHostname)
      ? [{ address: normalizedHostname, family: isIP(normalizedHostname) === 6 ? 6 as const : 4 as const }]
      : (await dnsLookup(normalizedHostname, { all: true, verbatim: true })).map((entry) => ({
        address: entry.address,
        family: entry.family === 6 ? 6 as const : 4 as const,
      }));
  } catch {
    throw new PandaGatewayRequestError('gateway_dns_error');
  }

  return assertPublicResolvedAddresses(addresses);
}

export function assertPublicResolvedAddresses(addresses: ResolvedAddress[]): ResolvedAddress[] {
  if (addresses.length === 0) throw new PandaGatewayRequestError('gateway_dns_empty');
  if (addresses.some((entry) => !isPublicAddress(entry.address, entry.family))) {
    throw new PandaGatewayRequestError('gateway_private_address');
  }
  return addresses;
}

export function isPublicAddress(address: string, family: number = isIP(address)): boolean {
  if (family !== 4 && family !== 6) return false;
  if (family === 6 && /^::ffff:/i.test(address)) return false;
  return !BLOCKED_ADDRESSES.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

function responseError(code: string, response: JsonResponse): PandaGatewayRequestError {
  const retryAfter = response.headers['retry-after'];
  const rawRetryAfter = Array.isArray(retryAfter) ? retryAfter[0] : retryAfter;
  const retryAfterSeconds = rawRetryAfter && /^\d+$/.test(rawRetryAfter) ? Number(rawRetryAfter) : undefined;
  return new PandaGatewayRequestError(code, {
    statusCode: response.statusCode,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const BLOCKED_ADDRESSES = new BlockList();

for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) {
  BLOCKED_ADDRESSES.addSubnet(network, prefix, 'ipv4');
}

for (const [network, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b:1::', 48], ['100::', 64],
  ['2001:db8::', 32], ['2001:10::', 28], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) {
  BLOCKED_ADDRESSES.addSubnet(network, prefix, 'ipv6');
}
