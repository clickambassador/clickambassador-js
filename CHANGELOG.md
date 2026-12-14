# Changelog

All three packages are released together under one version. Format: [Keep a Changelog](https://keepachangelog.com);
versions follow [semver](https://semver.org).

## 0.1.9 - 2026-12-14

Generated from the current API document (279 operations).

### Removed

- `social_accounts.connect.start`, `social_accounts.message_code.send` and `social_accounts.message_code.confirm`
  (`socialAccounts.connect.start`, `socialAccounts.messageCode.send` and `.confirm`; `ca creator social-accounts
  connect start` and `message-code`; the MCP tools of the same names): a social account is verified by the code in its
  bio only (`social_accounts.verification.start`, then `social_accounts.verification.check`).
- `oauthConnected` and `messageCodeSentAt` on a social account.

### Changed

- A creator's audience `verified` is `"youtube"` or `"manual"` (figures checked by Click Ambassador against the
  creator's own analytics), no longer only `"youtube"`.

## 0.1.8 - 2026-12-14

Generated from the current API document (282 operations).

### Added

- `listed` on a campaign (`campaigns.create`, `campaigns.update`): an unlisted campaign keeps running and its direct
  link opens, but it leaves the marketplace, search and the company page.
- A referral program linked to a listed clipping campaign is shown inside that campaign's listing, not as its own card;
  `partOf` on `campaigns.get` names the clipping campaign.
- `campaigns.listing.update` takes `headline` and `summary`.
- `campaigns.update` on a running campaign: `name`, `description`, `listed`, and a tighter `accessMode`
  (public to application or invite_only, application to invite_only), without a pause.

### Changed

- Every schema in the API document now has a type: campaign `config`, `eligibility`, `brief` and `presentation`, terms
  versions, rate card terms and the company page are typed where they were `unknown`.
- A creator's payout schedule defaults to `on_request`: earnings wait in the balance until withdrawn.

## 0.1.7 - 2026-12-14

Generated from the current API document (282 operations).

### Added

- BigQuery as an export destination: `exports.bigquery.set` and `exports.bigquery.remove`, and `exports.create` with
  `destination: "bigquery"`.
- `campaigns.diff` takes `partial: true` to compare only the fields sent.
- `campaigns.cancel` with `refund` and `campaigns.refund` answer each refund's provider id and status.

### Changed

- `organization.verification.start` no longer takes a dry run: the DNS record it answers has to be stored to be checked.

## 0.1.6 - 2026-12-14

Generated from the current API document (280 operations).

### Added

- Terms of a running clipping campaign: `campaigns.terms.update` (a raise applies at once, a cut after notice and only
  to clips submitted from then on), `campaigns.terms.list`, `termsVersion` on publications, `upcomingTerms` on listings.
- Controls (`config.controls`): rules by creator level, followers, country, verified audience and track record that set
  who gets in, drafts, view approval, hold, rate and cap. `publications.views.approve` for views held for review.
- One deal for views and referrals: `campaigns.referral.link`, a referral link per clip, `analytics.campaign.clips.get`
  and `analytics.campaign.funnel.get` (by creator, angle and platform), `config.cpmBoost`.
- Budget and pacing: `campaigns.budget.lower`, `forecastExhaustedAt`, `pausedReason` and `pausedBy`, `config.boosts`,
  `config.pools`, `config.payout`, `config.onBudgetExhausted`, a monthly ceiling on automatic top-ups,
  `campaigns.clone`, `campaigns.diff`, `campaigns.cancel` with `refund`.
- Applications: `eligibility.maxActiveCreators` with a waitlist, `participations.shortlist.set`, a `score` on each
  application, `participations.approve` with `terms` or `rateCardId`, `rate_cards.*`, `participations.reject` with
  `inviteToCampaignId`.
- Recruiting: `creators.similar`, invitation sequences with two variants and `invitations.stats`, custom fields
  (`creator_fields.*`), `creator_tasks.*`, `creators.export` and `creators.import`, `config.creatorReferralBonusCents`
  with `profile.referrals.get`.
- Content: angles with hooks and their own rate (`publications.by_angle`), `config.maxClipsPerDay` and
  `minClipsPerWeek`, asset kits by angle and platform, `publications.ad_codes.list` and
  `publications.ad_code.mark_used`.
- Company page: sections, several featured campaigns, computed track record, `organization.verification.start` and
  `.check`, a custom `slug`, `organization.page.sources` and `organization.page.analytics`; listing translations,
  live figures and example clips.
- Reporting: `reports.schedule.set`, `reports.campaigns.get`, `reports.digest.set` and `.test` (Slack or Discord),
  `exports.get`, `exports.create`, `exports.bucket.set`.
- Webhook events: `campaign.terms_changed`, `campaign.paused`, `campaign.budget_low`, `campaign.updated`,
  `application.scored`, `draft.sla_warning`, `publication.top_performer`.
- Dry runs on 85 business write operations, among them `campaigns.update`, `pause`, `resume` and `terms.update`.

## 0.1.5 - 2026-12-13

Generated from the current API document (237 operations).

### Added

- AI on the organization's own Anthropic key: `organization.ai_key.set`, `organization.ai_key.remove`; `aiKeySet` on the organization.
- Usage rights (`config.rights`) and ad codes: `creator.publications.ad_code.set`; `adCode` and `angle` on publications.
- Clip library fields on `publications.list`: `rights`, `downloadUrl`, `currency`; filters `creatorId` and `angle`.
- Invitations by social handle: `target.kind: "handles"`.
- `duplicateOfId` on publications and `postMatch.frames` on drafts: the video itself is compared where the platform publishes pictures of it.
- `verified` on a creator's audience figures when they were read from a connected channel.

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
