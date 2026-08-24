export const PANDA_REPLY_INGRESS_KIND = 'panda-chat-widget.reply';
export const PANDA_PROGRESS_INGRESS_KIND = 'panda-chat-widget.progress';
export const PANDA_REPLY_TEXT_MAX_LENGTH = 16_000;
export const PANDA_PROGRESS_MAX_MESSAGES = 100;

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

export type PandaProgressIngressPayloadV1 = {
  version: 1;
  kind: typeof PANDA_PROGRESS_INGRESS_KIND;
  correlationIds: PandaReplyCorrelationIds;
  progress: {
    id: string;
    text: string;
  };
};

export type PandaAgentMessageIngressPayloadV1 = PandaReplyIngressPayloadV1 | PandaProgressIngressPayloadV1;

export type ParsePandaReplyIngressPayloadV1Result =
  | { valid: true; payload: PandaReplyIngressPayloadV1 }
  | { valid: false; reason: 'invalid_payload' };

export type ParsePandaProgressIngressPayloadV1Result =
  | { valid: true; payload: PandaProgressIngressPayloadV1 }
  | { valid: false; reason: 'invalid_payload' };

export type ParsePandaAgentMessageIngressPayloadV1Result =
  | { valid: true; payload: PandaAgentMessageIngressPayloadV1 }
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

export function parsePandaProgressIngressPayloadV1(value: unknown): ParsePandaProgressIngressPayloadV1Result {
  if (!isRecord(value) || !hasOnlyKeys(value, ['version', 'kind', 'correlationIds', 'progress'])) {
    return { valid: false, reason: 'invalid_payload' };
  }

  if (value.version !== 1 || value.kind !== PANDA_PROGRESS_INGRESS_KIND) {
    return { valid: false, reason: 'invalid_payload' };
  }

  const correlationIds = parseCorrelationIds(value.correlationIds);
  const progress = parseProgress(value.progress);

  if (!correlationIds || !progress) {
    return { valid: false, reason: 'invalid_payload' };
  }

  return {
    valid: true,
    payload: {
      version: 1,
      kind: PANDA_PROGRESS_INGRESS_KIND,
      correlationIds,
      progress,
    },
  };
}

export function parsePandaAgentMessageIngressPayloadV1(value: unknown): ParsePandaAgentMessageIngressPayloadV1Result {
  if (!isRecord(value)) {
    return { valid: false, reason: 'invalid_payload' };
  }

  if (value.kind === PANDA_REPLY_INGRESS_KIND) {
    return parsePandaReplyIngressPayloadV1(value);
  }

  if (value.kind === PANDA_PROGRESS_INGRESS_KIND) {
    return parsePandaProgressIngressPayloadV1(value);
  }

  return { valid: false, reason: 'invalid_payload' };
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

  const text = readMessageText(value.text);
  return text ? { text } : null;
}

function parseProgress(value: unknown): PandaProgressIngressPayloadV1['progress'] | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ['id', 'text'])) {
    return null;
  }

  const id = readProgressId(value.id);
  const text = readMessageText(value.text);
  return id && text ? { id, text } : null;
}

function readProgressId(value: unknown): string | null {
  const id = readIdentifier(value);
  return id && /^pg_[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id) ? id : null;
}

function readMessageText(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const text = value.trim();
  return text !== '' && text.length <= PANDA_REPLY_TEXT_MAX_LENGTH ? text : null;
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
