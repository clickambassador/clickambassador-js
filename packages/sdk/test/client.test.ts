import { afterEach, describe, expect, it, vi } from "vitest";
import {
  API_VERSION,
  ClickAmbassador,
  ConflictError,
  ConnectionError,
  ForbiddenError,
  InternalError,
  InvalidError,
  NotFoundError,
  OPERATIONS,
  RateLimitedError,
  SDK_VERSION,
  TimeoutError,
  UnauthorizedError,
  UnsupportedError,
} from "../src/index.js";
import { OPERATION_SPECS } from "../src/spec.js";
import { mockApi, sample } from "./mock.js";

const client = (mock: ReturnType<typeof mockApi>, options = {}) =>
  new ClickAmbassador({ apiKey: "ca_org_test", baseUrl: "https://api.test", fetch: mock.fetch, ...options });
const fail = (status: number, code: string, headers: Record<string, string> = {}) =>
  Response.json({ error: { code, message: `it was ${code}` } }, { status, headers });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("every operation of the API document", () => {
  it("is in the client, once", () => {
    expect(Object.keys(OPERATIONS)).toEqual(OPERATION_SPECS.map((o) => o.id));
    expect(OPERATION_SPECS.length).toBeGreaterThan(200);
    expect(API_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it.each(OPERATION_SPECS.map((o) => [o.id, o] as const))("%s builds the request the document describes", async (id, op) => {
    const mock = mockApi();
    const ca = client(mock);
    const input = Object.fromEntries(Object.entries(op.fields).map(([name, field]) => [name, sample(field.schema)]));
    // A union body: send one variant of it, whole.
    const params = op.bodySchema
      ? { ...Object.fromEntries(Object.entries(input).filter(([n]) => op.fields[n]!.in === "path")), ...(sample(op.bodySchema) as object) }
      : input;

    // Through the resource tree, to prove the tree reaches every operation.
    const method = id.split(".").reduce((node: any, part) => node[part.replace(/_(\w)/g, (_, c) => c.toUpperCase())], ca);
    await method(params);

    const call = mock.last();
    expect(call.operationId).toBe(id);
    expect(call.method).toBe(op.method);
    const inPath = Object.keys(op.fields).filter((n) => op.fields[n]!.in === "path");
    expect(call.pathParams).toEqual(Object.fromEntries(inPath.map((n) => [n, String(params[n as keyof typeof params])])));
    const rest = Object.fromEntries(Object.entries(params).filter(([n]) => !inPath.includes(n)));
    if (op.method === "GET" || op.method === "DELETE") {
      expect(Object.fromEntries(call.url.searchParams)).toEqual(Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, String(v)])));
      expect(call.body).toBeUndefined();
    } else {
      expect(call.url.search).toBe("");
      expect(call.body).toEqual(Object.keys(rest).length ? rest : undefined);
      if (call.body) expect(call.headers.get("content-type")).toBe("application/json");
    }
    expect(call.headers.get("authorization")).toBe(op.public ? null : "Bearer ca_org_test");
    expect(call.headers.get("user-agent")).toBe(`clickambassador-js/${SDK_VERSION}`);
    expect(call.headers.get("accept")).toBe("application/json");
    // Every mutating call carries a key; a read never does.
    expect(call.headers.has("idempotency-key")).toBe(op.mutates);
  });
});

