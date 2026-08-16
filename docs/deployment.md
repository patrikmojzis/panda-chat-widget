# Production deployment

The baseline is one or more stateless app containers, PostgreSQL, and Caddy. PostgreSQL owns messages, delivery leases, connection metadata, and public rate limits.

## First deploy

1. Point the domain at the host and allow TCP 80/443 plus UDP 443.
2. Copy `.env.production.example` to `.env.production` and set:
   - `DOMAIN` and `DATABASE_URL`;
   - a strong database password;
   - `PANDA_GATEWAY_CREDENTIALS_MASTER_KEY`, the canonical base64url encoding of 32 random bytes.
3. Back up the encryption key separately. Losing or changing it makes every stored OAuth secret and mTLS identity unreadable.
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

## Public mTLS proxy with a Tailscale upstream

The widget server must still call a public HTTPS hostname. Put Caddy or Nginx at that hostname, require the widget-specific client CA there, and proxy only the two Gateway paths to the Panda host through Tailscale:

```text
widget server → public HTTPS + mTLS proxy → Tailscale → Panda Gateway
```

Keep normal server-certificate verification enabled on both hops. Custom server CAs are not supported by the widget server. Use a dedicated Gateway hostname so requiring a client certificate does not break unrelated traffic.

After generating a pending identity in the console, download `panda-widget-<widget-id>-client-ca.pem` and mount it read-only at `/etc/panda-chat-widget/client-ca.pem`. If the saved Gateway base URL is `https://gateway.example.com/gateway`, the only accepted paths should be `/gateway/oauth/token` and `/gateway/v1/events`.

### Caddy

```caddyfile
gateway.example.com {
  tls {
    client_auth {
      mode require_and_verify
      trust_pool file /etc/panda-chat-widget/client-ca.pem
    }
  }

  @panda path /gateway/oauth/token /gateway/v1/events
  handle @panda {
    reverse_proxy https://panda-gateway.your-tailnet.ts.net
  }
  respond 404
}
```

Caddy verifies the HTTPS upstream by default. Replace the Tailscale hostname and preserve or deliberately rewrite the saved path prefix to match the Panda Gateway deployment.

### Nginx

```nginx
server {
  listen 443 ssl;
  server_name gateway.example.com;

  ssl_certificate /etc/letsencrypt/live/gateway.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/gateway.example.com/privkey.pem;
  ssl_client_certificate /etc/panda-chat-widget/client-ca.pem;
  ssl_verify_client on;

  proxy_ssl_server_name on;
  proxy_ssl_name panda-gateway.your-tailnet.ts.net;
  proxy_ssl_verify on;
  proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;

  location = /gateway/oauth/token {
    proxy_pass https://panda-gateway.your-tailnet.ts.net;
  }
  location = /gateway/v1/events {
    proxy_pass https://panda-gateway.your-tailnet.ts.net;
  }
  location / { return 404; }
}
```

Do not weaken this to `ssl_verify_client optional`, and do not disable upstream certificate verification. The console’s certificate test intentionally probes once with the pending identity and once without it; a proxy that accepts both fails with `gateway_mtls_not_enforced`.

### Initial setup and hard-cut rotation

For initial setup: generate → install the public CA → reload the proxy → test → activate. Until activation, delivery remains non-mTLS. Install enforcement during a controlled cutover because this creates a short window where existing delivery cannot reach a proxy that already requires a certificate.

For rotation:

1. Generate the pending rotation identity and download its CA.
2. Configure the proxy trust pool with both CAs, then reload it. Caddy accepts both PEM paths after `trust_pool file`; for Nginx, concatenate both public certificates into the file named by `ssl_client_certificate`.
3. Test the pending identity and activate it. The old application identity is deleted immediately and cached OAuth tokens are invalidated.
4. Remove the old CA from the proxy and reload it.

An expired active identity blocks delivery with `gateway_mtls_expired`; the console warns 30 days before expiry. Rejected, unreadable, and non-enforced identities use the safe diagnostics `gateway_mtls_rejected`, `gateway_mtls_decrypt_failed`, and `gateway_mtls_not_enforced`. No diagnostic or normal connection response contains PEM material.

### Backup and master-key recovery

Back up PostgreSQL and `PANDA_GATEWAY_CREDENTIALS_MASTER_KEY` as separate protected assets and restore-test them together. A database backup alone contains only encrypted certificate material; a key backup alone contains no tenant credential.

If the master key is lost, its ciphertext cannot be recovered. Configure a new key, have every owner re-enter the widget OAuth secret, disable the unreadable mTLS identity, then run a fresh mTLS setup and replace the proxy CA file. There is no private-key export or recovery bypass.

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

Back up PostgreSQL and the encryption master key before upgrades. Migration downs exist for controlled rollback, but a verified database-and-key restore remains the safer production rollback.

Set `TRUST_PROXY=true` only behind the included proxy. Back up and restore-test PostgreSQL and Caddy volumes; `docker compose down -v` destroys production data.

Container publication, immutable tags, and release gates are defined in [`releases.md`](releases.md). No public registry image is claimed until that publication path exists.
