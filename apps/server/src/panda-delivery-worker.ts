import type { DatabaseClient } from './db.ts';
import type { PandaConnectionCrypto } from './panda-connection-crypto.ts';
import {
  claimPandaDeliveryIntentBatch,
  failPandaDeliveryIntent,
  markPandaDeliveryIntentSent,
  retryPandaDeliveryIntent,
  type ClaimedPandaDeliveryIntent,
} from './panda-delivery-intents.ts';
import {
  PandaGatewayRequestError,
  type PandaGatewayAccessToken,
  type PandaGatewayClient,
  type PandaGatewayClientTlsIdentity,
} from './panda-gateway-client.ts';
import { readActivePandaGatewayClientTls } from './panda-mtls-runtime.ts';
import { PANDA_PROGRESS_MAX_MESSAGES } from './panda-reply-contract.ts';
import { PANDA_REPLY_INGRESS_PATH } from './panda-reply-routes.ts';
import { readPandaWidgetConnection, type PandaWidgetConnection } from './panda-widget-connections.ts';
import { readAuthenticatedActorForVisitorSession, type VerifiedWidgetActor } from './widget-identity.ts';

const MAX_ATTEMPTS = 10;
const TOKEN_EXPIRY_SKEW_MS = 30_000;
const TERMINAL_MTLS_FAILURES = new Set([
  'gateway_mtls_decrypt_failed',
  'gateway_mtls_expired',
  'gateway_mtls_origin_mismatch',
  'gateway_mtls_rejected',
]);
const LOGGABLE_DELIVERY_CODES = new Set([
  ...TERMINAL_MTLS_FAILURES,
  'connection_missing',
  'visitor_message_correlation_invalid',
  'credentials_decrypt_failed',
  'db_connection_limit',
  'gateway_mtls_not_yet_valid',
  'gateway_dns_empty',
  'gateway_dns_error',
  'gateway_invalid_json',
  'gateway_network_error',
  'gateway_private_address',
  'gateway_redirect_rejected',
  'gateway_response_too_large',
  'gateway_timeout',
  'oauth_token_invalid_response',
  'oauth_token_rejected',
  'event_invalid_response',
  'event_rejected',
]);
const LOGGABLE_SQLSTATES = new Set([
  '08000', '08001', '08003', '08004', '08006', '40001', '40P01',
  '53300', '55P03', '57014', '57P01', '57P02', '57P03',
]);

type DeliveryStage = 'load_connection' | 'load_payload' | 'acquire_token' | 'send_event' | 'mark_sent';

export type PandaDeliveryWorker = {
  poke(): void;
  stop(): Promise<void>;
};

export type PandaDeliveryWorkerOptions = {
  database: DatabaseClient;
  crypto: PandaConnectionCrypto;
  gatewayClient: PandaGatewayClient;
  publicAppOrigin: string;
  logger?: { error(value: unknown, message?: string): void };
  now?: () => Date;
  random?: () => number;
  pollMs?: number;
  leaseMs?: number;
  batchSize?: number;
};

export function startPandaDeliveryWorker(options: PandaDeliveryWorkerOptions): PandaDeliveryWorker {
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let active: Promise<void> | null = null;
  let pendingPoke = false;
  const tokenCache = new PandaGatewayTokenCache(options.gatewayClient, options.crypto, options.now);

  const schedule = (delay: number) => {
    if (stopped || timer) return;
    timer = setTimeout(() => {
      timer = null;
      active = drain();
    }, delay);
    timer.unref();
  };

  const drain = async () => {
    try {
      const count = await runPandaDeliveryBatch(options, tokenCache);
      if (!stopped) schedule(count >= (options.batchSize ?? 25) || pendingPoke ? 0 : (options.pollMs ?? 1_000));
    } catch (error) {
      options.logger?.error({ stage: 'batch', ...safeWorkerError(error) }, 'Panda delivery worker batch failed');
      if (!stopped) schedule(options.pollMs ?? 1_000);
    } finally {
      pendingPoke = false;
      active = null;
    }
  };

  schedule(0);
  return {
    poke() {
      if (stopped) return;
      if (active) {
        pendingPoke = true;
        return;
      }
      if (timer) clearTimeout(timer);
      timer = null;
      schedule(0);
    },
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      await active;
    },
  };
}

