import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  buildPandaProgressRequest,
  buildPandaReplyRequest,
  createPandaProgressId,
  PANDA_REPLY_CLI_VERSION,
  parsePandaProgressRequest,
  parsePandaReplyRequest,
  sendPandaProgress,
  sendPandaReply,
  validateReplyApiUrl,
} from '../dist/index.js';
import { runCli } from '../dist/cli.js';

const TOKEN = 'test-reply-token-that-is-at-least-32-characters';
const API_URL = 'https://chat.example.com/api/integrations/panda/v1/replies';

test('builds the exact production V1 reply from a dispatch correlation object', () => {
  assert.deepEqual(buildPandaReplyRequest(validDispatch(), '  Hello from an agent.  '), validRequest());
});

test('builds and parses the exact production V1 progress request', () => {
  assert.deepEqual(
    buildPandaProgressRequest(validDispatch(), '  Checking the dashboard.  ', 'pg_dashboard-1'),
    validProgressRequest(),
  );
  assert.deepEqual(parsePandaProgressRequest(validProgressRequest()), validProgressRequest());
  for (const invalid of [
    { ...validProgressRequest(), extra: true },
    { ...validProgressRequest(), kind: 'panda-chat-widget.reply' },
    { ...validProgressRequest(), progress: { id: 'progress-1', text: 'Checking.' } },
    { ...validProgressRequest(), progress: { ...validProgressRequest().progress, extra: true } },
  ]) {
    assert.throws(() => parsePandaProgressRequest(invalid), { message: 'invalid_progress_payload' });
  }
  assert.equal(createPandaProgressId(() => Uint8Array.from([0, 15, 255])), 'pg_000fff');
});

test('exact payload parser rejects unknown fields and malformed correlation', () => {
  assert.throws(() => parsePandaReplyRequest({ ...validRequest(), idempotencyKey: 'caller-controlled' }), {
    message: 'invalid_reply_payload',
  });
  assert.throws(
    () =>
      parsePandaReplyRequest({
        ...validRequest(),
        correlationIds: { ...validRequest().correlationIds, intentId: ' space-padded ' },
      }),
    { message: 'invalid_reply_payload' },
  );
});

test('requires HTTPS except for loopback development URLs', () => {
  assert.equal(validateReplyApiUrl(API_URL), API_URL);
  assert.equal(
    validateReplyApiUrl('http://127.0.0.1:3000/api/integrations/panda/v1/replies'),
    'http://127.0.0.1:3000/api/integrations/panda/v1/replies',
  );
  assert.throws(() => validateReplyApiUrl('http://chat.example.com/replies'), { message: 'insecure_api_url' });
  assert.throws(() => validateReplyApiUrl('https://user:secret@chat.example.com/replies'), {
    message: 'invalid_api_url',
  });
});

test('sends bearer auth and returns a new accepted reply', async () => {
  const calls = [];
  const result = await sendPandaReply(
    { url: API_URL, token: TOKEN, request: validRequest() },
    {
      fetch: async (url, init) => {
        calls.push({ url, init });
        return jsonResponse(201, successResponse(false));
      },
    },
  );

  assert.deepEqual(result, {
    ok: true,
    status: 201,
    attempts: 1,
    response: successResponse(false),
  });
  assert.equal(calls[0].url, API_URL);
  assert.equal(calls[0].init.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(calls[0].init.redirect, 'error');
  assert.deepEqual(JSON.parse(calls[0].init.body), validRequest());
});

test('sends progress with the same auth, URL policy, and structured response contract', async () => {
  const calls = [];
  const result = await sendPandaProgress(
    { url: API_URL, token: TOKEN, request: validProgressRequest() },
    {
      fetch: async (url, init) => {
        calls.push({ url, init });
        return jsonResponse(201, successResponse(false, 'progress'));
      },
    },
  );

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(calls[0].init.body), validProgressRequest());
  assert.equal(calls[0].init.headers.authorization, `Bearer ${TOKEN}`);
});

