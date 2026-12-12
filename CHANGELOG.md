# Changelog

All three packages are released together under one version. Format: [Keep a Changelog](https://keepachangelog.com);
versions follow [semver](https://semver.org).

## 0.1.0 - 2026-12-12

First release. Generated from API document 1.0.0 (206 operations).

### Added

- `@clickambassador/sdk`: typed client for every operation, grouped by resource (`ca.campaigns.list()`,
  `ca.creator.publications.submit()`, `ca.public.campaigns.list()`), `ca.request(operationId, params)`, typed errors,
  retries with backoff that honour `Retry-After`, automatic Idempotency-Keys, dry run, async-iterable pagination,
  device login helpers. ESM and CommonJS, no dependencies, runs wherever `fetch` does.
- `@clickambassador/cli`: `ca` / `clickambassador` with one command per operation (new operations appear from the live
  index without a release), `login` by device flow, profiles, `ops`, `call`, `plan` / `apply` for campaigns as code,
  `doctor`, `mcp`, shell completion, JSON output and per-class exit codes for agents.
- `@clickambassador/mcp`: stdio MCP server with one tool per operation, `--audience`, `--read-only`, `--no-money`.
