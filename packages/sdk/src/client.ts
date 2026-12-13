import { version } from "../package.json";
import { ClickAmbassadorError, ConnectionError, errorFromResponse, InvalidError, requestIdOf, TimeoutError } from "./errors.js";
import { OPERATION_TABLE } from "./generated/operations.js";
import type { Resources } from "./generated/resources.js";
import { Page } from "./pagination.js";
import type { ItemOf, OperationDescriptor, OperationId, OptionsOf, ParamsOf, RequestOptions, ResponseOf } from "./types.js";

export const SDK_VERSION: string = version;
export const DEFAULT_BASE_URL = "https://clickambassador.com";

/** Every operation of the API document this package was generated from, by id. */
export const OPERATIONS = Object.fromEntries(
  OPERATION_TABLE.map(([id, method, path, flags]) => {
    const has = (letter: string) => flags.includes(letter);
    const paginated = has("o") ? "offset" : has("g") ? "page" : undefined;
    return [
      id,
      {
        id,
        method,
        path,
        mutates: has("m"),
        idempotent: has("i"),
        destructive: has("x"),
        moneyMovement: has("$"),
        dryRun: has("d"),
        public: has("p"),
        ...(paginated ? { paginated } : {}),
      },
    ];
  }),
) as Record<OperationId, OperationDescriptor & { id: OperationId }>;

export interface ClientOptions {
  /** An organization token (`ca_org_...`), a creator token (`ca_cre_...`) or an account token (`ca_acc_...`). Default: `CLICKAMBASSADOR_API_KEY`. */
  apiKey?: string;
  /** With an account token: the organization to act in, sent as `X-Organization-Id`. Default: `CLICKAMBASSADOR_ORGANIZATION_ID`. */
  organizationId?: string;
  /** Default: `CLICKAMBASSADOR_BASE_URL`, then https://clickambassador.com. */
  baseUrl?: string;
  /** Milliseconds one attempt may take. Default 30000. */
  timeoutMs?: number;
  /** Retries after the first attempt, on 429, 5xx (not 501) and network failures. Default 2. */
  maxRetries?: number;
  /** The fetch to use. Default: the runtime's. */
  fetch?: typeof fetch;
  /** Appended to the User-Agent, to name the tool built on this SDK. */
  userAgent?: string;
}

/** What came back besides the body. */
export interface ResponseMeta {
  status: number;
  headers: Headers;
  requestId?: string;
  /** The call was a dry run: nothing changed. */
  dryRun: boolean;
  /** The answer is the stored result of an earlier call with the same Idempotency-Key. */
  idempotencyReplayed: boolean;
  /** The token's rate limit as of this answer; `reset` is in seconds. */
  rateLimit?: { limit: number; remaining: number; reset: number };
}

type AnyOptions = RequestOptions & { dryRun?: boolean };
type Args<Id extends OperationId> =
  Record<never, never> extends ParamsOf<Id>
    ? [params?: ParamsOf<Id>, options?: OptionsOf<Id>]
    : [params: ParamsOf<Id>, options?: OptionsOf<Id>];

const env = (name: string): string | undefined => {
  try {
    return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[name] || undefined;
  } catch {
    return undefined; // a runtime that refuses access to the environment
  }
};
const camel = (s: string) => s.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });

/** How long to wait before retry number `attempt` (0 is the first): what the server asked for, else exponential with jitter. */
function retryDelay(attempt: number, headers?: Headers): number {
  const asked = headers?.get("retry-after");
  if (asked) {
    const ms = /^\d+(\.\d+)?$/.test(asked) ? Number(asked) * 1000 : Date.parse(asked) - Date.now();
    if (ms > 0) return Math.min(ms, 60_000);
  }
  return Math.min(8000, 500 * 2 ** attempt) * (0.5 + Math.random() / 2);
}

/** The Click Ambassador API client. Works wherever `fetch` does: Node 20+, browsers, Deno, Bun, edge runtimes. */
export class ClickAmbassador {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly #apiKey: string | undefined;
  readonly #organizationId: string | undefined;
  readonly #fetch: typeof fetch;
  readonly #userAgent: string;