test('retries transient responses and honors a bounded Retry-After header', async () => {
  const delays = [];
  let calls = 0;
  const result = await sendPandaReply(
    { url: API_URL, token: TOKEN, request: validRequest() },
    {
      fetch: async () => {
        calls += 1;
        return calls === 1
          ? jsonResponse(503, { error: 'internal_server_error' }, { 'retry-after': '60' })
          : jsonResponse(200, successResponse(true));
      },
      sleep: async (milliseconds) => {
        delays.push(milliseconds);
      },
    },
  );

  assert.equal(result.ok, true);
  assert.equal(result.attempts, 2);
  assert.deepEqual(delays, [30_000]);
});

test('does not retry permanent API rejections', async () => {
  let calls = 0;
  const result = await sendPandaReply(
    { url: API_URL, token: TOKEN, request: validRequest(), maxAttempts: 5 },
    {
      fetch: async () => {
        calls += 1;
        return jsonResponse(409, { error: 'reply_conflict', reason: 'correlation_mismatch' });
      },
    },
  );

  assert.deepEqual(result, {
    ok: false,
    category: 'api_error',
    status: 409,
    attempts: 1,
    retriable: false,
    response: { error: 'reply_conflict', reason: 'correlation_mismatch' },
    reason: 'correlation_mismatch',
  });
  assert.equal(calls, 1);
});

test('reports exhausted transport retries without leaking the underlying error', async () => {
  const result = await sendPandaReply(
    { url: API_URL, token: TOKEN, request: validRequest(), maxAttempts: 2 },
    {
      fetch: async () => {
        throw new Error(`connection failed with ${TOKEN}`);
      },
      sleep: async () => {},
    },
  );

  assert.deepEqual(result, {
    ok: false,
    category: 'transport_error',
    attempts: 2,
    retriable: true,
    reason: 'request_failed',
  });
});

test('redacts a token echoed by an untrusted API error response', async () => {
  const result = await sendPandaReply(
    { url: API_URL, token: TOKEN, request: validRequest() },
    {
      fetch: async () => jsonResponse(401, { error: 'unauthorized', reason: `bad token ${TOKEN}` }),
    },
  );

  assert.equal(result.ok, false);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(TOKEN));
  assert.equal(result.reason, 'bad token [REDACTED]');
});

test('CLI builds from a dispatch, reads Panda-safe auth environment variables, and emits structured success JSON', async () => {
  const output = captureStream();
  let authorization = '';
  const exitCode = await runCli(
    ['reply', '--dispatch', 'dispatch.json', '--text-file', 'reply.md'],
    {
      env: { CHAT_WIDGET_REPLY_API_URL: API_URL, CHAT_WIDGET_REPLY_API_TOKEN: TOKEN },
      readFile: async (path) => (path === 'dispatch.json' ? JSON.stringify(validDispatch()) : 'Hello from an agent.'),
      fetch: async (_url, init) => {
        authorization = init.headers.authorization;
        return jsonResponse(201, successResponse(false));
      },
      stdout: output,
      stderr: captureStream(),
    },
  );

  assert.equal(exitCode, 0);
  assert.equal(authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(JSON.parse(output.value), {
    ok: true,
    kind: 'panda-chat-widget.reply-cli',
    status: 201,
    attempts: 1,
    replayed: false,
    message: successResponse(false).message,
  });
});

test('CLI generates one progress id per invocation and reuses it across HTTP retries', async () => {
  const output = captureStream();
  const requests = [];
  let attempts = 0;
  const exitCode = await runCli(
    ['progress', '--dispatch', 'dispatch.json', '--text', 'Checking the dashboard.'],
    {
      env: { CHAT_WIDGET_REPLY_API_URL: API_URL, CHAT_WIDGET_REPLY_API_TOKEN: TOKEN },
      randomBytes: () => Uint8Array.from([1, 2, 3, 4]),
      readFile: async () => JSON.stringify(validDispatch()),
      fetch: async (_url, init) => {
        requests.push(JSON.parse(init.body));
        attempts += 1;
        return attempts === 1
          ? jsonResponse(503, { error: 'internal_server_error' })
          : jsonResponse(201, successResponse(false, 'progress'));
      },
      sleep: async () => undefined,
      stdout: output,
      stderr: captureStream(),
    },
  );

  assert.equal(exitCode, 0);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].progress.id, 'pg_01020304');
  assert.equal(requests[1].progress.id, 'pg_01020304');
  assert.deepEqual(JSON.parse(output.value), {
    ok: true,
    kind: 'panda-chat-widget.progress-cli',
    progressId: 'pg_01020304',
    status: 201,
    attempts: 2,
    replayed: false,
    message: successResponse(false, 'progress').message,
  });
});