describe("configuration", () => {
  it("reads the token and the base URL from the environment, and the constructor wins", async () => {
    vi.stubEnv("CLICKAMBASSADOR_API_KEY", "ca_cre_env");
    vi.stubEnv("CLICKAMBASSADOR_BASE_URL", "https://env.test/");
    const mock = mockApi();
    await new ClickAmbassador({ fetch: mock.fetch }).me.get();
    expect(mock.last().url.href).toBe("https://env.test/api/v1/me");
    expect(mock.last().headers.get("authorization")).toBe("Bearer ca_cre_env");

    await new ClickAmbassador({ fetch: mock.fetch, apiKey: "ca_org_arg", baseUrl: "https://arg.test" }).me.get();
    expect(mock.last().url.origin).toBe("https://arg.test");
    expect(mock.last().headers.get("authorization")).toBe("Bearer ca_org_arg");
  });

  it("defaults to production and names the tool built on it", async () => {
    const mock = mockApi();
    const ca = new ClickAmbassador({ fetch: mock.fetch, userAgent: "my-tool/1.0" });
    expect(ca.baseUrl).toBe("https://clickambassador.com");
    await ca.public.categories.list();
    expect(mock.last().headers.get("user-agent")).toBe(`clickambassador-js/${SDK_VERSION} my-tool/1.0`);
  });

  it("sends a per-call token, as conversions.report needs", async () => {
    const mock = mockApi();
    await client(mock).request("me.get", {}, { apiKey: "cas_secret" });
    expect(mock.last().headers.get("authorization")).toBe("Bearer cas_secret");
  });
});

describe("request", () => {
  it("refuses a missing path parameter instead of calling /campaigns/undefined", async () => {
    const mock = mockApi();
    await expect(client(mock).request("campaigns.get", {} as never)).rejects.toThrow("campaigns.get needs id");
    expect(mock.calls).toHaveLength(0);
  });

  it("refuses an unknown operation id and accepts a descriptor for one it does not know yet", async () => {
    const mock = mockApi({ respond: () => Response.json({ data: { ok: true } }) });
    const ca = client(mock);
    expect(() => ca.request("nope.nothing" as never)).toThrow("Unknown operation");
    await expect(ca.request({ method: "POST", path: "/api/v1/things/{id}/poke" }, { id: "a b", hard: true })).resolves.toEqual({
      data: { ok: true },
    });
    expect(mock.last().url.pathname).toBe("/api/v1/things/a%20b/poke");
    expect(mock.last().body).toEqual({ hard: true });
    expect(mock.last().headers.has("idempotency-key")).toBe(true);
  });

  it("returns the response details on request", async () => {
    const mock = mockApi();
    const { body, response } = await client(mock).requestWithResponse("me.get");
    expect(body.data.audience).toBe("business");
    expect(response).toMatchObject({
      status: 200,
      dryRun: false,
      idempotencyReplayed: false,
      rateLimit: { limit: 600, remaining: 599, reset: 42 },
    });
  });

  it("returns CSV as text", async () => {
    const mock = mockApi({ respond: () => new Response("day,views\n2026-01-01,10\n", { headers: { "content-type": "text/csv" } }) });
    const csv = await client(mock).analytics.campaign.get({ id: "c1" }, { headers: { accept: "text/csv" } });
    expect(csv).toBe("day,views\n2026-01-01,10\n");
    expect(mock.last().headers.get("accept")).toBe("text/csv");
  });
});

describe("dry run and idempotency", () => {
  it("sends dry_run=true and reports the dry run", async () => {
    const mock = mockApi();
    const { response } = await client(mock).requestWithResponse("campaigns.publish", { id: "c1" }, { dryRun: true });
    expect(mock.last().url.searchParams.get("dry_run")).toBe("true");
    expect(response.dryRun).toBe(true);
    expect(response.status).toBe(200);
  });

  it("refuses a dry run of an operation that has none, without calling", async () => {
    const mock = mockApi();
    // @ts-expect-error campaigns.create has no dryRun option
    await expect(client(mock).campaigns.create({ name: "x", type: "clipping" }, { dryRun: true })).rejects.toBeInstanceOf(InvalidError);
    expect(mock.calls).toHaveLength(0);
  });

  it("generates a new key for each call and uses the caller's when given", async () => {
    const mock = mockApi();
    const ca = client(mock);
    await ca.campaigns.pause({ id: "c1" });
    await ca.campaigns.pause({ id: "c1" });
    const [a, b] = mock.calls.map((c) => c.headers.get("idempotency-key"));
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(a).not.toBe(b);
    await ca.campaigns.pause({ id: "c1" }, { idempotencyKey: "mine-1" });
    expect(mock.last().headers.get("idempotency-key")).toBe("mine-1");
  });
});