export async function runPandaDeliveryBatch(
  options: PandaDeliveryWorkerOptions,
  tokenCache = new PandaGatewayTokenCache(options.gatewayClient, options.crypto, options.now),
): Promise<number> {
  const now = options.now?.() ?? new Date();
  const intents = await claimPandaDeliveryIntentBatch(options.database, {
    now,
    leaseMs: options.leaseMs ?? 60_000,
    limit: options.batchSize ?? 25,
  });
  await Promise.all(intents.map((intent) => deliverIntent(options, tokenCache, intent)));
  return intents.length;
}

async function deliverIntent(
  options: PandaDeliveryWorkerOptions,
  tokenCache: PandaGatewayTokenCache,
  intent: ClaimedPandaDeliveryIntent,
): Promise<void> {
  let stage: DeliveryStage = 'load_connection';
  try {
    const connection = await readPandaWidgetConnection(options.database, intent.widgetId);
    if (!connection) throw new DeliveryFailure('connection_missing', true);
    stage = 'load_payload';
    // Let one delivery reuse a single slot. Release it before contacting the gateway.
    const visitorMessage = await options.database
      .selectFrom('messages')
      .select(['id', 'conversation_id', 'sender', 'client_message_id', 'body', 'created_at'])
      .where('id', '=', intent.visitorMessageId)
      .executeTakeFirst();
    if (
      !visitorMessage || visitorMessage.sender !== 'visitor' ||
      visitorMessage.conversation_id !== intent.conversationId ||
      visitorMessage.client_message_id !== intent.clientMessageId
    ) {
      throw new DeliveryFailure('visitor_message_correlation_invalid', false);
    }

    const clientTls = await readActivePandaGatewayClientTls(options.database, options.crypto, {
      widgetId: connection.widgetId,
      gatewayBaseUrl: connection.gatewayBaseUrl,
      ...(options.now ? { now: options.now() } : {}),
    });
    const actor = await readAuthenticatedActorForVisitorSession(options.database, intent.visitorSessionId);
    const event = buildPandaGatewayVisitorEvent(
      intent,
      {
        body: visitorMessage.body,
        createdAt: visitorMessage.created_at,
      },
      connection.eventType,
      options.publicAppOrigin,
      actor,
    );

    stage = 'acquire_token';
    let accessToken = await tokenCache.get(connection, clientTls);
    let result;
    try {
      stage = 'send_event';
      result = await options.gatewayClient.sendEvent(
        { gatewayBaseUrl: connection.gatewayBaseUrl, ...(clientTls ? { clientTls } : {}) },
        accessToken,
        event,
      );
    } catch (error) {
      if (!(error instanceof PandaGatewayRequestError) || error.statusCode !== 401) throw error;
      tokenCache.invalidate(connection.widgetId);
      stage = 'acquire_token';
      accessToken = await tokenCache.get(connection, clientTls);
      stage = 'send_event';
      result = await options.gatewayClient.sendEvent(
        { gatewayBaseUrl: connection.gatewayBaseUrl, ...(clientTls ? { clientTls } : {}) },
        accessToken,
        event,
      );
    }

    stage = 'mark_sent';
    await markPandaDeliveryIntentSent(options.database, {
      intentId: intent.id,
      claimId: intent.claimId,
      gatewayEventId: result.eventId,
      ...(options.now ? { now: options.now() } : {}),
    });
  } catch (error) {
    await recordDeliveryFailure(options, intent, stage, error);
  }
}

