# Panda Chat Widget

Embeddable multi-tenant chat widget with a protected owner console, durable PostgreSQL message ledger, Panda Gateway delivery, SSE updates, and a standalone agent-message CLI.

Each widget connects to its owner’s Panda Gateway. Gateway URLs, event types, and OAuth credentials are configured per widget in the dashboard; they are never global deployment routing settings.

## Requirements

- Node.js 24 (`>=24.0.0 <25`)
- Corepack and pnpm 11.1.3
- PostgreSQL
- Docker Compose for the bundled local/production stacks

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm check
```

## Workspace

| Path | Responsibility |
| --- | --- |
| `apps/server` | Fastify APIs, auth, migrations, message ledger, Gateway worker, reply ingress, SSE, and operations. |
| `apps/console` | Workspace-scoped site, widget, domain, appearance, and Panda connection management. |
| `apps/widget-ui` | React iframe widget UI. |
| `packages/loader` | Host-page loader and lifecycle API. |
| `packages/shared` | Shared browser/widget protocol and visitor identity contracts. |
| `packages/cli` | Installable dependency-free progress/reply client for any agent or automation. |
| `examples/basic-html` | Clickable local reference host. |

## Embed

Add at least one allowed domain in the console, then copy the widget’s generated snippet:

```html
<script src="/vendor/panda-chat-widget-loader.js" data-public-key="your-public-key" async></script>
```

The loader also exposes the side-effect-free ESM factory:

```js
import { createPandaChatWidget } from '@panda-chat-widget/loader';