describe("retries", () => {
  it("retries 429 after Retry-After, with the same Idempotency-Key", async () => {
    vi.useFakeTimers();
    const mock = mockApi({ respond: (_, attempt) => (attempt === 1 ? fail(429, "rate_limited", { "Retry-After": "7" }) : undefined) });
    let done = false;
    const result = client(mock)
      .campaigns.pause({ id: "c1" })
      .then((r) => ((done = true), r));
    await vi.advanceTimersByTimeAsync(6900);
    expect(done).toBe(false); // still waiting out the 7 seconds the server asked for
    await vi.advanceTimersByTimeAsync(200);
    await expect(result).resolves.toHaveProperty("data");
    expect(mock.calls).toHaveLength(2);
    expect(mock.calls[0]!.headers.get("idempotency-key")).toBe(mock.calls[1]!.headers.get("idempotency-key"));
  });

  it("retries 5xx and network failures with backoff, then gives up", async () => {
    vi.useFakeTimers();
    const mock = mockApi({ respond: () => fail(503, "internal") });
    const failed = client(mock)
      .me.get()
      .catch((e) => e);
    await vi.runAllTimersAsync();
    expect(await failed).toBeInstanceOf(InternalError);
    expect(mock.calls).toHaveLength(3); // the first attempt and maxRetries = 2

    let attempts = 0;
    const flaky = new ClickAmbassador({
      apiKey: "k",
      fetch: (async () => {
        if (++attempts < 3) throw new TypeError("fetch failed");
        return Response.json({ data: [] });
      }) as typeof fetch,
    });
    const ok = flaky.brands.list();
    await vi.runAllTimersAsync();
    await expect(ok).resolves.toEqual({ data: [] });
    expect(attempts).toBe(3);
  });

  it.each([
    [400, "invalid"],
    [401, "unauthorized"],
    [404, "not_found"],
    [409, "conflict"],
    [501, "unsupported"],
  ])("does not retry %i", async (status, code) => {
    const mock = mockApi({ respond: () => fail(status, code) });
    await expect(client(mock).me.get()).rejects.toMatchObject({ status, code });
    expect(mock.calls).toHaveLength(1);
  });

  it("honours maxRetries: 0 and reports a network failure and a timeout as such", async () => {
    const down = new ClickAmbassador({
      apiKey: "k",
      maxRetries: 0,
      fetch: (async () => Promise.reject(new TypeError("fetch failed"))) as typeof fetch,
    });
    await expect(down.me.get()).rejects.toBeInstanceOf(ConnectionError);

    const slow = new ClickAmbassador({
      apiKey: "k",
      maxRetries: 0,
      timeoutMs: 5,
      fetch: ((_: unknown, init: RequestInit) =>
        new Promise((_, reject) =>
          init.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
        )) as typeof fetch,
    });
    await expect(slow.me.get()).rejects.toBeInstanceOf(TimeoutError);
  });

  it("stops at once when the caller aborts", async () => {
    const controller = new AbortController();
    const mock = mockApi({ respond: () => (controller.abort(new Error("stop")), fail(503, "internal")) });
    await expect(client(mock).me.get({}, { signal: controller.signal })).rejects.toThrow("stop");
    expect(mock.calls).toHaveLength(1);
  });
});

