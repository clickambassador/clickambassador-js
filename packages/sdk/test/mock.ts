// A mock of the API built from the vendored OpenAPI document: it routes a request to its operation, checks what the
// document requires and answers with a sample of the documented response. Shared by the SDK, CLI and MCP tests.
import document from "../../../openapi/openapi.json";

type Schema = Record<string, any>;
const spec = document as Schema;
const deref = (schema: Schema): Schema => (schema?.$ref ? deref(spec.components.schemas[schema.$ref.split("/").pop()]) : schema);

/** A value that fits the schema. Objects get every property, so tests see each field travel. */
export function sample(input: Schema, depth = 0): unknown {
  const schema = deref(input) ?? {};
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[0];
  if (schema.default !== undefined) return schema.default;
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants) return sample(variants.find((v: Schema) => deref(v).type !== "null") ?? variants[0], depth);
  const type = Array.isArray(schema.type) ? schema.type.find((t: string) => t !== "null") : schema.type;
  if (type === "object" || schema.properties) {
    if (depth > 6) return {};
    return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([k, v]) => [k, sample(v as Schema, depth + 1)]));
  }
  if (type === "array") return depth > 6 ? [] : [sample(schema.items ?? {}, depth + 1)];
  if (type === "integer" || type === "number") return Math.max(schema.minimum ?? 1, 1);
  if (type === "boolean") return true;
  if (type === "string") {
    if (schema.format === "uuid") return "3f2a8c1e-5b7d-4e9a-8c1b-2d3e4f5a6b7c";
    if (schema.format === "date-time") return "2026-01-02T03:04:05.000Z";
    if (schema.format === "date") return "2026-01-02";
    if (schema.format === "uri") return "https://example.com/a?b=c";
    if (schema.format === "email") return "someone@example.com";
    return "text ü/&?".slice(0, schema.maxLength ?? 99).padEnd(schema.minLength ?? 0, "x");
  }
  return "value";
}

export interface Call {
  operationId: string;
  method: string;
  url: URL;
  pathParams: Record<string, string>;
  headers: Headers;
  body: unknown;
}

interface Route {
  operationId: string;
  method: string;
  pattern: RegExp;
  names: string[];
  operation: Schema;
}

const routes: Route[] = Object.entries(spec.paths as Record<string, Schema>).flatMap(([path, item]) =>
  Object.entries(item).map(([method, operation]) => {
    const names: string[] = [];
    const pattern = new RegExp(`^${path.replace(/\{(\w+)\}/g, (_, name) => (names.push(name), "([^/]+)"))}$`);
    return { operationId: (operation as Schema).operationId, method: method.toUpperCase(), pattern, names, operation: operation as Schema };
  }),
);

const envelope = (status: number, code: string, message: string, details?: unknown) =>
  Response.json({ error: { code, message, ...(details ? { details } : {}) } }, { status });

export interface MockOptions {
  /** Answer before the mock does: return a Response to take the call over, or undefined to let it through. */
  respond?: (call: Call, attempt: number) => Response | undefined | Promise<Response | undefined>;
  /** The sample answer of an operation, replaced. */
  bodies?: Record<string, Record<string, unknown> | ((call: Call) => unknown)>;
}

export function mockApi(options: MockOptions = {}) {
  const calls: Call[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.text();
    // Literal paths win over parameterised ones, as in the API's router (`/creators/saved` before `/creators/{id}`).
    const matches = routes.filter((r) => r.method === request.method && r.pattern.test(url.pathname));
    const route = matches.find((r) => !r.names.length) ?? matches[0];
    const values = route?.pattern.exec(url.pathname)!.slice(1).map(decodeURIComponent) ?? [];
    const call: Call = {
      operationId: route?.operationId ?? "",
      method: request.method,
      url,
      pathParams: Object.fromEntries((route?.names ?? []).map((n, i) => [n, values[i]!])),
      headers: request.headers,
      body: text ? JSON.parse(text) : undefined,
    };
    calls.push(call);
    const attempt = calls.filter((c) => c.operationId === call.operationId).length;
    const taken = await options.respond?.(call, attempt);
    if (taken) return taken;
    if (!route) return envelope(404, "not_found", `No operation at ${request.method} ${url.pathname}`);

    const { operation } = route;
    if (operation.security?.length && !/^Bearer \S+/.test(request.headers.get("authorization") ?? ""))
      return envelope(401, "unauthorized", "Send a valid API token as a Bearer token");
    const body = deref(operation.requestBody?.content?.["application/json"]?.schema ?? {});
    const missing = [
      ...(body.required ?? []).filter((name: string) => (call.body as Schema | undefined)?.[name] === undefined),
      ...(operation.parameters ?? [])
        .filter((p: Schema) => p.in === "query" && p.required && !url.searchParams.has(p.name))
        .map((p: Schema) => p.name),
    ];
    if (missing.length)
      return envelope(
        422,
        "invalid",
        "The input is not valid",
        missing.map((path: string) => ({ path, message: "Required" })),
      );
    const dryRun = url.searchParams.get("dry_run") === "true";
    if (dryRun && !operation["x-ca-dry-run"]) return envelope(422, "invalid", "This operation does not support dry_run");

    const [status, response] = Object.entries(operation.responses as Record<string, Schema>).find(([s]) => s.startsWith("2"))!;
    const override = options.bodies?.[route.operationId];
    const answer =
      override === undefined
        ? sample(response.content["application/json"].schema)
        : typeof override === "function"
          ? override(call)
          : override;
    return Response.json(answer, {
      status: dryRun ? 200 : Number(status),
      headers: {
        "RateLimit-Limit": "600",
        "RateLimit-Remaining": "599",
        "RateLimit-Reset": "42",
        ...(dryRun ? { "X-Dry-Run": "true" } : {}),
      },
    });
  }) as typeof globalThis.fetch;
  return { fetch, calls, last: () => calls.at(-1)! };
}

/** A fake of the two device endpoints: answers the token poll with the scripted outcomes, in order. */
export function fakeDevice(outcomes: (string | { cap?: number | null })[]) {
  const requests: { path: string; body: any }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(String(init.body));
    requests.push({ path, body });
    if (path === "/api/v1/auth/device/code") {
      if (!body.scopes?.length)
        return Response.json({ error: "invalid_request", error_description: "Ask for at least one scope" }, { status: 400 });
      return Response.json({
        device_code: "dev-1",
        user_code: "BCDF-GHJK",
        verification_uri: "https://ca.test/device",
        verification_uri_complete: "https://ca.test/device?user_code=BCDF-GHJK",
        expires_in: 600,
        interval: 5,
      });
    }
    const outcome = outcomes.shift() ?? "invalid_grant";
    if (typeof outcome === "string") return Response.json({ error: outcome, error_description: `it is ${outcome}` }, { status: 400 });
    return Response.json({
      access_token: `ca_${body.device_code === "dev-1" ? "org" : "x"}_secret`,
      token_type: "Bearer",
      scope: "campaigns:read campaigns:write",
      audience: "business",
      token: {
        id: "tok-1",
        name: "test",
        prefix: "ca_org_abcd",
        scopes: ["campaigns:read", "campaigns:write"],
        expires_at: null,
        daily_spend_cap_cents: outcome.cap ?? null,
        org_id: "org-1",
        creator_id: null,
      },
    });
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}
