import { randomBytes as nodeRandomBytes } from 'node:crypto';

export const PANDA_REPLY_KIND = 'panda-chat-widget.reply' as const;
export const PANDA_PROGRESS_KIND = 'panda-chat-widget.progress' as const;
export const PANDA_REPLY_TEXT_MAX_LENGTH = 16_000;
export const PANDA_REPLY_CLI_VERSION = '0.2.0';

const correlationIdKeys = [
  'intentId',
  'widgetId',
  'conversationId',
  'visitorSessionId',
  'visitorMessageId',
  'clientMessageId',
] as const;

export type PandaReplyCorrelationIds = Record<(typeof correlationIdKeys)[number], string>;

export type PandaReplyRequest = {
  version: 1;
  kind: typeof PANDA_REPLY_KIND;
  correlationIds: PandaReplyCorrelationIds;
  reply: {
    text: string;
  };
};

export type PandaProgressRequest = {
  version: 1;
  kind: typeof PANDA_PROGRESS_KIND;
  correlationIds: PandaReplyCorrelationIds;
  progress: {
    id: string;
    text: string;
  };
};

export type PandaAgentMessageRequest = PandaReplyRequest | PandaProgressRequest;

export type PandaReplyApiSuccess = {
  accepted: true;
  replayed: boolean;
  message: {
    id: string;
    conversationId: string;
    seq: number;
    kind: 'message' | 'progress';
    replyToMessageId: string;
  };
};

export type PandaReplyApiFailure = {
  error: string;
  reason?: string;
};

export type PandaReplyHttpResponse = {
  status: number;
  headers: {
    get(name: string): string | null;
  };
  text(): Promise<string>;
};

export type PandaReplyFetch = (
  url: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
    redirect: 'error';
  },
) => Promise<PandaReplyHttpResponse>;

export type SendPandaReplyOptions = {
  url: string;
  token: string;
  request: PandaReplyRequest;
  maxAttempts?: number;
  timeoutMs?: number;
};

export type SendPandaProgressOptions = Omit<SendPandaReplyOptions, 'request'> & {
  request: PandaProgressRequest;
};

export type SendPandaReplyDependencies = {
  fetch?: PandaReplyFetch;
  sleep?: (milliseconds: number) => Promise<void>;
};

export type SendPandaReplyResult =
  | {
      ok: true;
      status: 200 | 201;
      attempts: number;
      response: PandaReplyApiSuccess;
    }
  | {
      ok: false;
      category: 'api_error' | 'transport_error';
      status?: number;
      attempts: number;
      retriable: boolean;
      response?: PandaReplyApiFailure;
      reason: string;
    };

export function buildPandaReplyRequest(dispatch: unknown, replyText: string): PandaReplyRequest {
  if (!isRecord(dispatch)) {
    throw new Error('invalid_dispatch');
  }

  const correlationIds = parseCorrelationIds(dispatch.correlationIds);
  const text = normalizeReplyText(replyText);

  if (!correlationIds) {
    throw new Error('invalid_dispatch_correlation');
  }

  if (!text) {
    throw new Error('invalid_reply_text');
  }

  return {
    version: 1,
    kind: PANDA_REPLY_KIND,
    correlationIds,
    reply: { text },
  };
}

export function buildPandaProgressRequest(
  dispatch: unknown,
  progressText: string,
  progressId: string,
): PandaProgressRequest {
  if (!isRecord(dispatch)) {
    throw new Error('invalid_dispatch');
  }

  const correlationIds = parseCorrelationIds(dispatch.correlationIds);
  const text = normalizeReplyText(progressText);
  const id = normalizeProgressId(progressId);

  if (!correlationIds) throw new Error('invalid_dispatch_correlation');
  if (!text) throw new Error('invalid_progress_text');
  if (!id) throw new Error('invalid_progress_id');

  return {
    version: 1,
    kind: PANDA_PROGRESS_KIND,
    correlationIds,
    progress: { id, text },
  };
}

