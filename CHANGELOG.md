# Changelog

All three packages are released together under one version. Format: [Keep a Changelog](https://keepachangelog.com);
versions follow [semver](https://semver.org).

## 0.1.4 - 2026-12-13

Generated from the current API document (234 operations).

### Added

- Sandbox organizations (`organizations.create` with `sandbox: true`): test money and test creators.
  `sandbox.creators.list`, `sandbox.creators.create`, `sandbox.join`, `sandbox.drafts.submit`,
  `sandbox.publications.submit`, `sandbox.publications.set_views`.
- Webhooks: `webhooks.update` (pause, resume, change events), `webhooks.rotate_secret`, `webhooks.test`,
  `webhooks.deliveries.list`.
- Funding: `config.funding.mode: "postpaid"` with `invoices.list`, `autoTopUp` for rolling campaigns,
  `config.maxSpendPerWeekCents`.
- Clipping terms: `config.cpmCentsByCountry`, `config.budgetShareByPlatform`, `config.keepUpDays`,
  `config.referralCampaignId`; `brief.minSeconds`, `brief.maxSeconds`, `brief.aspectRatio`.
- Approval: `approval.sampleFeeCents`, `drafts.bulk_review`, draft `durationSeconds`, `width`, `height` and
  `postMatch`.
- Invitations to many emails, a creator list or another campaign's creators, with `{name}` placeholders and
  `followUpDays`.
- `publications.list` without `campaignId` (the organization's clip library, with `platform`, `minViews`, `sort`);
  `creators.search` by `audienceCountry`; self-reported `audience` on creator profiles; `costPerSignupCents` and
  `costPerCustomerCents` in `conversions.list` totals.

## 0.1.3 - 2026-12-13

Generated from the current API document (222 operations).

### Added

- Drafts before posting: `drafts.list`, `get`, `approve`, `request_changes`, `reject` for a business;
  `creator.drafts.list`, `get`, `submit`, `revise` and `creator.uploads.create` for a creator;
  `draftId` on `creator.publications.submit`.
- `webhooks.list`, `create`, `delete`: signed event deliveries to your own address.
- Campaign `config.funding`, `config.maxSpendPerDayCents`, `config.approval`, `config.cpmCentsByPlatform`,
  `config.viewWindowDays` and `brief.angles` in the types and in `--help`.

## 0.1.2 - 2026-12-13

Generated from the current API document (209 operations).

### Added

- `config`, `brief` and `eligibility` of a campaign are typed in the SDK, and `ca campaigns create --help` lists their
  fields with an example for each campaign type.
- `assets.upload_url`, and `--dry-run` on `campaigns create`.
- `--data @-` reads standard input, like `--data -`.

### Changed

- `--help` wraps long descriptions instead of cutting them off.

## 0.1.1 - 2026-12-12

Generated from the current API document (208 operations).

### Added

- Account tokens (`ca_acc_...`): `organizations.list`, `organizations.create`, and the organization to act in as
  `organizationId` in the SDK, `--org` in the CLI, or `CLICKAMBASSADOR_ORGANIZATION_ID` for all three packages.
- `ca login --help` lists the login options.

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
