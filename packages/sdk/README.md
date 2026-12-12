# @clickambassador/sdk

The official [Click Ambassador](https://clickambassador.com) SDK for JavaScript and TypeScript. Every API operation
for businesses and creators, typed from the OpenAPI document. Node 20+, browsers, Deno, Bun and edge runtimes; ESM and
CommonJS; no dependencies.

```sh
npm install @clickambassador/sdk
```

## Business

```ts
import { ClickAmbassador } from "@clickambassador/sdk";

const ca = new ClickAmbassador({ apiKey: "ca_org_..." }); // default: CLICKAMBASSADOR_API_KEY

const { data: campaign } = await ca.campaigns.create({ name: "Summer clips", type: "clipping", budgetCents: 500_000 });
await ca.campaigns.publish({ id: campaign.id }, { dryRun: true }); // checks readiness, changes nothing
for await (const c of ca.campaigns.list({ status: "active" })) console.log(c.name); // every page
```

## Creator

```ts
const ca = new ClickAmbassador({ apiKey: "ca_cre_..." });

const { data: found } = await ca.marketplace.campaigns.search({ type: "clipping", platform: "tiktok" });
await ca.creator.campaigns.join({ id: found[0].id });
const { data: accounts } = await ca.socialAccounts.list();
await ca.creator.publications.submit({
  campaignId: found[0].id,
  socialAccountId: accounts[0].id,
  url: "https://www.tiktok.com/@you/video/123",
});
```

No token is needed for the public marketplace: `await new ClickAmbassador().public.campaigns.list()`.

## The shape of a call

`ca.<resource>.<verb>(params, options)`: the operation id in camelCase (`creator_lists.members.add` is
`ca.creatorLists.members.add`). `params` is the operation's path parameters, query parameters and body fields in one
flat object. The answer is the response body as documented: `{ data }`, or `{ data, pagination }` for a list.

```ts
await ca.request("campaigns.create", { name: "Summer clips", type: "clipping" }); // by id, same types
await ca.request({ method: "POST", path: "/api/v1/things/{id}/poke" }, { id: "x" }); // one this version does not know yet
const { body, response } = await ca.requestWithResponse("me.get"); // + status, headers, requestId, rateLimit
```

Options of a call: `dryRun` (only where the operation supports it), `idempotencyKey`, `signal`, `timeoutMs`,
`maxRetries`, `headers`, `apiKey` (a token for this call only, such as a campaign's conversion secret for
`conversions.report`).

Client options: `apiKey`, `baseUrl` (default `CLICKAMBASSADOR_BASE_URL`, then `https://clickambassador.com`),
`timeoutMs` (30000), `maxRetries` (2), `fetch`, `userAgent`.

## Errors

```ts
import { ClickAmbassadorError, InvalidError, RateLimitedError } from "@clickambassador/sdk";

try {
  await ca.campaigns.create({ name: "", type: "clipping" });
} catch (err) {
  if (err instanceof InvalidError)
    console.log(err.details); // [{ path: "name", message: "..." }]
  else if (err instanceof RateLimitedError) console.log(err.retryAfter);
  else if (err instanceof ClickAmbassadorError) console.log(err.status, err.code, err.message, err.requestId);
}
```

`UnauthorizedError` (401), `ForbiddenError` (403), `NotFoundError` (404), `InvalidError` (422), `ConflictError` (409),
`RateLimitedError` (429), `UnsupportedError` (501), `InternalError` (5xx), `ConnectionError` and `TimeoutError` (no
answer).

## Retries and idempotency

429, 5xx (not 501) and network failures are retried with exponential backoff and jitter, honouring `Retry-After`.
Only reads, idempotent operations and calls with an Idempotency-Key are retried; every mutating call gets a generated
key (pass `idempotencyKey` to choose it), so a retry never acts twice.

## Pagination

```ts
const page = await ca.campaigns.list({ limit: 50 }); // one page: { data, pagination }
for await (const c of ca.campaigns.list()) {
  /* every item */
}
for await (const p of ca.campaigns.list().pages()) {
  /* every page */
}
const all = await ca.paginate("participations.list", { campaignId }).all();
```

## Money

Integer cents next to a currency, everywhere; never a float. Money-moving operations need the `money:write` scope and
count against the token's optional daily cap (`ca.me.get()` shows it).

## CSV

The analytics operations also answer CSV: `await ca.analytics.campaign.get({ id }, { headers: { accept: "text/csv" } })`
returns the text.

## Device login

```ts
import { pollDeviceLogin, startDeviceLogin } from "@clickambassador/sdk";

const login = await startDeviceLogin({ clientName: "My tool", audience: "business", scopes: ["campaigns:read"] });
console.log(`Open ${login.verificationUri} and enter ${login.userCode}`);
const { accessToken } = await pollDeviceLogin(login); // resolves when the person approves
```

## Other entry points

- `@clickambassador/sdk/spec`: `OPERATION_SPECS` (every operation with audience, scopes, flags and inputs as JSON
  Schema), `SCOPES`, `API_VERSION`. What the CLI and the MCP server are built on.
- `@clickambassador/sdk/profiles` (Node only): the profiles stored by `ca login`.

Types: `Schemas["Campaign"]`, `ParamsOf<"campaigns.create">`, `ResponseOf<"campaigns.list">`, `OperationId`.

Generated from API document 1.0.0. [Docs](https://clickambassador.com/developers) ·
[Repository](https://github.com/clickambassador/clickambassador-js) · MIT
