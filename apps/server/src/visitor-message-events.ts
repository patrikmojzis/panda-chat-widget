import type { ConversationMessageEventEmitter, ConversationMessageEventSubscription } from './message-events.ts';
import type { ConversationMessage } from './message.ts';

export const VISITOR_MESSAGE_EVENT_STREAM_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
} as const;

type ServerSentEventInput = {
  event: string;
  data: unknown;
};

export type VisitorMessageEventStreamResponse = {
  write: (chunk: string) => unknown;
};

export type VisitorMessageEventStreamRequest = {
  on: (event: 'aborted' | 'close', listener: () => void) => unknown;
};

export type StreamVisitorMessageEventsInput = {
  conversationId: string;
  initialMessages: ConversationMessage[];
  messageEvents: ConversationMessageEventEmitter;
  response: VisitorMessageEventStreamResponse;
  request: VisitorMessageEventStreamRequest;
  afterSeq?: number;
  readMessages?: (afterSeq: number) => Promise<ConversationMessage[]>;
  pollIntervalMs?: number;
};

const DEFAULT_DATABASE_POLL_INTERVAL_MS = 1_000;

export function shouldOpenLiveVisitorMessageEventStream(acceptHeader: string | string[] | undefined): boolean {
  const headerValue = Array.isArray(acceptHeader) ? acceptHeader.join(',') : (acceptHeader ?? '');

  return headerValue.toLowerCase().includes('text/event-stream');
}

export function streamVisitorMessageEvents(input: StreamVisitorMessageEventsInput): ConversationMessageEventSubscription {
  input.response.write(serializeVisitorMessageEvents(input.initialMessages));
  let latestSeq = input.initialMessages.reduce(
    (latest, message) => Math.max(latest, message.seq),
    input.afterSeq ?? 0,
  );
  let closed = false;
  let pollInFlight = false;

  const writeMessage = (message: ConversationMessage) => {
    if (closed || message.seq <= latestSeq) return;

    latestSeq = message.seq;
    input.response.write(serializeServerSentEvent({ event: 'message', data: { message } }));
  };

  const subscription = input.messageEvents.subscribe(input.conversationId, (event) => {
    writeMessage(event.message);
  });
  const pollTimer = input.readMessages
    ? setInterval(() => {
        if (closed || pollInFlight) return;

        pollInFlight = true;
        void input.readMessages?.(latestSeq)
          .then((messages) => {
            for (const message of [...messages].sort((left, right) => left.seq - right.seq)) {
              writeMessage(message);
            }
          })
          .catch(() => undefined)
          .finally(() => {
            pollInFlight = false;
          });
      }, input.pollIntervalMs ?? DEFAULT_DATABASE_POLL_INTERVAL_MS)
    : undefined;

  pollTimer?.unref();

  const close = () => {
    if (closed) {
      return;
    }

    closed = true;
    subscription.close();
    if (pollTimer) clearInterval(pollTimer);
  };

  input.request.on('aborted', close);
  input.request.on('close', close);

  return { close };
}

export function serializeVisitorMessageEvents(messages: ConversationMessage[]): string {
  if (messages.length === 0) {
    return serializeServerSentEvent({ event: 'ready', data: {} });
  }

  return messages
    .map((message) => serializeServerSentEvent({ event: 'message', data: { message } }))
    .join('');
}

function serializeServerSentEvent(input: ServerSentEventInput): string {
  return `event: ${input.event}\ndata: ${JSON.stringify(input.data)}\n\n`;
}
