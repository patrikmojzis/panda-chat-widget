#!/usr/bin/env node

import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  buildPandaProgressRequest,
  buildPandaReplyRequest,
  createPandaProgressId,
  normalizeReplyToken,
  PANDA_PROGRESS_KIND,
  PANDA_REPLY_CLI_VERSION,
  parsePandaProgressRequest,
  parsePandaReplyRequest,
  sendPandaProgress,
  sendPandaReply,
  validateReplyApiUrl,
  type PandaAgentMessageRequest,
  type PandaReplyFetch,
} from './index.js';

export type CliDependencies = {
  env?: NodeJS.ProcessEnv;
  fetch?: PandaReplyFetch;
  readFile?: (path: string, encoding: BufferEncoding) => Promise<string>;
  readStdin?: () => Promise<string>;
  sleep?: (milliseconds: number) => Promise<void>;
  stdout?: { write(value: string): unknown };
  stderr?: { write(value: string): unknown };
  randomBytes?: () => Uint8Array;
};

type AgentMessageCommand = 'reply' | 'progress';

type AgentMessageArguments = {
  input?: string;
  dispatch?: string;
  text?: string;
  textFile?: string;
  id?: string;
  url?: string;
  tokenFile?: string;
  maxAttempts: number;
  timeoutMs: number;
  dryRun: boolean;
};

export async function runCli(argv: readonly string[], dependencies: CliDependencies = {}): Promise<number> {
  const stdout = dependencies.stdout ?? process.stdout;
  const stderr = dependencies.stderr ?? process.stderr;

  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    stdout.write(`${usage()}\n`);
    return 0;
  }

  if (argv.includes('--version') || argv.includes('-v')) {
    stdout.write(`${PANDA_REPLY_CLI_VERSION}\n`);
    return 0;
  }

  if (argv[0] !== 'reply' && argv[0] !== 'progress') {
    stderr.write(`Unknown command: ${argv[0] ?? ''}\n\n${usage()}\n`);
    return 2;
  }

  const command = argv[0];
  let progressId: string | undefined;

  try {
    const args = parseAgentMessageArguments(command, argv.slice(1));
    const request = await resolveRequest(command, args, dependencies);
    progressId = request.kind === PANDA_PROGRESS_KIND ? request.progress.id : undefined;
    const env = dependencies.env ?? process.env;
    const configuredUrl = args.url ?? env.CHAT_WIDGET_REPLY_API_URL ?? env.PANDA_REPLY_API_URL;

    if (args.dryRun) {
      const url = configuredUrl ? validateReplyApiUrl(configuredUrl) : null;
      writeJson(stdout, { ok: true, dryRun: true, url, ...(progressId ? { progressId } : {}), request });
      return 0;
    }

    if (!configuredUrl) {
      throw new CliError('missing_api_url', 3);
    }

    const url = validateReplyApiUrl(configuredUrl);
    const token = await resolveToken(args, dependencies);
    const sendOptions = {
      url,
      token,
      maxAttempts: args.maxAttempts,
      timeoutMs: args.timeoutMs,
    };
    const sendDependencies = {
      ...(dependencies.fetch ? { fetch: dependencies.fetch } : {}),
      ...(dependencies.sleep ? { sleep: dependencies.sleep } : {}),
    };
    const result = request.kind === PANDA_PROGRESS_KIND
      ? await sendPandaProgress({ ...sendOptions, request }, sendDependencies)
      : await sendPandaReply({ ...sendOptions, request }, sendDependencies);

    if (result.ok) {
      writeJson(stdout, {
        ok: true,
        kind: `panda-chat-widget.${command}-cli`,
        ...(progressId ? { progressId } : {}),
        status: result.status,
        attempts: result.attempts,
        replayed: result.response.replayed,
        message: result.response.message,
      });
      return 0;
    }

    writeJson(stdout, {
      ok: false,
      kind: `panda-chat-widget.${command}-cli`,
      ...(progressId ? { progressId } : {}),
      category: result.category,
      ...(result.status === undefined ? {} : { status: result.status }),
      attempts: result.attempts,
      retriable: result.retriable,
      reason: result.reason,
      ...(result.response === undefined ? {} : { response: result.response }),
    });
    return result.category === 'transport_error' ? 5 : 4;
  } catch (error) {
    const failure = toCliFailure(error);
    writeJson(stdout, {
      ok: false,
      kind: `panda-chat-widget.${command}-cli`,
      ...(progressId ? { progressId } : {}),
      category: failure.exitCode === 3 ? 'configuration_error' : 'usage_error',
      reason: failure.reason,
    });
    return failure.exitCode;
  }
}

