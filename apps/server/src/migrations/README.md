# Server migrations

Kysely migration sources live here and compile to `apps/server/dist/migrations/*.js`. After `pnpm build`, they run in filename order via `pnpm --filter @panda-chat-widget/server db:migrate`; the production command loads only the compiled directory.

Current migrations:

- `0001_initial_widget_tables.ts` creates the initial widget product tables.
- `0002_auth_workspace_foundation.ts` adds first-owner users, workspaces, auth sessions, and nullable site ownership.
- `0003_widget_safe_bootstrap_settings.ts` adds server-owned safe bootstrap copy and token settings to widgets.
- `0004_widget_panda_connection_placeholder.ts` adds a nullable widget-owned Panda route handle placeholder.
- `0005_panda_delivery_intents.ts` adds an internal local-only durable intent table for future Panda delivery; it records queued rows only and does not call Panda, Gateway, CLI, or any dispatcher.
- `0006_panda_delivery_intent_claims.ts` adds a local-only queued-to-claimed intent transition timestamp; it still does not call Panda, Gateway, CLI, or any dispatcher.
- `0007_public_write_rate_limits.ts` adds shared fixed-window buckets for production public-write rate limiting across server processes.
- `0008_panda_delivery_intent_replies.ts` adds the terminal `replied` state and timestamp used by authenticated Panda reply ingress.
- `0009_panda_widget_connections.ts` adds encrypted per-widget Gateway/OAuth metadata and hashed per-widget reply credentials.
- `0010_panda_gateway_delivery.ts` replaces placeholder routing with leased Gateway delivery, retry, sent, failed, and diagnostics state.
- `0011_panda_gateway_mtls_credentials.ts` adds encrypted, staged per-widget Gateway client certificates with one active and one pending identity.
- `0012_widget_authenticated_identity.ts` adds per-widget auth policy, encrypted identity-provider secrets, authenticated visitors, and account-bound visitor sessions.
- `0013_widget_design_customization.ts` adds visitor-widget locale selection and consistent nullable storage for normalized assistant avatars.
- `0014_correlated_progress_messages.ts` adds durable correlated agent progress messages and backfills terminal reply correlation metadata.