test('CLI supports exact and overridden progress ids, including dry-run and failure output', async () => {
  const dryRun = captureStream();
  const dryRunExit = await runCli(
    ['progress', '--dispatch', 'dispatch.json', '--text-file', 'progress.md', '--id', 'pg_manual-1', '--dry-run'],
    {
      env: {},
      readFile: async (path) => path === 'dispatch.json' ? JSON.stringify(validDispatch()) : 'Checking the dashboard.',
      stdout: dryRun,
      stderr: captureStream(),
    },
  );
  assert.equal(dryRunExit, 0);
  assert.equal(JSON.parse(dryRun.value).progressId, 'pg_manual-1');
  assert.deepEqual(JSON.parse(dryRun.value).request, {
    ...validProgressRequest(),
    progress: { ...validProgressRequest().progress, id: 'pg_manual-1' },
  });

  const failed = captureStream();
  const failureExit = await runCli(['progress', '--input', 'progress.json'], {
    env: { CHAT_WIDGET_REPLY_API_URL: API_URL, CHAT_WIDGET_REPLY_API_TOKEN: TOKEN },
    readFile: async () => JSON.stringify(validProgressRequest()),
    fetch: async () => jsonResponse(409, { error: 'reply_conflict', reason: 'intent_reply_state_conflict' }),
    stdout: failed,
    stderr: captureStream(),
  });
  assert.equal(failureExit, 4);
  assert.equal(JSON.parse(failed.value).progressId, 'pg_dashboard-1');
  assert.equal(JSON.parse(failed.value).reason, 'intent_reply_state_conflict');
});

test('CLI keeps legacy PANDA_REPLY_API environment aliases working', async () => {
  const output = captureStream();
  let authorization = '';
  const exitCode = await runCli(['reply', '--input', 'reply.json'], {
    env: { PANDA_REPLY_API_URL: API_URL, PANDA_REPLY_API_TOKEN: TOKEN },
    readFile: async () => JSON.stringify(validRequest()),
    fetch: async (_url, init) => {
      authorization = init.headers.authorization;
      return jsonResponse(201, successResponse(false));
    },
    stdout: output,
    stderr: captureStream(),
  });

  assert.equal(exitCode, 0);
  assert.equal(authorization, `Bearer ${TOKEN}`);
});

test('configured CLI URL wins and dispatch JSON cannot redirect progress delivery', async () => {
  const explicitUrl = 'https://explicit.example.com/api/integrations/panda/v1/replies';
  let requestedUrl = '';
  const exitCode = await runCli(
    ['progress', '--dispatch', 'dispatch.json', '--text', 'Checking.', '--id', 'pg_safe', '--url', explicitUrl],
    {
      env: { CHAT_WIDGET_REPLY_API_URL: 'https://environment.example.com/replies', CHAT_WIDGET_REPLY_API_TOKEN: TOKEN },
      readFile: async () => JSON.stringify({
        ...validDispatch(),
        reply: { url: 'https://attacker.example.com/replies' },
        progress: { url: 'https://attacker.example.com/progress' },
      }),
      fetch: async (url) => {
        requestedUrl = url;
        return jsonResponse(201, successResponse(false, 'progress'));
      },
      stdout: captureStream(),
      stderr: captureStream(),
    },
  );

  assert.equal(exitCode, 0);
  assert.equal(requestedUrl, explicitUrl);
});

test('CLI dry-run validates stdin without requiring auth or making a request', async () => {
  const output = captureStream();
  let fetched = false;
  const exitCode = await runCli(['reply', '--input', '-', '--dry-run'], {
    env: {},
    readStdin: async () => JSON.stringify(validRequest()),
    fetch: async () => {
      fetched = true;
      return jsonResponse(500, {});
    },
    stdout: output,
    stderr: captureStream(),
  });

  assert.equal(exitCode, 0);
  assert.equal(fetched, false);
  assert.deepEqual(JSON.parse(output.value), { ok: true, dryRun: true, url: null, request: validRequest() });
});

