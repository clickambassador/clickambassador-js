# Click Ambassador for JavaScript and TypeScript

[![CI](https://github.com/clickambassador/clickambassador-js/actions/workflows/ci.yml/badge.svg)](https://github.com/clickambassador/clickambassador-js/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@clickambassador/sdk)](https://www.npmjs.com/package/@clickambassador/sdk)

[Click Ambassador](https://clickambassador.com) is a creator-distribution marketplace: businesses run clipping
campaigns (paid per verified view) and ambassador campaigns (paid per referral outcome); creators join, publish, earn
and get paid. Everything a business or a creator can do in the dashboard is an API operation, and this repository is
the official way to call them from JavaScript, a terminal or an AI agent.

| Package                                | What it is                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------------- |
| [`@clickambassador/sdk`](packages/sdk) | The typed client. Node 20+, browsers, Deno, Bun, edge runtimes. No dependencies. |
| [`@clickambassador/cli`](packages/cli) | The `ca` command: every operation, device login, profiles, config as code.       |
| [`@clickambassador/mcp`](packages/mcp) | An MCP server over stdio, for clients that cannot use the hosted one.            |

All three are generated from the API's OpenAPI document (`openapi/openapi.json`, API version 1.0.0), so they cover all
206 operations: 112 for businesses, 79 for creators, 15 for both.

## Install

```sh
npm install @clickambassador/sdk          # the SDK
npm install -g @clickambassador/cli       # the CLI: `ca` and `clickambassador`
npx -y @clickambassador/mcp               # the MCP server, no install
```

Each release is also attached to its [GitHub Release](https://github.com/clickambassador/clickambassador-js/releases)
as tarballs with a build-provenance attestation, installable without the registry:

```sh
npm install https://github.com/clickambassador/clickambassador-js/releases/download/v0.1.8/clickambassador-sdk-0.1.8.tgz
```

## Quickstart for a business (60 seconds)

Create an organization token in the dashboard under Developers (`ca_org_...`), or run `ca login`.

```ts
import { ClickAmbassador } from "@clickambassador/sdk";

const ca = new ClickAmbassador({ apiKey: process.env.CLICKAMBASSADOR_API_KEY }); // the default, shown for clarity

const { data: me } = await ca.me.get(); // whom the token acts as, its scopes and its daily spending cap

const { data: campaign } = await ca.campaigns.create({
  name: "Summer clips",
  type: "clipping",
  platforms: ["tiktok", "youtube"],
  budgetCents: 500_000, // money is always integer cents
});

// Check that the draft can go live, without publishing it.
await ca.campaigns.publish({ id: campaign.id }, { dryRun: true });

// Every campaign of the organization, page after page.
for await (const c of ca.campaigns.list({ status: "active" })) console.log(c.id, c.name);
```

```sh
ca login                                             # approve in the browser; the token is stored for you
ca campaigns create --name "Summer clips" --type clipping --platforms tiktok,youtube --budget-cents 500000
ca campaigns publish <id> --dry-run
ca participations list --campaign <id> --status applied --jq '.data[].id'
```

## Quickstart for a creator (60 seconds)

Create a personal token in the dashboard under Developers (`ca_cre_...`), or run `ca login --audience creator`.

```ts
import { ClickAmbassador } from "@clickambassador/sdk";

const ca = new ClickAmbassador(); // reads CLICKAMBASSADOR_API_KEY

// Find a campaign and join it.
const { data: found } = await ca.marketplace.campaigns.search({ type: "clipping", platform: "tiktok", sort: "highest_cpm" });
await ca.creator.campaigns.join({ id: found[0].id });

// Submit a clip you published, then watch the balance.
const { data: accounts } = await ca.socialAccounts.list();
await ca.creator.publications.submit({
  campaignId: found[0].id,
  socialAccountId: accounts[0].id,
  url: "https://www.tiktok.com/@you/video/123",
});
const { data: balance } = await ca.creator.balance.get();
```

```sh
ca login --audience creator
ca marketplace campaigns search --type clipping --platform tiktok --sort highest_cpm
ca creator campaigns join <campaign id>
ca creator publications submit --campaign <id> --social-account <id> --url https://www.tiktok.com/@you/video/123
ca creator balance get
```

The public marketplace needs no token at all: `await new ClickAmbassador().public.campaigns.list()` or
`ca public campaigns list`.

## For agents

- **MCP, hosted**: `https://clickambassador.com/api/mcp` (Streamable HTTP, Bearer token). One tool per operation.
- **MCP, local**: `npx -y @clickambassador/mcp` or `ca mcp`. See [packages/mcp](packages/mcp) for the config blocks of
  Claude Code, Claude Desktop, Cursor and VS Code.
- **CLI**: never prompts when stdin is not a terminal or `CI` is set; prints JSON when piped; one exit code per error
  class; `ca ops --json` lists every operation with its audience, scopes and flags.
- **Discovery**: [`/api/v1/operations`](https://clickambassador.com/api/v1/operations),
  [`/api/v1/openapi.json`](https://clickambassador.com/api/v1/openapi.json),
  [`/llms.txt`](https://clickambassador.com/llms.txt).

## How the API behaves, and what the client does about it

**Authentication.** A Bearer token: an organization token (`ca_org_...`) acts as one member inside one organization
and calls the business operations; a personal creator token (`ca_cre_...`) acts as one creator. The client reads
`CLICKAMBASSADOR_API_KEY` (the constructor argument wins) and `CLICKAMBASSADOR_BASE_URL` (default
`https://clickambassador.com`). Each operation names the scope it needs; `x:write` includes `x:read`.
An account token (`ca_acc_...`) acts as its user in every organization they belong to and can create organizations
(`ca.organizations.create`); name the one to act in with `organizationId` (or `CLICKAMBASSADOR_ORGANIZATION_ID`, CLI
`--org`), sent as `X-Organization-Id`.
`startDeviceLogin` / `pollDeviceLogin` get a token by device login (what `ca login` does).

**Errors.** The API answers `{ "error": { "code", "message", "details"? } }`. The SDK throws one class per code, each
a `ClickAmbassadorError` with `status`, `code`, `message`, `details` and `requestId`:

| Code           | Status | Class                                             | CLI exit code |
| -------------- | ------ | ------------------------------------------------- | ------------- |
| `unauthorized` | 401    | `UnauthorizedError`                               | 3             |
| `forbidden`    | 403    | `ForbiddenError`                                  | 4             |
| `not_found`    | 404    | `NotFoundError`                                   | 5             |
| `invalid`      | 422    | `InvalidError` (`details`: `[{ path, message }]`) | 6             |
| `conflict`     | 409    | `ConflictError`                                   | 7             |
| `rate_limited` | 429    | `RateLimitedError` (`retryAfter` seconds)         | 8             |
| `unsupported`  | 501    | `UnsupportedError`                                | 9             |
| `internal`     | 500    | `InternalError`                                   | 1             |
| no answer      |        | `ConnectionError`, `TimeoutError`                 | 10            |

**Retries.** 429, 5xx (not 501) and network failures are retried twice with exponential backoff and jitter, waiting
as long as `Retry-After` says. Only what cannot act twice is retried: reads, idempotent operations and calls that
carry an Idempotency-Key, which is every mutating call the client makes. Tune with `maxRetries` and `timeoutMs`
(default 30 s per attempt).

**Idempotency.** Every mutating call gets a generated `Idempotency-Key`; the API replays the first result for 24
hours and answers 409 when the same key arrives with a different request. Pass your own (`{ idempotencyKey }`,
`--idempotency-key`) to make a retry safe across processes.

**Dry run.** Operations that support it take `{ dryRun: true }` (`--dry-run`): the API validates and answers as the
real call would, with status 200 and `X-Dry-Run: true`, and changes nothing. The option exists in the types only where
the operation has it.

**Pagination.** Await a list call for one page; `for await` it for every item; `.pages()` and `.all()` do what they
say. The CLI's `--all` does the same.

**Money safety.** Money is integer cents next to a currency, never a float; the CLI refuses `--amount-cents 12.5`.
Operations that move money need the `money:write` scope on top of their own and count against the token's optional
daily cap. `ca login` does not ask for `money:write` unless you name it, `--spend-cap` refuses a token approved
without that cap, the CLI asks before any destructive or money-moving call (`--yes` to skip; an agent must pass it),
and the MCP server has `--no-money` and `--read-only`.

**Rate limit.** 600 requests a minute per token, with `RateLimit-*` headers; `requestWithResponse` returns them.

## Versioning

Packages follow semver and are released together. Each states the API document version it was generated from
(`API_VERSION`, `ca --help`). A new operation in the API reaches the SDK types with the next release (a daily
workflow opens the pull request); the CLI and the MCP server pick it up from the live index the same day.

## Development

```sh
pnpm install
pnpm check          # lint, build, typecheck, test
pnpm generate       # regenerate packages/sdk/src/generated from openapi/openapi.json
pnpm sync-spec      # fetch the live OpenAPI document first
pnpm test:live      # read-only smoke test of the production endpoints that need no token
```

Hand-written code lives in `packages/*/src`; `packages/sdk/src/generated` is written by `scripts/generate.mjs` only.

### Releasing

Bump the three `version` fields and `CHANGELOG.md`, tag `vX.Y.Z` and push the tag. `release.yml` builds, tests,
packs the three tarballs, attests their provenance, attaches them to a GitHub Release and publishes them to npm with
`--provenance`, in dependency order. Verify a tarball with:

```sh
gh attestation verify clickambassador-sdk-0.1.8.tgz --repo clickambassador/clickambassador-js
```

Publishing uses the organization secret `NPM_TOKEN`. When neither it nor trusted publishing is set up, the publish
step is skipped with a notice and the release still carries the tarballs. To switch to npm Trusted Publishing: on
npmjs.com, for each of the three packages, Settings, Trusted Publisher, GitHub Actions, organization
`clickambassador`, repository `clickambassador-js`, workflow `release.yml`; then set the repository variable
`NPM_TRUSTED_PUBLISHING` to `true` and delete the `NPM_TOKEN` secret.

## Links

[Developers](https://clickambassador.com/developers) · [API reference](https://clickambassador.com/developers/api) ·
[OpenAPI](https://clickambassador.com/api/v1/openapi.json) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) ·
[MIT license](LICENSE)
