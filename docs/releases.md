# Release and image policy

## Versioning

The project uses Semantic Versioning. Release commits are tagged `vX.Y.Z`; prereleases use tags such as `v0.2.0-rc.1`. Every release must have matching changelog notes and a GitHub Release.

The standalone CLI is versioned independently in `packages/cli/package.json`. Publishing it requires a clean Node 22+ package check and an explicit npm release; a repository tag alone does not publish npm packages.

CLI `0.2.0` adds durable correlated progress while preserving the `0.1.1` reply contract. Roll it out server-first: apply migration `0014`, deploy the server and widget to every replica, verify history/SSE behavior, then publish/install the CLI and activate progress callers. Publishing, deployment, and production activation remain separate explicit operations. If rollback follows activation, stop progress callers and finish in-flight intents before reverting the app; keep `0014` unless a verified restore or an intentional metadata downgrade is acceptable.

## Release gate

A stable release requires:

1. the complete workspace check under Node 24;
2. PostgreSQL migration and delivery integration tests;
3. a production image build and Compose boot;
4. browser smoke for the built console and widget;
5. sequential CLI package check plus `npm pack --dry-run`;
6. a documented rollback point and verified database backup.

If any gate is missing, publish a prerelease or leave the commit untagged. Do not call an unverified `main` commit a production release.

## Container images

The canonical image name is `ghcr.io/patrikmojzis/panda-chat-widget`.

- Release images are built only from GitHub release tags.
- Exact version tags such as `0.1.0` are immutable and must never be overwritten.
- `latest` may point only to the newest stable, non-prerelease image.
- Prereleases receive their exact version tag only; they never update `latest`.
- Production deployments should pin an image digest, not a mutable tag.
- Source commit, version, build timestamp, and license must be recorded as OCI labels.
- Images from pull requests or ordinary `main` commits are test artifacts, not supported releases.
- A broken image is superseded by a new patch release; published tags are never rewritten.

Until automated registry publication exists, operators must build locally from an exact Git tag. The repository does not currently claim that a GHCR image exists.