describe("errors", () => {
  it.each([
    [401, "unauthorized", UnauthorizedError],
    [403, "forbidden", ForbiddenError],
    [404, "not_found", NotFoundError],
    [422, "invalid", InvalidError],
    [409, "conflict", ConflictError],
    [429, "rate_limited", RateLimitedError],
    [501, "unsupported", UnsupportedError],
    [500, "internal", InternalError],
  ])("maps %i %s to its class", async (status, code, ErrorClass) => {
    const mock = mockApi({ respond: () => fail(status, code, { "x-request-id": "req_1", "Retry-After": "3" }) });
    const error = await client(mock, { maxRetries: 0 })
      .me.get()
      .catch((e) => e);
    expect(error).toBeInstanceOf(ErrorClass);
    expect(error).toMatchObject({ status, code, message: `it was ${code}`, requestId: "req_1" });
    if (error instanceof RateLimitedError) expect(error.retryAfter).toBe(3);
  });

  it("carries the field details of an invalid input", async () => {
    const mock = mockApi();
    const error = await client(mock)
      .request("campaigns.create", {} as never)
      .catch((e) => e);
    expect(error).toBeInstanceOf(InvalidError);
    expect(error.details).toEqual([
      { path: "name", message: "Required" },
      { path: "type", message: "Required" },
    ]);
  });

  it("answers the mock's 401 without a token, and copes with an answer that is not the envelope", async () => {
    const mock = mockApi();
    await expect(new ClickAmbassador({ fetch: mock.fetch, baseUrl: "https://api.test" }).me.get()).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    const html = mockApi({
      respond: () => new Response("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html", "cf-ray": "ray-9" } }),
    });
    await expect(client(html, { maxRetries: 0 }).me.get()).rejects.toMatchObject({ status: 502, code: "internal", requestId: "ray-9" });
  });
});

describe("pagination", () => {
  const items = Array.from({ length: 7 }, (_, i) => ({ id: `item-${i}` }));
  const slice = (call: { url: URL }, size: number) => {
    const offset = Number(call.url.searchParams.get("offset") ?? 0);
    const limit = Number(call.url.searchParams.get("limit") ?? size);
    return { offset, limit, data: items.slice(offset, offset + limit) };
  };

  it("awaits one page and iterates every item, by total", async () => {
    const mock = mockApi({
      bodies: {
        "campaigns.list": (call) =>
          (({ offset, limit, data }) => ({ data, pagination: { limit, offset, total: items.length } }))(slice(call, 25)),
      },
    });
    const ca = client(mock);
    const page = await ca.campaigns.list({ limit: 3 });
    expect(page.data).toHaveLength(3);
    expect(page.pagination.total).toBe(7);

    const seen: string[] = [];
    for await (const campaign of ca.campaigns.list({ limit: 3, status: "active" })) seen.push(campaign.id);
    expect(seen).toEqual(items.map((i) => i.id));
    expect(mock.calls.slice(1).map((c) => c.url.search)).toEqual([
      "?limit=3&status=active&offset=0",
      "?limit=3&status=active&offset=3",
      "?limit=3&status=active&offset=6",
    ]);
  });

  it("iterates by hasMore, and by a short page when the answer has neither", async () => {
    const mock = mockApi({
      bodies: {
        "creator.ledger.list": (call) =>
          (({ offset, limit, data }) => ({ data, pagination: { limit, offset, hasMore: offset + limit < items.length } }))(slice(call, 4)),
        "disputes.list": (call) => (({ offset, limit, data }) => ({ data, pagination: { limit, offset } }))(slice(call, 4)),
      },
    });
    const ca = client(mock);
    expect(await ca.creator.ledger.list({ limit: 4 }).all()).toHaveLength(7);
    expect(await ca.paginate("disputes.list", { limit: 4 }).all()).toHaveLength(7);
    expect(mock.calls).toHaveLength(4);
  });

  it("iterates by page number, from the page asked for", async () => {
    const mock = mockApi({
      bodies: {
        "public.campaigns.list": (call) => {
          const page = Number(call.url.searchParams.get("page") ?? 1);
          return { data: items.slice((page - 1) * 3, page * 3), pagination: { page, pageSize: 3, hasMore: page * 3 < items.length } };
        },
      },
    });
    const ca = client(mock);
    expect(await ca.public.campaigns.list().all()).toHaveLength(7);
    expect(mock.calls.map((c) => c.url.searchParams.get("page"))).toEqual(["1", "2", "3"]);
    expect(await ca.public.campaigns.list({ page: 3 }).all()).toHaveLength(1);
    const pages = [];
    for await (const page of ca.public.campaigns.list().pages()) pages.push(page.data.length);
    expect(pages).toEqual([3, 3, 1]);
  });
});
