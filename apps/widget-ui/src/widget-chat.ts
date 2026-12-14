export type WidgetChatFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Pick<Response, 'json' | 'ok' | 'status'> & { body?: ReadableStream<Uint8Array> | null }>;

export type WidgetChatOptions = {
  baseHref?: string;
  identityToken?: string | null;
  embedOrigin?: string | null;
  fetchImpl?: WidgetChatFetch;
};

export type WidgetMessageSender = 'visitor' | 'agent' | 'system';

export type WidgetConversationMessage = {
  id: string;
  conversationId: string;
  seq: number;
  sender: WidgetMessageSender;
  kind?: 'message' | 'progress';
  replyToMessageId?: string | null;
  clientMessageId: string | null;
  body: string;
  createdAt: string;
};

export type WidgetVisitorSession = {
  id: string;
  visitorKey: string;
};

export type WidgetConversation = {
  id: string;
  visitorSessionId: string;
  status: 'open';
};

export type WidgetChatMessagesState = {
  conversationId: string;
  messages: WidgetConversationMessage[];
  latestSeq: number;
};

export type WidgetMessageSubscription = {
  close: () => void;
};

export type WidgetChatSetInterval = (listener: () => void, milliseconds: number) => number;

export type WidgetChatClearInterval = (intervalId: number) => void;

type VisitorSessionResponse = {
  visitorSession: WidgetVisitorSession;
};

type ConversationResponse = {
  conversation: WidgetConversation;
};

type MessageCreateResponse = {
  message: WidgetConversationMessage;
};

type MessageListResponse = {
  messages: WidgetConversationMessage[];
};

export type MessageReference = {
  visitorSessionId: string;
  conversationId: string;
  afterSeq?: number;
};

export type SendWidgetMessageInput = {
  visitorSessionId: string;
  conversationId: string;
  clientMessageId: string;
  body: string;
};

export type SubscribeWidgetMessagesOptions = {
  baseHref?: string;
  fetchImpl?: WidgetChatFetch;
  identityToken?: string | null;
  embedOrigin?: string | null;
  pollIntervalMs?: number;
  setIntervalImpl?: WidgetChatSetInterval;
  clearIntervalImpl?: WidgetChatClearInterval;
  onMessage: (message: WidgetConversationMessage) => void;
  onReady?: () => void;
  onError?: () => void;
};

function defaultBaseHref(): string {
  return window.location.href;
}

function defaultFetch(): WidgetChatFetch {
  return fetch;
}

function defaultSetInterval(): WidgetChatSetInterval {
  return window.setInterval.bind(window);
}

function defaultClearInterval(): WidgetChatClearInterval {
  return window.clearInterval.bind(window);
}

function buildWidgetApiUrl(publicKey: string, path: string, baseHref = defaultBaseHref()): string {
  return new URL(`/api/widgets/${encodeURIComponent(publicKey)}${path}`, baseHref).toString();
}

export function buildWidgetVisitorSessionUrl(publicKey: string, baseHref = defaultBaseHref()): string {
  return buildWidgetApiUrl(publicKey, '/visitor-session', baseHref);
}

export function buildWidgetConversationUrl(publicKey: string, baseHref = defaultBaseHref()): string {
  return buildWidgetApiUrl(publicKey, '/conversations', baseHref);
}

export function buildWidgetMessagesUrl(publicKey: string, input: MessageReference, baseHref = defaultBaseHref()): string {
  return buildWidgetMessagesUrlForPath(publicKey, '/messages', input, baseHref);
}

export function buildWidgetMessageEventsUrl(publicKey: string, input: MessageReference, baseHref = defaultBaseHref()): string {
  return buildWidgetMessagesUrlForPath(publicKey, '/messages/events', input, baseHref);
}

export async function createWidgetVisitorSession(
  publicKey: string,
  visitorKey: string | null,
  options: WidgetChatOptions = {},
): Promise<VisitorSessionResponse> {
  return postWidgetJson(
    buildWidgetVisitorSessionUrl(publicKey, options.baseHref),
    visitorKey ? { visitorKey } : {},
    options,
  );
}

export async function createWidgetConversation(
  publicKey: string,
  visitorSessionId: string,
  options: WidgetChatOptions = {},
): Promise<ConversationResponse> {
  return postWidgetJson(buildWidgetConversationUrl(publicKey, options.baseHref), { visitorSessionId }, options);
}

