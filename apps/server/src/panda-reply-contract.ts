export const PANDA_REPLY_INGRESS_KIND = 'panda-chat-widget.reply';
export const PANDA_REPLY_TEXT_MAX_LENGTH = 16_000;

const correlationIdKeys = [
  'intentId',
  'widgetId',
  'conversationId',
  'visitorSessionId',
  'visitorMessageId',
  'clientMessageId',
] as const;

export type PandaReplyCorrelationIds = Record<(typeof correlationIdKeys)[number], string>;

export type PandaReplyIngressPayloadV1 = {
  version: 1;
  kind: typeof PANDA_REPLY_INGRESS_KIND;
  correlationIds: PandaReplyCorrelationIds;
  reply: {
    text: string;
  };
};

export type ParsePandaReplyIngressPayloadV1Result =
  | { valid: true; payload: PandaReplyIngressPayloadV1 }
  | { valid: false; reason: 'invalid_payload' };

export function parsePandaReplyIngressPayloadV1(value: unknown): ParsePandaReplyIngressPayloadV1Result {
  if (!isRecord(value) || !hasOnlyKeys(value, ['version', 'kind', 'correlationIds', 'reply'])) {
    return { valid: false, reason: 'invalid_payload' };
  }

  if (value.version !== 1 || value.kind !== PANDA_REPLY_INGRESS_KIND) {
    return { valid: false, reason: 'invalid_payload' };
  }

  const correlationIds = parseCorrelationIds(value.correlationIds);
  const reply = parseReply(value.reply);

  if (!correlationIds || !reply) {
    return { valid: false, reason: 'invalid_payload' };
  }

  return {
    valid: true,
    payload: {
      version: 1,
      kind: PANDA_REPLY_INGRESS_KIND,
      correlationIds,
      reply,
    },
  };
}

function parseCorrelationIds(value: unknown): PandaReplyCorrelationIds | null {
  if (!isRecord(value) || !hasOnlyKeys(value, correlationIdKeys)) {
    return null;
  }

  const entries = correlationIdKeys.map((key) => [key, readIdentifier(value[key])] as const);

  if (entries.some(([, identifier]) => identifier === null)) {
    return null;
  }

  return Object.fromEntries(entries) as PandaReplyCorrelationIds;
}

function parseReply(value: unknown): PandaReplyIngressPayloadV1['reply'] | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ['text']) || typeof value.text !== 'string') {
    return null;
  }

  const text = value.text.trim();

  if (text === '' || text.length > PANDA_REPLY_TEXT_MAX_LENGTH) {
    return null;
  }

  return { text };
}

function readIdentifier(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 255 || value === '' || value !== value.trim()) {
    return null;
  }

  return value;
}

function hasOnlyKeys(value: Record<string, unknown>, allowedKeys: readonly string[]): boolean {
  const allowed = new Set(allowedKeys);
  return Object.keys(value).every((key) => allowed.has(key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
