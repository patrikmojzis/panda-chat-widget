import assert from 'node:assert/strict';
import test from 'node:test';

import type { MessageSender } from './db.ts';
import { createConversationMessageEventEmitter } from './message-events.ts';
import type { ConversationMessage } from './message.ts';
import {
  serializeVisitorMessageEvents,
  shouldOpenLiveVisitorMessageEventStream,
  streamVisitorMessageEvents,
  type VisitorMessageEventStreamRequest,
} from './visitor-message-events.ts';

const FIRST_CREATED_AT = new Date('2026-01-01T00:00:00Z');

test('streamVisitorMessageEvents writes catch-up before live events and cleans up on close', () => {
  const messageEvents = createConversationMessageEventEmitter();
  const chunks: string[] = [];
  const request = createFakeStreamRequest();

  streamVisitorMessageEvents({
    conversationId: 'conversation-a',
    initialMessages: [message({ id: 'message-1', conversationId: 'conversation-a', seq: 1, body: 'Catch-up' })],
    messageEvents,
    response: {
      write: (chunk) => chunks.push(chunk),
    },
    request,
  });

  messageEvents.emit(message({
    id: 'message-2',
    conversationId: 'conversation-a',
    seq: 2,
    sender: 'agent',
    kind: 'progress',
    replyToMessageId: 'message-1',
    body: 'Live',
  }));
  messageEvents.emit(message({ id: 'message-other', conversationId: 'conversation-b', seq: 3, body: 'Other conversation' }));
  request.emit('close');
  messageEvents.emit(message({ id: 'message-3', conversationId: 'conversation-a', seq: 4, body: 'After close' }));

  assert.deepEqual(
    parseServerSentEvents(chunks.join('')).map((event) => {
      const data = event.data as { message: { seq: number; body: string; kind: string; replyToMessageId: string | null } };

      return {
        event: event.event,
        seq: data.message.seq,
        body: data.message.body,
        kind: data.message.kind,
        replyToMessageId: data.message.replyToMessageId,
      };
    }),
    [
      { event: 'message', seq: 1, body: 'Catch-up', kind: 'message', replyToMessageId: null },
      { event: 'message', seq: 2, body: 'Live', kind: 'progress', replyToMessageId: 'message-1' },
    ],
  );
  assert.doesNotMatch(chunks.join(''), /Other conversation|After close/);
});