export async function listWidgetMessages(
  publicKey: string,
  input: MessageReference,
  options: WidgetChatOptions = {},
): Promise<MessageListResponse> {
  return getWidgetJson(buildWidgetMessagesUrl(publicKey, input, options.baseHref), options);
}

export async function sendWidgetMessage(
  publicKey: string,
  input: SendWidgetMessageInput,
  options: WidgetChatOptions = {},
): Promise<MessageCreateResponse> {
  return postWidgetJson(buildWidgetMessagesUrl(publicKey, input, options.baseHref), input, options);
}

export function subscribeToWidgetMessages(
  publicKey: string,
  input: MessageReference,
  options: SubscribeWidgetMessagesOptions,
): WidgetMessageSubscription {
  const pollingOptions = buildPollingOptions(options);
  const pollIntervalMs = options.pollIntervalMs ?? 3_000;
  let latestSeq = input.afterSeq ?? 0;
  let closed = false;
  let streamAbortController: AbortController | null = null;
  let pollingIntervalId: number | null = null;
  let clearPollingInterval: WidgetChatClearInterval | null = null;
  let pollingInFlight = false;

  const emitMessage = (message: WidgetConversationMessage) => {
    if (closed) {
      return;
    }

    latestSeq = Math.max(latestSeq, message.seq);
    options.onMessage(message);
  };

  const pollMessages = () => {
    if (closed || pollingInFlight) {
      return;
    }

    pollingInFlight = true;

    void listWidgetMessages(publicKey, {
      visitorSessionId: input.visitorSessionId,
      conversationId: input.conversationId,
      afterSeq: latestSeq,
    }, pollingOptions)
      .then((response) => {
        for (const message of response.messages) {
          emitMessage(message);
        }
      })
      .catch(() => {
        if (!closed) {
          options.onError?.();
        }
      })
      .finally(() => {
        pollingInFlight = false;
      });
  };

  const startPolling = () => {
    if (closed || pollingIntervalId !== null) {
      return;
    }

    const setIntervalImpl = options.setIntervalImpl ?? defaultSetInterval();
    clearPollingInterval = options.clearIntervalImpl ?? defaultClearInterval();
    pollMessages();
    pollingIntervalId = setIntervalImpl(pollMessages, pollIntervalMs);
  };

  streamAbortController = new AbortController();
  void consumeWidgetMessageStream(
    buildWidgetMessageEventsUrl(publicKey, input, options.baseHref),
    options,
    streamAbortController.signal,
    emitMessage,
  ).then(() => {
    if (!closed) startPolling();
  }).catch(() => {
    if (!closed) {
      options.onError?.();
      startPolling();
    }
  });

  return {
    close: () => {
      if (closed) {
        return;
      }

      closed = true;
      streamAbortController?.abort();
      streamAbortController = null;

      if (pollingIntervalId !== null) {
        clearPollingInterval?.(pollingIntervalId);
        pollingIntervalId = null;
        clearPollingInterval = null;
      }
    },
  };
}

export function createWidgetChatMessagesState(
  conversationId: string,
  messages: WidgetConversationMessage[] = [],
): WidgetChatMessagesState {
  return messages.reduce<WidgetChatMessagesState>(
    (state, message) => applyWidgetChatMessage(state, message),
    { conversationId, messages: [], latestSeq: 0 },
  );
}

export function applyWidgetChatMessage(
  state: WidgetChatMessagesState,
  message: WidgetConversationMessage,
): WidgetChatMessagesState {
  if (message.conversationId !== state.conversationId) {
    return state;
  }

  const messages = [...state.messages.filter((existingMessage) => existingMessage.id !== message.id), message]
    .sort((firstMessage, secondMessage) => firstMessage.seq - secondMessage.seq || firstMessage.id.localeCompare(secondMessage.id));

  return {
    conversationId: state.conversationId,
    messages,
    latestSeq: Math.max(state.latestSeq, message.seq),
  };
}

const TYPING_IDLE_MS = 2 * 60_000;