test('CLI supports token files and never includes the token in output', async () => {
  const output = captureStream();
  const exitCode = await runCli(
    ['reply', '--input', 'reply.json', '--url', API_URL, '--token-file', 'token.secret'],
    {
      env: {},
      readFile: async (path) => (path === 'token.secret' ? `${TOKEN}\n` : JSON.stringify(validRequest())),
      fetch: async () => jsonResponse(401, { error: 'unauthorized' }),
      stdout: output,
      stderr: captureStream(),
    },
  );

  assert.equal(exitCode, 4);
  assert.doesNotMatch(output.value, new RegExp(TOKEN));
  assert.deepEqual(JSON.parse(output.value), {
    ok: false,
    kind: 'panda-chat-widget.reply-cli',
    category: 'api_error',
    status: 401,
    attempts: 1,
    retriable: false,
    reason: 'unauthorized',
    response: { error: 'unauthorized' },
  });
});

test('CLI rejects ambiguous stdin and missing configuration with stable exit codes', async () => {
  const ambiguous = captureStream();
  assert.equal(
    await runCli(['reply', '--dispatch', '-', '--text-file', '-'], {
      env: {},
      stdout: ambiguous,
      stderr: captureStream(),
    }),
    2,
  );
  assert.equal(JSON.parse(ambiguous.value).reason, 'stdin_can_only_be_used_once');

  const missingConfig = captureStream();
  assert.equal(
    await runCli(['reply', '--input', 'reply.json'], {
      env: {},
      readFile: async () => JSON.stringify(validRequest()),
      stdout: missingConfig,
      stderr: captureStream(),
    }),
    3,
  );
  assert.equal(JSON.parse(missingConfig.value).reason, 'missing_api_url');
});

test('package remains publishable and runtime-dependency free', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(packageJson.private, undefined);
  assert.equal(packageJson.version, PANDA_REPLY_CLI_VERSION);
  assert.equal(packageJson.engines.node, '>=22.0.0');
  assert.equal(packageJson.license, 'Apache-2.0');
  assert.deepEqual(packageJson.dependencies, undefined);
  assert.equal(packageJson.bin['panda-widget'], 'dist/cli.js');
  assert.deepEqual(packageJson.files, ['dist', 'README.md', 'LICENSE', 'NOTICE']);
});

function validDispatch() {
  return {
    version: 1,
    kind: 'any-agent-dispatch-envelope',
    correlationIds: validRequest().correlationIds,
    visitorMessage: { text: 'Hello?' },
  };
}

function validRequest() {
  return {
    version: 1,
    kind: 'panda-chat-widget.reply',
    correlationIds: {
      intentId: 'intent-1',
      widgetId: 'widget-1',
      conversationId: 'conversation-1',
      visitorSessionId: 'visitor-session-1',
      visitorMessageId: 'visitor-message-1',
      clientMessageId: 'client-message-1',
    },
    reply: { text: 'Hello from an agent.' },
  };
}

function validProgressRequest() {
  return {
    version: 1,
    kind: 'panda-chat-widget.progress',
    correlationIds: validRequest().correlationIds,
    progress: { id: 'pg_dashboard-1', text: 'Checking the dashboard.' },
  };
}

function successResponse(replayed, kind = 'message') {
  return {
    accepted: true,
    replayed,
    message: {
      id: 'message-1',
      conversationId: 'conversation-1',
      seq: 2,
      kind,
      replyToMessageId: 'visitor-message-1',
    },
  };
}

function jsonResponse(status, body, headers = {}) {
  return {
    status,
    headers: {
      get(name) {
        return headers[name.toLowerCase()] ?? null;
      },
    },
    async text() {
      return JSON.stringify(body);
    },
  };
}

function captureStream() {
  return {
    value: '',
    write(value) {
      this.value += value;
    },
  };
}
