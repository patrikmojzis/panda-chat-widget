# Changelog

All notable changes are documented here. Releases follow Semantic Versioning and use `vX.Y.Z` Git tags.

## [Unreleased]

### Added

- Durable correlated `panda-chat-widget.progress` messages with transcript history, SSE delivery, exact replay protection, per-intent limits, and correlation-aware widget typing state.
- `@panda-chat-widget/cli` 0.2.0 `panda-widget progress` command with stable generated IDs and structured retry output.

### Changed

- Gateway dispatches and one-time-token setup snippets now advertise both progress and terminal reply actions on the same authenticated callback URL.

## [0.1.0-rc.1] - 2026-08-03

### Added

- Embeddable iframe chat widget, side-effect-free ESM loader, and basic HTML reference host.
- Protected multi-tenant owner console for sites, widgets, allowed domains, branding, and installation.
- Durable PostgreSQL visitor sessions, conversations, messages, SSE catch-up, and polling fallback.
- Per-widget Panda Gateway OAuth connections with encrypted client secrets and one-time reply tokens.
- Leased Gateway delivery worker with idempotency, OAuth caching, bounded retries, and failure diagnostics.
- Authenticated correlated reply API and standalone `panda-widget` CLI.
- Production Docker, Compose, Caddy, health/readiness, migration, rollback, and backup guidance.

### Removed

- Deterministic fake-agent replies and the obsolete local Panda routing/round-trip scaffolding.

[0.1.0-rc.1]: https://github.com/patrikmojzis/panda-chat-widget/releases/tag/v0.1.0-rc.1
