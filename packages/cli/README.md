# `@panda-chat-widget/cli`

Standalone Node.js CLI for submitting authenticated, correlated agent replies to a Panda Chat Widget deployment. It has no runtime dependencies and does not require the widget server repository, Panda Agent, a harness, or database access.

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
export PANDA_REPLY_API_URL=https://chat.example.com/api/integrations/panda/v1/replies
export PANDA_REPLY_API_TOKEN='pcwr_replace-with-the-one-time-widget-token'
```

Use `--token-file` instead of the environment variable when a mounted secret file is available. There is deliberately no token command-line flag because process arguments and shell history are poor places for credentials.

## Reply

Build the reply from any dispatch envelope containing the V1 `correlationIds` object:

```sh
panda-widget reply --dispatch visitor-dispatch.json --text-file reply.md
```

Or submit an exact `panda-chat-widget.reply` V1 payload from stdin:

```sh
panda-widget reply --input - < reply.json
```

The CLI emits one compact JSON object on stdout. It returns exit code `0` for a newly accepted reply and an idempotent replay. Transient network failures, timeouts, HTTP 408/425/429, and selected 5xx responses are retried. Validation, authentication, not-found, and correlation conflicts are not retried.

Use `--dry-run` to validate and print the request without sending it or requiring API credentials.
