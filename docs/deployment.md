# Production deployment

The baseline is one or more stateless app containers, PostgreSQL, and Caddy. PostgreSQL owns messages, delivery leases, connection metadata, and public rate limits.

## First deploy

1. Point the domain at the host and allow TCP 80/443 plus UDP 443.
2. Copy `.env.production.example` to `.env.production` and set:
   - `DOMAIN` and `DATABASE_URL`;
   - a strong database password;
   - `PANDA_GATEWAY_CREDENTIALS_MASTER_KEY`, the canonical base64url encoding of 32 random bytes.
3. Back up the encryption key separately. Losing or changing it makes every stored OAuth secret unreadable until its owner re-enters it.
4. Start the stack:

   ```sh
   docker compose --env-file .env.production -f compose.production.yaml build
   docker compose --env-file .env.production -f compose.production.yaml up -d
   ```

5. Create the first owner at `https://<domain>/console/setup`. Do not run the demo seed in production.

The migration service must finish before the app starts. Caddy waits for `/readyz` and is the only public service.

## Per-widget Panda setup

Each organization configures its own widget connection in the dashboard. The platform does not have a global Gateway target.

For each widget, enter its public HTTPS Gateway base URL, allowed event type, OAuth client ID, and OAuth client secret. Save the one-time reply token on the corresponding agent host. Use the dashboard OAuth test before enabling site traffic.

Gateway credentials are encrypted with AES-256-GCM and widget/client-bound authenticated data. Reply tokens are stored only as SHA-256 hashes. Neither secret is returned by connection reads or included in Gateway event text.

## Reply clients

The dashboard shows the exact reply URL and the one-time widget token. Configure the agent host:

```sh
export PANDA_REPLY_API_URL='https://chat.example.com/api/integrations/panda/v1/replies'
export PANDA_REPLY_API_TOKEN='pcwr_replace-with-widget-token'
```

Use `panda-widget reply --dispatch dispatch.json --text-file reply.md`, or submit the V1 JSON contract documented in the repository README with curl. HTTP 201 is a new reply; HTTP 200 with `replayed: true` is an idempotent replay.

```sh
curl --fail-with-body --retry 3 "$PANDA_REPLY_API_URL" \
  -H "Authorization: Bearer $PANDA_REPLY_API_TOKEN" \
  -H 'Content-Type: application/json' \
  --data @reply.json
```

`reply.json` is the V1 payload containing the six correlation IDs received in the Gateway event. Neither OAuth credentials nor the reply token belong in that payload.

Rotate a compromised token from that widget’s dashboard. Rotation invalidates the previous token immediately without changing any other widget.

## Operations

```sh
docker compose --env-file .env.production -f compose.production.yaml ps
curl -fsS https://<domain>/healthz
curl -fsS https://<domain>/readyz
```

`/healthz` is process liveness. `/readyz` checks PostgreSQL only; a tenant Gateway outage appears in that widget’s delivery diagnostics and does not take the platform out of readiness.

Delivery workers use PostgreSQL leases, stable idempotency keys, bounded HTTP timeouts, and up to ten exponential-backoff attempts. App shutdown stops the worker before closing the database pool. Scale only the app service; the migration and Caddy services remain singletons.

Back up PostgreSQL and the encryption master key before upgrades. Migration downs exist for controlled rollback, but a verified database restore remains the safer production rollback.

Set `TRUST_PROXY=true` only behind the included proxy. Back up and restore-test PostgreSQL and Caddy volumes; `docker compose down -v` destroys production data.

Container publication, immutable tags, and release gates are defined in [`releases.md`](releases.md). No public registry image is claimed until that publication path exists.