  constructor(options: ClientOptions = {}) {
    this.#apiKey = options.apiKey ?? env("CLICKAMBASSADOR_API_KEY");
    this.#organizationId = options.organizationId ?? env("CLICKAMBASSADOR_ORGANIZATION_ID");
    this.baseUrl = (options.baseUrl ?? env("CLICKAMBASSADOR_BASE_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.#fetch = options.fetch ?? ((...args) => globalThis.fetch(...args));
    this.#userAgent = `clickambassador-js/${SDK_VERSION}${options.userAgent ? ` ${options.userAgent}` : ""}`;

    // The resource tree (`ca.campaigns.list`) is built from the operations table; `Resources` gives it its types.
    for (const op of Object.values(OPERATIONS)) {
      const parts = op.id.split(".").map(camel);
      let node = this as unknown as Record<string, any>;
      for (const part of parts.slice(0, -1)) node = node[part] ??= {};
      node[parts.at(-1)!] = (params?: Record<string, unknown>, opts?: AnyOptions) =>
        op.paginated ? this.#page(op, params, opts) : this.#send(op, params, opts).then((r) => r.body);
    }
  }

  /**
   * Calls an operation by id: `ca.request("campaigns.create", { name, type })`. Give an operation descriptor
   * (`{ method, path, ... }`) instead of an id to call one this version of the package does not know yet.
   */
  request<Id extends OperationId>(operation: Id, ...args: Args<Id>): Promise<ResponseOf<Id>>;
  request(operation: OperationDescriptor, params?: Record<string, unknown>, options?: AnyOptions): Promise<unknown>;
  request(operation: OperationId | OperationDescriptor, params?: object, options?: AnyOptions): Promise<unknown> {
    return this.#send(this.#resolve(operation), params as Record<string, unknown>, options).then((r) => r.body);
  }

  /** As `request`, and also returns the status, headers, request id, dry-run and replay marks and the rate limit. */
  requestWithResponse<Id extends OperationId>(operation: Id, ...args: Args<Id>): Promise<{ body: ResponseOf<Id>; response: ResponseMeta }>;
  requestWithResponse(
    operation: OperationDescriptor,
    params?: Record<string, unknown>,
    options?: AnyOptions,
  ): Promise<{ body: unknown; response: ResponseMeta }>;
  requestWithResponse(
    operation: OperationId | OperationDescriptor,
    params?: object,
    options?: AnyOptions,
  ): Promise<{ body: unknown; response: ResponseMeta }> {
    return this.#send(this.#resolve(operation), params as Record<string, unknown>, options);
  }

  /** A list operation as a `Page`: `for await (const campaign of ca.paginate("campaigns.list", { status: "active" }))`. */
  paginate<Id extends OperationId>(operation: Id, ...args: Args<Id>): Page<ResponseOf<Id>, ItemOf<Id>>;
  paginate(operation: OperationDescriptor, params?: Record<string, unknown>, options?: AnyOptions): Page<unknown, unknown>;
  paginate(operation: OperationId | OperationDescriptor, params?: object, options?: AnyOptions): Page<any, any> {
    return this.#page(this.#resolve(operation), params as Record<string, unknown>, options);
  }

  #resolve(operation: OperationId | OperationDescriptor): OperationDescriptor {
    if (typeof operation !== "string") return operation;
    const op = OPERATIONS[operation];
    if (!op)
      throw new TypeError(
        `Unknown operation: ${operation}. GET /api/v1/operations lists them; pass { method, path } to call one this package does not know yet.`,
      );
    return op;
  }

  #page(op: OperationDescriptor, params: Record<string, unknown> = {}, options?: AnyOptions): Page<any, any> {
    return new Page(
      (position) => this.#send(op, { ...params, ...position }, options).then((r) => r.body),
      op.paginated,
      params as { offset?: number; page?: number },
    );
  }