function parseAgentMessageArguments(
  command: AgentMessageCommand,
  argv: readonly string[],
): AgentMessageArguments {
  const result: AgentMessageArguments = { maxAttempts: 3, timeoutMs: 10_000, dryRun: false };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === '--dry-run') {
      result.dryRun = true;
      continue;
    }

    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw new CliError(`missing_value_for_${argument?.replace(/^--/, '') ?? 'argument'}`, 2);
    }

    if (argument === '--input') result.input = value;
    else if (argument === '--dispatch') result.dispatch = value;
    else if (argument === '--text') result.text = value;
    else if (argument === '--text-file') result.textFile = value;
    else if (argument === '--id') result.id = value;
    else if (argument === '--url') result.url = value;
    else if (argument === '--token-file') result.tokenFile = value;
    else if (argument === '--max-attempts') result.maxAttempts = parseInteger(value, 'invalid_max_attempts');
    else if (argument === '--timeout-ms') result.timeoutMs = parseInteger(value, 'invalid_timeout_ms');
    else throw new CliError(`unknown_option_${argument?.replace(/^--/, '') ?? 'argument'}`, 2);

    index += 1;
  }

  const exactInput = result.input !== undefined;
  const builtInput = result.dispatch !== undefined || result.text !== undefined || result.textFile !== undefined;

  if (exactInput === builtInput) {
    throw new CliError('choose_input_or_dispatch_with_text', 2);
  }

  if (command === 'reply' && result.id !== undefined) {
    throw new CliError('id_is_only_valid_for_progress', 2);
  }

  if (exactInput && result.id !== undefined) {
    throw new CliError('id_requires_dispatch', 2);
  }

  if (builtInput && (!result.dispatch || Number(result.text !== undefined) + Number(result.textFile !== undefined) !== 1)) {
    throw new CliError('dispatch_requires_exactly_one_text_source', 2);
  }

  const stdinUses = [result.input, result.dispatch, result.textFile].filter((value) => value === '-').length;
  if (stdinUses > 1) {
    throw new CliError('stdin_can_only_be_used_once', 2);
  }

  return result;
}

async function resolveRequest(
  command: AgentMessageCommand,
  args: AgentMessageArguments,
  dependencies: CliDependencies,
): Promise<PandaAgentMessageRequest> {
  if (args.input) {
    const input = parseJson(await readSource(args.input, dependencies), 'invalid_input_json');
    return command === 'progress' ? parsePandaProgressRequest(input) : parsePandaReplyRequest(input);
  }

  const dispatch = parseJson(await readSource(args.dispatch as string, dependencies), 'invalid_dispatch_json');
  const text = args.text ?? (await readSource(args.textFile as string, dependencies));
  if (command === 'progress') {
    const id = args.id ?? createPandaProgressId(dependencies.randomBytes);
    return buildPandaProgressRequest(dispatch, text, id);
  }
  return buildPandaReplyRequest(dispatch, text);
}

async function resolveToken(args: AgentMessageArguments, dependencies: CliDependencies): Promise<string> {
  const env = dependencies.env ?? process.env;
  const envToken = env.CHAT_WIDGET_REPLY_API_TOKEN ?? env.PANDA_REPLY_API_TOKEN;

  if (args.tokenFile && envToken) {
    throw new CliError('choose_token_file_or_environment', 3);
  }

  const token = args.tokenFile ? await readSource(args.tokenFile, dependencies) : envToken;
  if (!token) {
    throw new CliError('missing_api_token', 3);
  }

  try {
    return normalizeReplyToken(token);
  } catch {
    throw new CliError('invalid_api_token', 3);
  }
}

async function readSource(path: string, dependencies: CliDependencies): Promise<string> {
  if (path === '-') {
    return (dependencies.readStdin ?? readAllStdin)();
  }

  return (dependencies.readFile ?? readFile)(path, 'utf8');
}

function parseJson(value: string, reason: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new CliError(reason, 2);
  }
}

function parseInteger(value: string, reason: string): number {
  if (!/^\d+$/.test(value)) {
    throw new CliError(reason, 2);
  }

  return Number(value);
}

function toCliFailure(error: unknown): { reason: string; exitCode: 2 | 3 } {
  if (error instanceof CliError) {
    return { reason: error.reason, exitCode: error.exitCode };
  }

  if (error instanceof Error) {
    if (error.message === 'invalid_api_url' || error.message === 'insecure_api_url' || error.message === 'invalid_api_token') {
      return { reason: error.message, exitCode: 3 };
    }

    if (error.message.startsWith('ENOENT:')) {
      return { reason: 'input_file_not_found', exitCode: 2 };
    }

    return { reason: error.message, exitCode: 2 };
  }

  return { reason: 'unexpected_cli_error', exitCode: 2 };
}

function writeJson(stream: { write(value: string): unknown }, value: unknown): void {
  stream.write(`${JSON.stringify(value)}\n`);
}

async function readAllStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function usage(): string {
  return `panda-widget ${PANDA_REPLY_CLI_VERSION}

Submit correlated agent progress or a terminal reply to Panda Chat Widget.

Usage:
  panda-widget reply --input <reply.json|-> [options]
  panda-widget reply --dispatch <dispatch.json|-> (--text <text> | --text-file <path|->) [options]
  panda-widget progress --input <progress.json|-> [options]
  panda-widget progress --dispatch <dispatch.json|-> (--text <text> | --text-file <path|->) [--id <pg_id>] [options]

Options:
  --url <url>             Reply API URL (or CHAT_WIDGET_REPLY_API_URL)
  --token-file <path>     Read bearer token from a file (or CHAT_WIDGET_REPLY_API_TOKEN)
  --id <pg_id>            Stable progress id; generated once when omitted
  --max-attempts <1-10>   Total attempts for transient failures (default: 3)
  --timeout-ms <ms>       Per-attempt timeout, 100-120000 (default: 10000)
  --dry-run               Validate and print the request without sending or requiring auth
  --help                   Show help
  --version                Show version

Exit codes: 0 success, 2 input/usage, 3 configuration/auth, 4 API rejection, 5 exhausted transport retries.`;
}

class CliError extends Error {
  constructor(
    readonly reason: string,
    readonly exitCode: 2 | 3,
  ) {
    super(reason);
  }
}

if (isMainModule()) {
  process.exitCode = await runCli(process.argv.slice(2));
}

function isMainModule(): boolean {
  const entryPath = process.argv[1];

  if (!entryPath) {
    return false;
  }

  try {
    return realpathSync(entryPath) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}
