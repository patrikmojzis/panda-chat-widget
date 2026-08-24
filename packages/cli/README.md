# `@panda-chat-widget/cli`

Standalone Node.js CLI for submitting authenticated, correlated agent progress and terminal replies to a Panda Chat Widget deployment. It has no runtime dependencies and does not require the widget server repository, Panda Agent, a harness, or database access.

## Install

Once the package has been published:

```sh
npm install --global @panda-chat-widget/cli
```

Node.js 22 or newer is required.

Before publication, build this workspace package and install the tarball produced by `npm pack`.

## Configure

Set the exact reply endpoint and its server-side bearer token:

```sh
export CHAT_WIDGET_REPLY_API_URL=https://chat.example.com/api/integrations/panda/v1/replies
export CHAT_WIDGET_REPLY_API_TOKEN='pcwr_replace-with-the-one-time-widget-token'
```

Use `--token-file` instead of the environment variable when a mounted secret file is available. There is deliberately no token command-line flag because process arguments and shell history are poor places for credentials.

The legacy `PANDA_REPLY_API_URL` and `PANDA_REPLY_API_TOKEN` names remain accepted, but the `CHAT_WIDGET_...` names work inside Panda's reserved environment-variable policy.

## Progress

Build a durable progress message from any dispatch envelope containing the V1 `correlationIds` object:

```sh
panda-widget progress --dispatch visitor-dispatch.json --text 'Checking the dashboard now.'
panda-widget progress --dispatch visitor-dispatch.json --text-file progress.md --id pg_dashboard-1
```

When `--id` is omitted, the CLI generates one `pg_...` ID and keeps it stable across its internal HTTP retries. Every dry-run, success, or failure JSON object includes `progressId`, so a caller can pass that value back through `--id` when retrying from another process.

Exact progress payloads are also supported:

```sh
panda-widget progress --input - < progress.json
```

Progress is durable transcript history and does not complete the visitor request.

## Reply

Build the reply from any dispatch envelope containing the V1 `correlationIds` object:

```sh
panda-widget reply --dispatch visitor-dispatch.json --text-file reply.md
```

Or submit an exact `panda-chat-widget.reply` V1 payload from stdin:

```sh
panda-widget reply --input - < reply.json
```

`reply` remains the implicit terminal action; there is no required `final` flag. The CLI emits one compact JSON object on stdout and returns exit code `0` for a newly accepted message or idempotent replay. Transient network failures, timeouts, HTTP 408/425/429, and selected 5xx responses are retried. Validation, authentication, not-found, limit, and correlation conflicts are not retried.

Use `--dry-run` to validate and print the request without sending it or requiring API credentials.