  async #send(
    op: OperationDescriptor,
    params: Record<string, unknown> = {},
    options: AnyOptions = {},
  ): Promise<{ body: unknown; response: ResponseMeta }> {
    const name = op.id ?? `${op.method} ${op.path}`;
    const method = op.method.toUpperCase();
    const rest = { ...params };
    const path = op.path.replace(/\{(\w+)\}/g, (_, key: string) => {
      const value = rest[key];
      delete rest[key];
      if (value === undefined || value === null || value === "") throw new TypeError(`${name} needs ${key}`);
      return encodeURIComponent(String(value));
    });
    const url = new URL(this.baseUrl + path);
    const mutating = op.mutates ?? method !== "GET";
    if (options.dryRun) {
      // The API refuses this too (422, never a real run); refusing here saves the round trip.
      if (op.dryRun === false) throw new InvalidError({ status: 422, code: "invalid", message: `${name} does not support a dry run` });
      url.searchParams.set("dry_run", "true");
    }

    // Everything that is not in the path goes in the query of a GET or DELETE and in the JSON body of anything else.
    let body: string | undefined;
    if (method === "GET" || method === "DELETE") {
      for (const [key, value] of Object.entries(rest)) {
        for (const one of Array.isArray(value) ? value : [value])
          if (one !== undefined && one !== null) url.searchParams.append(key, String(one));
      }
    } else if (Object.keys(rest).length) body = JSON.stringify(rest);

    const headers = new Headers({ accept: "application/json" });
    const apiKey = options.apiKey ?? this.#apiKey;
    if (apiKey && !op.public) headers.set("authorization", `Bearer ${apiKey}`);
    if (this.#organizationId && !op.public) headers.set("x-organization-id", this.#organizationId);
    if (body !== undefined) headers.set("content-type", "application/json");
    if (mutating) headers.set("idempotency-key", options.idempotencyKey ?? crypto.randomUUID());
    if (typeof document === "undefined") headers.set("user-agent", this.#userAgent); // browsers set their own
    for (const [key, value] of Object.entries(options.headers ?? {})) headers.set(key, value);

    // A retry may only repeat what cannot act twice: a read, an idempotent operation, or a call that carries a key.
    const retryable = !mutating || !!op.idempotent || headers.has("idempotency-key");
    const maxRetries = options.maxRetries ?? this.maxRetries;
    for (let attempt = 0; ; attempt++) {
      const last = attempt >= maxRetries || !retryable;
      let res: Response;
      try {
        res = await this.#attempt(url, { method, headers, body }, options.timeoutMs ?? this.timeoutMs, options.signal);
      } catch (err) {
        if (last || !(err instanceof ConnectionError)) throw err;
        await sleep(retryDelay(attempt), options.signal);
        continue;
      }
      const json = res.headers.get("content-type")?.includes("json");
      const text = res.status === 204 ? "" : await res.text();
      let parsed: unknown = text;
      if (json && text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          // left as text: errorFromResponse reports it
        }
      }
      if (res.ok) {
        const number = (header: string) => Number(res.headers.get(header));
        return {
          body: text === "" ? undefined : parsed,
          response: {
            status: res.status,
            headers: res.headers,
            requestId: requestIdOf(res.headers),
            dryRun: res.headers.get("x-dry-run") === "true",
            idempotencyReplayed: res.headers.get("idempotency-replayed") === "true",
            ...(res.headers.has("ratelimit-limit")
              ? {
                  rateLimit: {
                    limit: number("ratelimit-limit"),
                    remaining: number("ratelimit-remaining"),
                    reset: number("ratelimit-reset"),
                  },
                }
              : {}),
          },
        };
      }
      const error = errorFromResponse(res.status, res.headers, parsed);
      if (last || !(res.status === 429 || (res.status >= 500 && res.status !== 501))) throw error;
      await sleep(retryDelay(attempt, res.headers), options.signal);
    }
  }

  /** One attempt. shortcut: the timeout covers the wait for the answer's headers, not a slow body; move the timer if bodies grow large. */
  async #attempt(url: URL, init: RequestInit, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      return await this.#fetch(url, { ...init, signal: controller.signal });
    } catch (cause) {
      if (signal?.aborted) throw cause; // the caller gave up: not ours to wrap or retry
      if (timedOut)
        throw new TimeoutError({ status: 0, code: "timeout", message: `No answer from ${url.origin} within ${timeoutMs} ms`, cause });
      throw new ConnectionError({
        status: 0,
        code: "connection",
        message: `Could not reach ${url.origin}: ${cause instanceof Error ? cause.message : String(cause)}`,
        cause,
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }
}

// Declaration merging gives the class its generated resource tree; the constructor assigns every member of it.
export interface ClickAmbassador extends Resources {}

export { ClickAmbassadorError };