const widget = createPandaChatWidget();
await widget.init({ publicKey: 'your-public-key' });
widget.open();
```

`init()` resolves only after the iframe completes the versioned, exact-origin shell handshake.

## Panda Gateway connection

For every widget, open **Console → Widget → Connection** and enter:

- the owner’s public HTTPS Panda Gateway base URL, including any path prefix;
- an event type allowed by that Gateway source;
- its OAuth client ID and client secret.

Saving the first complete connection generates a per-widget `pcwr_...` reply token exactly once. Store that token on the agent host. The dashboard can test OAuth without sending an event, disconnect the widget, or rotate the reply token.

New visitor messages are committed with a durable delivery intent, then an asynchronous worker obtains an OAuth token and sends `POST <gateway-base>/v1/events` with `delivery: "wake"`. Retries use a stable `Idempotency-Key`, so a lost response cannot duplicate the Gateway event. No Gateway request runs inside the visitor HTTP request.

Widgets without a usable connection reject new messages with HTTP 503 and `PANDA_CONNECTION_UNAVAILABLE`. Replays of a previously accepted `clientMessageId` remain idempotent after disconnection.

Gateway targets are public HTTPS only. The server rejects credentials in URLs, redirects, private/loopback/link-local/metadata/reserved addresses, mixed public/private DNS answers, and DNS rebinding on new connections.

### Optional per-widget mTLS

Each saved Gateway connection can add a platform-generated client identity under **Transport security**. Setup is deliberately staged:

1. Generate a pending identity and download its public CA certificate.
2. Configure the dedicated public Gateway hostname to require that CA on only `/oauth/token` and `/v1/events` (including the saved path prefix).
3. Run **Test certificate**. The test passes only when the request with the pending certificate succeeds and the control request without one fails.
4. Activate the identity. Activation is a hard cut and invalidates the cached OAuth token; there is no fallback to the previous client certificate.

Rotation keeps the active identity in service while creating a pending one. Trust both public CAs at the proxy, test and activate the pending identity, then remove the old CA. Changing the Gateway origin deletes both identities and requires setup again.

The platform creates a unique ECDSA P-384 CA and client certificate for every identity. The CA certificate, client chain, and PKCS#8 client key share one AES-256-GCM envelope bound to the widget and credential IDs. The private key is never shown, downloaded, or accepted as input. The same `PANDA_GATEWAY_CREDENTIALS_MASTER_KEY` protects OAuth secrets and mTLS material, so back up that key separately from PostgreSQL. Full Caddy, Nginx, Tailscale, rotation, and recovery guidance is in [`docs/deployment.md`](docs/deployment.md).

## Progress/reply API and CLI

Agents submit durable correlated progress and one implicit terminal reply to the same authenticated endpoint:

```text
POST /api/integrations/panda/v1/replies
Authorization: Bearer <per-widget reply token>
```

```json
{
  "version": 1,
  "kind": "panda-chat-widget.progress",
  "correlationIds": {
    "intentId": "...",
    "widgetId": "...",
    "conversationId": "...",
    "visitorSessionId": "...",
    "visitorMessageId": "...",
    "clientMessageId": "..."
  },
  "progress": {
    "id": "pg_dashboard-1",
    "text": "I found the dashboard; checking the underlying records now."
  }
}
```

Progress is a normal durable Markdown assistant message. It survives history reload and keeps the typing bloom active. Each intent accepts at most 100 progress items; `panda-progress-v1:<intentId>:<progressId>` makes exact retries safe and rejects reuse of an ID with different text.

The existing reply payload remains the terminal action—there is deliberately no `final` flag:

```json
{
  "version": 1,
  "kind": "panda-chat-widget.reply",
  "correlationIds": {
    "intentId": "...",
    "widgetId": "...",
    "conversationId": "...",
    "visitorSessionId": "...",
    "visitorMessageId": "...",
    "clientMessageId": "..."
  },
  "reply": { "text": "Hello from Panda." }
}
```

The token authorizes exactly one widget. The server validates all six IDs for both actions. Progress never completes the intent; the terminal reply marks it replied. New progress is then rejected, while exact replays of already accepted progress remain safe.

Install the standalone Node 22+ CLI anywhere:

```sh
npm install --global @panda-chat-widget/cli
export CHAT_WIDGET_REPLY_API_URL='https://chat.example.com/api/integrations/panda/v1/replies'
export CHAT_WIDGET_REPLY_API_TOKEN='pcwr_replace-with-the-one-time-widget-token'
panda-widget progress --dispatch visitor-dispatch.json --text 'Checking the dashboard now.'
panda-widget reply --dispatch visitor-dispatch.json --text-file reply.md
```

The CLI handles validation, timeouts, transient retries, token files, and structured output without importing the server or Panda Agent. See [`packages/cli/README.md`](packages/cli/README.md).

## Local development

```sh
docker compose up -d postgres
pnpm build
pnpm --filter @panda-chat-widget/server db:migrate
pnpm --filter @panda-chat-widget/server db:seed
PANDA_GATEWAY_CREDENTIALS_MASTER_KEY="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')" \
PUBLIC_APP_ORIGIN=http://127.0.0.1:3000 \
HOST=127.0.0.1 PORT=3000 pnpm start
```

Create the first owner at <http://127.0.0.1:3000/console/setup>, configure a widget’s Gateway connection, then open <http://127.0.0.1:3000/reference/>. The demo seed creates the widget and localhost domains only; it does not invent Panda credentials or fake replies.

Common commands:

| Command | Purpose |
| --- | --- |
| `pnpm check` | Typecheck, test, and build the complete workspace. |
| `PANDA_WIDGET_TEST_DATABASE_URL=... pnpm test:postgres` | Run real PostgreSQL migration, lease, concurrency, and reply-race tests against a disposable database. |
| `pnpm build` | Produce clean package-owned artifacts. |
| `pnpm start` | Run the compiled server. |
| `pnpm --filter @panda-chat-widget/server db:migrate` | Apply PostgreSQL migrations. |
| `pnpm --filter @panda-chat-widget/server db:seed` | Seed the local demo site/widget/domains. |
| `pnpm --filter @panda-chat-widget/cli check` | Validate the standalone progress/reply CLI. |

## Server environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | local PostgreSQL | Server, migrations, seed, rate limiting, messages, and delivery queue. |
| `DATABASE_POOL_MAX` | `2` | Maximum PostgreSQL connections per server process, shared by HTTP, live updates and delivery. Budget separately for additional replicas and migration jobs. |
| `DATABASE_CA_CERT` | unset | Optional PEM CA used to verify managed PostgreSQL TLS connections. |
| `HOST` / `PORT` | `127.0.0.1` / `3000` | HTTP listener. |
| `SERVER_LOGGER` | `true` | Safe structured request logging. |
| `AUTH_COOKIE_SECURE` | production-aware | Owner session cookie security. |
| `TRUST_PROXY` | `false` | Enable only behind a trusted reverse proxy. |
| `PUBLIC_WRITE_RATE_LIMIT_MAX` | `60` | Public write limit per fixed window. |
| `PUBLIC_WRITE_RATE_LIMIT_WINDOW_MS` | `60000` | Public rate-limit window. |
| `PANDA_GATEWAY_CREDENTIALS_MASTER_KEY` | unset | Platform-owned base64url encoding of exactly 32 random bytes; required to save/decrypt widget OAuth secrets and per-widget mTLS identities. |
| `PUBLIC_APP_ORIGIN` | `https://${DOMAIN}` when `DOMAIN` exists | Trusted platform origin placed in Gateway reply callbacks. |

There are deliberately no global Gateway base URL, event type, OAuth credential, or reply-token environment variables.

## Production

The repository includes a Node 24 multi-stage image, PostgreSQL migration gate, Caddy TLS proxy, health/readiness checks, durable multi-process delivery leases, and graceful worker shutdown. See [`docs/deployment.md`](docs/deployment.md) and the [`release and image policy`](docs/releases.md).

Panda Agent is an external integration target and is not modified by this repository.

## License

Apache-2.0. See [`LICENSE`](LICENSE).