export function parsePandaReplyRequest(value: unknown): PandaReplyRequest {
  if (!isRecord(value) || !hasOnlyKeys(value, ['version', 'kind', 'correlationIds', 'reply'])) {
    throw new Error('invalid_reply_payload');
  }

  if (value.version !== 1 || value.kind !== PANDA_REPLY_KIND) {
    throw new Error('invalid_reply_payload');
  }

  const correlationIds = parseCorrelationIds(value.correlationIds);
  const reply = isRecord(value.reply) && hasOnlyKeys(value.reply, ['text']) ? normalizeReplyText(value.reply.text) : null;

  if (!correlationIds || !reply) {
    throw new Error('invalid_reply_payload');
  }

  return {
    version: 1,
    kind: PANDA_REPLY_KIND,
    correlationIds,
    reply: { text: reply },
  };
}

export function parsePandaProgressRequest(value: unknown): PandaProgressRequest {
  if (!isRecord(value) || !hasOnlyKeys(value, ['version', 'kind', 'correlationIds', 'progress'])) {
    throw new Error('invalid_progress_payload');
  }

  if (value.version !== 1 || value.kind !== PANDA_PROGRESS_KIND) {
    throw new Error('invalid_progress_payload');
  }

  const correlationIds = parseCorrelationIds(value.correlationIds);
  const progress = isRecord(value.progress) && hasOnlyKeys(value.progress, ['id', 'text'])
    ? {
        id: normalizeProgressId(value.progress.id),
        text: normalizeReplyText(value.progress.text),
      }
    : null;

  if (!correlationIds || !progress?.id || !progress.text) {
    throw new Error('invalid_progress_payload');
  }

  return {
    version: 1,
    kind: PANDA_PROGRESS_KIND,
    correlationIds,
    progress: { id: progress.id, text: progress.text },
  };
}