export function buildPandaGatewayVisitorEvent(
  intent: Pick<ClaimedPandaDeliveryIntent, 'id' | 'widgetId' | 'conversationId' | 'visitorSessionId' | 'visitorMessageId' | 'clientMessageId'>,
  visitorMessage: { body: string; createdAt: Date },
  eventType: string,
  publicAppOrigin: string,
  actor: VerifiedWidgetActor | null = null,
) {
  return {
    type: eventType,
    delivery: 'wake' as const,
    occurredAt: visitorMessage.createdAt.toISOString(),
    text: JSON.stringify({
      version: 1,
      kind: 'panda-chat-widget.visitor-message',
      correlationIds: {
        intentId: intent.id,
        widgetId: intent.widgetId,
        conversationId: intent.conversationId,
        visitorSessionId: intent.visitorSessionId,
        visitorMessageId: intent.visitorMessageId,
        clientMessageId: intent.clientMessageId,
      },
      visitorMessage: { text: visitorMessage.body, createdAt: visitorMessage.createdAt.toISOString() },
      ...(actor ? { actor } : {}),
      reply: {
        version: 1,
        kind: 'panda-chat-widget.reply',
        url: `${publicAppOrigin}${PANDA_REPLY_INGRESS_PATH}`,
      },
      progress: {
        version: 1,
        kind: 'panda-chat-widget.progress',
        url: `${publicAppOrigin}${PANDA_REPLY_INGRESS_PATH}`,
        maxMessages: PANDA_PROGRESS_MAX_MESSAGES,
      },
    }),
    idempotencyKey: `panda-chat-widget-v1:${intent.id}`,
  };
}

async function recordDeliveryFailure(
  options: PandaDeliveryWorkerOptions,
  intent: ClaimedPandaDeliveryIntent,
  stage: DeliveryStage,
  error: unknown,
): Promise<void> {
  const failure = classifyDeliveryFailure(error);
  const now = options.now?.() ?? new Date();
  const delayMs = failure.retryable && intent.attemptCount < MAX_ATTEMPTS
    ? retryDelayMs(intent.attemptCount, failure.retryAfterSeconds, options.random?.() ?? Math.random())
    : null;
  // Log the planned delay before persisting it. The database itself may be unavailable.
  options.logger?.error({
    intentId: intent.id,
    attempt: intent.attemptCount,
    stage,
    ...safeWorkerError(error, failure),
    retryDelayMs: delayMs,
  }, 'Panda delivery attempt failed');
  if (delayMs !== null) {
    await retryPandaDeliveryIntent(options.database, {
      intentId: intent.id,
      claimId: intent.claimId,
      nextAttemptAt: new Date(now.getTime() + delayMs),
      errorCode: failure.code,
      httpStatus: failure.httpStatus,
      now,
    });
    return;
  }

  await failPandaDeliveryIntent(options.database, {
    intentId: intent.id,
    claimId: intent.claimId,
    errorCode: failure.code,
    httpStatus: failure.httpStatus,
    now,
  });
}

export function classifyDeliveryFailure(error: unknown): {
  code: string;
  httpStatus: number | null;
  retryAfterSeconds: number | null;
  retryable: boolean;
} {
  if (error instanceof DeliveryFailure) {
    return { code: error.code, httpStatus: null, retryAfterSeconds: null, retryable: error.retryable };
  }
  if (error instanceof PandaGatewayRequestError) {
    const status = error.statusCode;
    const isOauth = error.code.startsWith('oauth_');
    const terminalMtlsFailure = TERMINAL_MTLS_FAILURES.has(error.code);
    const retryable = !terminalMtlsFailure && (
      isOauth || status === null || status === 401 || status === 408 || status === 425 || status === 429 || status >= 500
    );
    return {
      code: error.code,
      httpStatus: status,
      retryAfterSeconds: error.retryAfterSeconds,
      retryable,
    };
  }
  if (error instanceof Error && error.message === 'Unable to decrypt Panda Gateway client secret') {
    return { code: 'credentials_decrypt_failed', httpStatus: null, retryAfterSeconds: null, retryable: true };
  }
  if (safeSqlState(error) === '53300') {
    return { code: 'db_connection_limit', httpStatus: null, retryAfterSeconds: null, retryable: true };
  }
  return { code: 'delivery_unexpected_error', httpStatus: null, retryAfterSeconds: null, retryable: true };
}