// A missed terminal reply must not keep the conversation in a typing state
// forever. Progress renews only the matching visitor message's deadline.
export function widgetTypingRemainingMs(messages: WidgetConversationMessage[], nowMs = Date.now()): number {
  const pending = new Map<string, number>();
  for (const message of [...messages].sort((a, b) => a.seq - b.seq)) {
    const parent = message.replyToMessageId;
    if (message.sender === 'visitor') {
      pending.set(message.id, Date.parse(message.createdAt));
    } else if (message.kind === 'progress') {
      if (parent && pending.has(parent)) pending.set(parent, Date.parse(message.createdAt));
    } else if (parent) {
      pending.delete(parent);
    } else {
      // Legacy replies lack correlation and resolve the most recent unfinished message.
      const last = [...pending.keys()].pop();
      if (last) pending.delete(last);
    }
  }

  let remaining = 0;
  for (const activity of pending.values()) {
    if (Number.isFinite(activity)) remaining = Math.max(remaining, activity + TYPING_IDLE_MS - nowMs);
  }
  return Math.min(remaining, TYPING_IDLE_MS);
}

export function createWidgetClientMessageId(randomBytes = defaultRandomBytes): string {
  const bytes = randomBytes();

  return `cm_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function buildPollingOptions(options: SubscribeWidgetMessagesOptions): WidgetChatOptions {
  const pollingOptions: WidgetChatOptions = {};

  if (options.baseHref !== undefined) {
    pollingOptions.baseHref = options.baseHref;
  }

  if (options.fetchImpl !== undefined) {
    pollingOptions.fetchImpl = options.fetchImpl;
  }

  if (options.identityToken !== undefined) pollingOptions.identityToken = options.identityToken;
  if (options.embedOrigin !== undefined) pollingOptions.embedOrigin = options.embedOrigin;

  return pollingOptions;
}

function buildWidgetMessagesUrlForPath(
  publicKey: string,
  path: '/messages' | '/messages/events',
  input: MessageReference,
  baseHref: string,
): string {
  const url = new URL(buildWidgetApiUrl(publicKey, path, baseHref));
  url.searchParams.set('visitorSessionId', input.visitorSessionId);
  url.searchParams.set('conversationId', input.conversationId);

  if (input.afterSeq !== undefined) {
    url.searchParams.set('afterSeq', String(input.afterSeq));
  }

  return url.toString();
}

async function getWidgetJson<T>(url: string, options: WidgetChatOptions): Promise<T> {
  const fetchImpl = options.fetchImpl ?? defaultFetch();
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      ...widgetRequestHeaders(options),
    },
    credentials: 'same-origin',
  });

  if (!response.ok) {
    throw new Error(`Widget request failed with status ${response.status}`);
  }

  return (await response.json()) as T;
}

async function postWidgetJson<T>(url: string, payload: unknown, options: WidgetChatOptions): Promise<T> {
  const fetchImpl = options.fetchImpl ?? defaultFetch();
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...widgetRequestHeaders(options),
    },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(`Widget request failed with status ${response.status}`);
  }

  return (await response.json()) as T;
}

async function consumeWidgetMessageStream(
  url: string,
  options: SubscribeWidgetMessagesOptions,
  signal: AbortSignal,
  onMessage: (message: WidgetConversationMessage) => void,
): Promise<void> {
  const fetchImpl = options.fetchImpl ?? defaultFetch();
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: { Accept: 'text/event-stream', ...widgetRequestHeaders(options) },
    credentials: 'same-origin',
    signal,
  });
  if (!response.ok || !response.body) throw new Error(`Widget stream failed with status ${response.status}`);
  options.onReady?.();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (!signal.aborted) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    let boundary = buffer.indexOf('\n\n');
    while (boundary >= 0) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = parseServerSentEvent(frame);
      if (event?.event === 'message') {
        const data = JSON.parse(event.data) as { message?: WidgetConversationMessage };
        if (data.message) onMessage(data.message);
      }
      boundary = buffer.indexOf('\n\n');
    }
    if (done) return;
  }
}

function parseServerSentEvent(frame: string): { event: string; data: string } | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  return data.length > 0 ? { event, data: data.join('\n') } : null;
}

function widgetRequestHeaders(options: { identityToken?: string | null; embedOrigin?: string | null }): Record<string, string> {
  return {
    ...(options.identityToken ? { Authorization: `Bearer ${options.identityToken}` } : {}),
    ...(options.embedOrigin ? { 'X-Panda-Embed-Origin': options.embedOrigin } : {}),
  };
}

function defaultRandomBytes(): Uint8Array {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);

  return bytes;
}