test('streamVisitorMessageEvents polls the durable ledger, orders messages, and deduplicates local events', async () => {
  const messageEvents = createConversationMessageEventEmitter();
  const chunks: string[] = [];
  const request = createFakeStreamRequest();
  const afterSeqs: number[] = [];
  let pollCount = 0;

  streamVisitorMessageEvents({
    conversationId: 'conversation-a',
    initialMessages: [message({ id: 'message-1', conversationId: 'conversation-a', seq: 1, body: 'Initial' })],
    messageEvents,
    response: { write: (chunk) => chunks.push(chunk) },
    request,
    pollIntervalMs: 5,
    readMessages: async (afterSeq) => {
      afterSeqs.push(afterSeq);
      pollCount += 1;

      return pollCount === 1
        ? [
            message({ id: 'message-3', conversationId: 'conversation-a', seq: 3, body: 'Third' }),
            message({ id: 'message-2', conversationId: 'conversation-a', seq: 2, body: 'Second' }),
          ]
        : [];
    },
  });

  messageEvents.emit(message({ id: 'message-2-local', conversationId: 'conversation-a', seq: 2, body: 'Second local' }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  request.emit('close');

  const events = parseServerSentEvents(chunks.join(''));
  assert.deepEqual(events.map((event) => (event.data as { message: { seq: number } }).message.seq), [1, 2, 3]);
  assert.deepEqual(afterSeqs.slice(0, 2), [2, 3]);
});

test('streamVisitorMessageEvents survives polling failures and stops polling after close', async () => {
  const request = createFakeStreamRequest();
  let polls = 0;

  streamVisitorMessageEvents({
    conversationId: 'conversation-a',
    initialMessages: [],
    messageEvents: createConversationMessageEventEmitter(),
    response: { write: () => undefined },
    request,
    pollIntervalMs: 5,
    readMessages: async () => {
      polls += 1;
      throw new Error('temporary database failure');
    },
  });

  await new Promise((resolve) => setTimeout(resolve, 15));
  request.emit('aborted');
  const pollsAtClose = polls;
  await new Promise((resolve) => setTimeout(resolve, 15));

  assert.ok(pollsAtClose > 0);
  assert.equal(polls, pollsAtClose);
});

test('streamVisitorMessageEvents preserves the reconnect cursor when initial catch-up is empty', async () => {
  const request = createFakeStreamRequest();
  const afterSeqs: number[] = [];

  streamVisitorMessageEvents({
    conversationId: 'conversation-a',
    initialMessages: [],
    afterSeq: 42,
    messageEvents: createConversationMessageEventEmitter(),
    response: { write: () => undefined },
    request,
    pollIntervalMs: 5,
    readMessages: async (afterSeq) => {
      afterSeqs.push(afterSeq);
      return [];
    },
  });

  await new Promise((resolve) => setTimeout(resolve, 12));
  request.emit('close');

  assert.equal(afterSeqs[0], 42);
});

test('serializeVisitorMessageEvents emits a ready event when no catch-up messages exist', () => {
  assert.deepEqual(parseServerSentEvents(serializeVisitorMessageEvents([])), [{ event: 'ready', data: {} }]);
});

test('shouldOpenLiveVisitorMessageEventStream recognizes EventSource accept headers only', () => {
  assert.equal(shouldOpenLiveVisitorMessageEventStream('text/event-stream'), true);
  assert.equal(shouldOpenLiveVisitorMessageEventStream('text/html, text/event-stream;q=0.9'), true);
  assert.equal(shouldOpenLiveVisitorMessageEventStream(['application/json', 'text/event-stream']), true);
  assert.equal(shouldOpenLiveVisitorMessageEventStream(undefined), false);
  assert.equal(shouldOpenLiveVisitorMessageEventStream('application/json'), false);
});

type FakeStreamRequest = VisitorMessageEventStreamRequest & {
  emit: (event: 'aborted' | 'close') => void;
};

function createFakeStreamRequest(): FakeStreamRequest {
  const listeners: Partial<Record<'aborted' | 'close', Array<() => void>>> = {};

  return {
    on: (event, listener) => {
      listeners[event] = [...(listeners[event] ?? []), listener];
    },
    emit: (event) => {
      for (const listener of listeners[event] ?? []) {
        listener();
      }
    },
  };
}

type ParsedServerSentEvent = {
  event: string;
  data: unknown;
};

function parseServerSentEvents(body: string): ParsedServerSentEvent[] {
  return body
    .trim()
    .split('\n\n')
    .filter((block) => block.length > 0)
    .map((block) => {
      const [eventLine, dataLine] = block.split('\n');

      if (eventLine === undefined || dataLine === undefined) {
        throw new Error('invalid SSE event block');
      }

      assert.match(eventLine, /^event: /);
      assert.match(dataLine, /^data: /);

      return {
        event: eventLine.slice('event: '.length),
        data: JSON.parse(dataLine.slice('data: '.length)),
      };
    });
}

type MessageInput = {
  id: string;
  conversationId: string;
  seq: number;
  sender?: MessageSender;
  kind?: 'message' | 'progress';
  replyToMessageId?: string | null;
  clientMessageId?: string | null;
  body: string;
};

function message(input: MessageInput): ConversationMessage {
  return {
    id: input.id,
    conversationId: input.conversationId,
    seq: input.seq,
    sender: input.sender ?? 'visitor',
    kind: input.kind ?? 'message',
    replyToMessageId: input.replyToMessageId ?? null,
    clientMessageId: input.clientMessageId ?? null,
    body: input.body,
    createdAt: FIRST_CREATED_AT,
  };
}
