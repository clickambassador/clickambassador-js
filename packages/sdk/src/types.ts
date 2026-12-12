import type { DryRunOperationId, OperationId } from "./generated/operations.js";
import type { operations } from "./generated/types.js";
import type { Page } from "./pagination.js";

export type { OperationId };

type Get<T, K extends PropertyKey> = K extends keyof T ? NonNullable<T[K]> : never;
type OrEmpty<T> = [T] extends [never] ? unknown : T;
type Parameters_<Id extends OperationId> = Get<operations[Id], "parameters">;
type JsonOf<T> = Get<Get<T, "content">, "application/json">;

/**
 * The input of an operation: its path parameters, query parameters and JSON body fields in one flat object
 * (a name means one thing across the three, as in the API's MCP tools).
 */
export type ParamsOf<Id extends OperationId> = OrEmpty<Get<Parameters_<Id>, "path">> &
  Omit<OrEmpty<Get<Parameters_<Id>, "query">>, "dry_run"> &
  OrEmpty<JsonOf<Get<operations[Id], "requestBody">>>;

/** The JSON body of an operation's successful answer: `{ data }`, or `{ data, pagination }` for a list. */
export type ResponseOf<Id extends OperationId> = JsonOf<
  Get<operations[Id], "responses">[keyof Get<operations[Id], "responses"> & (200 | 201 | 202)]
>;

/** One item of a list operation's `data`. */
export type ItemOf<Id extends OperationId> = ResponseOf<Id> extends { data: readonly (infer Item)[] } ? Item : never;

/** Options of one call. */
export interface RequestOptions {
  /**
   * Sent as the `Idempotency-Key` header of a mutating call. Generated when omitted, so a retry inside one call never
   * acts twice; pass your own to make a retry across processes safe too.
   */
  idempotencyKey?: string;
  /** Aborts the call. */
  signal?: AbortSignal;
  /** Milliseconds one attempt may take. Overrides the client's `timeoutMs`. */
  timeoutMs?: number;
  /** Overrides the client's `maxRetries`. */
  maxRetries?: number;
  /** Extra headers, such as `{ accept: "text/csv" }` on the analytics operations. */
  headers?: Record<string, string>;
  /** A token for this call only, such as a campaign's conversion secret for `conversions.report`. */
  apiKey?: string;
}

/** `dryRun` exists only on the operations that support it. */
export type OptionsOf<Id extends OperationId> = RequestOptions &
  (Id extends DryRunOperationId
    ? {
        /** Validate and answer as the real call would, changing nothing. */
        dryRun?: boolean;
      }
    : unknown);

type Args<Id extends OperationId> =
  Record<never, never> extends ParamsOf<Id>
    ? [params?: ParamsOf<Id>, options?: OptionsOf<Id>]
    : [params: ParamsOf<Id>, options?: OptionsOf<Id>];

export type Method<Id extends OperationId> = (...args: Args<Id>) => Promise<ResponseOf<Id>>;
/** Await it for one page, or `for await` it for every item of every page. */
export type PagedMethod<Id extends OperationId> = (...args: Args<Id>) => Page<ResponseOf<Id>, ItemOf<Id>>;

/** What the client must know to call an operation. `OPERATIONS` holds one per operation of the API document. */
export interface OperationDescriptor {
  id?: string;
  method: string;
  /** With `{name}` placeholders, such as `/api/v1/campaigns/{id}`. */
  path: string;
  mutates?: boolean;
  idempotent?: boolean;
  destructive?: boolean;
  moneyMovement?: boolean;
  dryRun?: boolean;
  /** Needs no credentials. */
  public?: boolean;
  paginated?: "offset" | "page";
}

/** One input of an operation, as JSON Schema. */
export interface FieldSpec {
  in: "path" | "query" | "body";
  required: boolean;
  schema: Record<string, unknown>;
}

/** The full description of an operation (`@clickambassador/sdk/spec`). */
export interface OperationSpec extends OperationDescriptor {
  id: string;
  audience: "business" | "creator" | "any";
  area: string;
  scopes: string[];
  summary: string;
  description: string;
  mutates: boolean;
  idempotent: boolean;
  destructive: boolean;
  moneyMovement: boolean;
  dryRun: boolean;
  public: boolean;
  /** Also answers CSV when asked with `accept: text/csv`. */
  csv?: boolean;
  fields: Record<string, FieldSpec>;
  /** Set when the body is a union of objects; `fields` then lists every variant's fields as optional. */
  bodySchema?: Record<string, unknown>;
}

export interface ScopeSpec {
  audience: "business" | "creator" | "any";
  description: string;
}