export function createPandaProgressId(randomBytes: () => Uint8Array = defaultRandomBytes): string {
  const bytes = randomBytes();
  if (bytes.length === 0) throw new Error('invalid_random_bytes');
  return `pg_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

export function validateReplyApiUrl(value: string): string {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new Error('invalid_api_url');
  }

  if (url.username || url.password || url.search || url.hash) {
    throw new Error('invalid_api_url');
  }

  const localHttp =
    url.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]');

  if (url.protocol !== 'https:' && !localHttp) {
    throw new Error('insecure_api_url');
  }

  return url.toString();
}

export function normalizeReplyToken(value: string): string {
  const token = value.trim();

  if (token.length < 32) {
    throw new Error('invalid_api_token');
  }

  return token;
}

export async function sendPandaReply(
  options: SendPandaReplyOptions,
  dependencies: SendPandaReplyDependencies = {},
): Promise<SendPandaReplyResult> {
  return sendPandaAgentMessage({ ...options, request: parsePandaReplyRequest(options.request) }, dependencies);
}

export async function sendPandaProgress(
  options: SendPandaProgressOptions,
  dependencies: SendPandaReplyDependencies = {},
): Promise<SendPandaReplyResult> {
  return sendPandaAgentMessage({ ...options, request: parsePandaProgressRequest(options.request) }, dependencies);
}

async function sendPandaAgentMessage(
  options: Omit<SendPandaReplyOptions, 'request'> & { request: PandaAgentMessageRequest },
  dependencies: SendPandaReplyDependencies,
): Promise<SendPandaReplyResult> {
  const url = validateReplyApiUrl(options.url);
  const token = normalizeReplyToken(options.token);
  const request = options.request;
  const maxAttempts = parseBoundedInteger(options.maxAttempts ?? 3, 1, 10, 'invalid_max_attempts');
  const timeoutMs = parseBoundedInteger(options.timeoutMs ?? 10_000, 100, 120_000, 'invalid_timeout_ms');
  const fetchReply = dependencies.fetch ?? defaultFetch;
  const sleep = dependencies.sleep ?? defaultSleep;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchReply(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'user-agent': `@panda-chat-widget/cli/${PANDA_REPLY_CLI_VERSION}`,
        },
        body: JSON.stringify(request),
        signal: controller.signal,
        redirect: 'error',
      });
      const body = parseJsonResponse(await response.text());

      if ((response.status === 200 || response.status === 201) && isSuccessResponse(body, request)) {
        return { ok: true, status: response.status, attempts: attempt, response: body };
      }

      const retriable = isRetriableStatus(response.status);
      const failureResponse = isFailureResponse(body) ? redactFailureResponse(body, token) : undefined;

      if (!retriable || attempt === maxAttempts) {
        return {
          ok: false,
          category: 'api_error',
          status: response.status,
          attempts: attempt,
          retriable,
          ...(failureResponse ? { response: failureResponse } : {}),
          reason: failureResponse ? failureResponse.reason ?? failureResponse.error : 'invalid_api_response',
        };
      }

      await sleep(retryDelayMs(attempt, response.headers.get('retry-after')));
    } catch (error) {
      if (attempt === maxAttempts) {
        return {
          ok: false,
          category: 'transport_error',
          attempts: attempt,
          retriable: true,
          reason: isAbortError(error) ? 'request_timeout' : 'request_failed',
        };
      }

      await sleep(retryDelayMs(attempt, null));
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error('unreachable');
}

function parseCorrelationIds(value: unknown): PandaReplyCorrelationIds | null {
  if (!isRecord(value) || !hasOnlyKeys(value, correlationIdKeys)) {
    return null;
  }

  const entries = correlationIdKeys.map((key) => [key, normalizeIdentifier(value[key])] as const);

  if (entries.some(([, identifier]) => identifier === null)) {
    return null;
  }

  return Object.fromEntries(entries) as PandaReplyCorrelationIds;
}

function normalizeIdentifier(value: unknown): string | null {
  if (typeof value !== 'string' || value === '' || value.length > 255 || value !== value.trim()) {
    return null;
  }

  return value;
}

export function normalizeProgressId(value: unknown): string | null {
  const id = normalizeIdentifier(value);
  return id && /^pg_[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id) ? id : null;
}

function normalizeReplyText(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const text = value.trim();
  return text !== '' && text.length <= PANDA_REPLY_TEXT_MAX_LENGTH ? text : null;
}

function parseBoundedInteger(value: number, minimum: number, maximum: number, reason: string): number {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(reason);
  }

  return value;
}

function retryDelayMs(attempt: number, retryAfter: string | null): number {
  if (retryAfter && /^\d+$/.test(retryAfter)) {
    return Math.min(Number(retryAfter) * 1_000, 30_000);
  }

  return Math.min(250 * 2 ** (attempt - 1), 5_000);
}

function isRetriableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function parseJsonResponse(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

function isSuccessResponse(value: unknown, request: PandaAgentMessageRequest): value is PandaReplyApiSuccess {
  return (
    isRecord(value) &&
    value.accepted === true &&
    typeof value.replayed === 'boolean' &&
    isRecord(value.message) &&
    normalizeIdentifier(value.message.id) !== null &&
    value.message.conversationId === request.correlationIds.conversationId &&
    Number.isSafeInteger(value.message.seq) &&
    Number(value.message.seq) >= 1 &&
    value.message.kind === (request.kind === PANDA_PROGRESS_KIND ? 'progress' : 'message') &&
    value.message.replyToMessageId === request.correlationIds.visitorMessageId
  );
}

function isFailureResponse(value: unknown): value is PandaReplyApiFailure {
  return (
    isRecord(value) &&
    typeof value.error === 'string' &&
    (value.reason === undefined || typeof value.reason === 'string')
  );
}

function redactFailureResponse(response: PandaReplyApiFailure, token: string): PandaReplyApiFailure {
  return {
    error: redactSecret(response.error, token),
    ...(response.reason === undefined ? {} : { reason: redactSecret(response.reason, token) }),
  };
}

function redactSecret(value: string, token: string): string {
  return value.includes(token) ? value.split(token).join('[REDACTED]') : value;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function hasOnlyKeys(value: Record<string, unknown>, allowedKeys: readonly string[]): boolean {
  const allowed = new Set(allowedKeys);
  return Object.keys(value).every((key) => allowed.has(key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const defaultFetch: PandaReplyFetch = async (url, init) => fetch(url, init);

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function defaultRandomBytes(): Uint8Array {
  return nodeRandomBytes(16);
}