export function retryDelayMs(attemptCount: number, retryAfterSeconds: number | null, random: number): number {
  const retryAfterMs = retryAfterSeconds === null ? 0 : Math.min(Math.max(retryAfterSeconds, 0), 300) * 1_000;
  const exponential = Math.min(5_000 * (2 ** Math.max(0, attemptCount - 1)), 300_000);
  const jitter = 0.8 + Math.min(Math.max(random, 0), 1) * 0.4;
  return Math.max(retryAfterMs, Math.round(exponential * jitter));
}

export class PandaGatewayTokenCache {
  private readonly entries = new Map<string, { revision: number; token: PandaGatewayAccessToken; expiresAt: number }>();
  private readonly pending = new Map<string, Promise<PandaGatewayAccessToken>>();
  private readonly client: PandaGatewayClient;
  private readonly crypto: PandaConnectionCrypto;
  private readonly now: (() => Date) | undefined;

  constructor(
    client: PandaGatewayClient,
    crypto: PandaConnectionCrypto,
    now: (() => Date) | undefined,
  ) {
    this.client = client;
    this.crypto = crypto;
    this.now = now;
  }

  async get(connection: PandaWidgetConnection, clientTls?: PandaGatewayClientTlsIdentity): Promise<string> {
    const nowMs = (this.now?.() ?? new Date()).getTime();
    const existing = this.entries.get(connection.widgetId);
    if (existing?.revision === connection.revision && existing.expiresAt - TOKEN_EXPIRY_SKEW_MS > nowMs) {
      return existing.token.accessToken;
    }
    const pendingKey = `${connection.widgetId}:${connection.revision}`;
    let request = this.pending.get(pendingKey);
    if (!request) {
      request = this.acquire(connection, clientTls);
      this.pending.set(pendingKey, request);
    }
    try {
      return (await request).accessToken;
    } finally {
      this.pending.delete(pendingKey);
    }
  }

  invalidate(widgetId: string): void {
    this.entries.delete(widgetId);
  }

  private async acquire(
    connection: PandaWidgetConnection,
    clientTls?: PandaGatewayClientTlsIdentity,
  ): Promise<PandaGatewayAccessToken> {
    const secret = this.crypto.decryptClientSecret(
      connection.encryptedClientSecret,
      connection.widgetId,
      connection.clientId,
    );
    const token = await this.client.acquireAccessToken({
      gatewayBaseUrl: connection.gatewayBaseUrl,
      clientId: connection.clientId,
      clientSecret: secret,
      ...(clientTls ? { clientTls } : {}),
    });
    const expiresAt = (this.now?.() ?? new Date()).getTime() + token.expiresIn * 1_000;
    this.entries.set(connection.widgetId, { revision: connection.revision, token, expiresAt });
    return token;
  }
}

class DeliveryFailure extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, retryable: boolean) {
    super(code);
    this.code = code;
    this.retryable = retryable;
  }
}

function safeSqlState(error: unknown): string | null {
  if (error instanceof PandaGatewayRequestError) return null;
  if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'string') return null;
  return LOGGABLE_SQLSTATES.has(error.code) ? error.code : null;
}

function safeWorkerError(error: unknown, failure = classifyDeliveryFailure(error)) {
  const { code, httpStatus } = failure;
  return {
    errorCode: LOGGABLE_DELIVERY_CODES.has(code) ? code : 'delivery_unexpected_error',
    httpStatus: httpStatus !== null && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus < 600 ? httpStatus : null,
    sqlState: safeSqlState(error),
  };
}
