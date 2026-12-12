export type ErrorCode = "unauthorized" | "forbidden" | "not_found" | "invalid" | "conflict" | "rate_limited" | "unsupported" | "internal";

export interface ErrorDetail {
  path: string;
  message: string;
}

/** Any failure of an API call. `status` is 0 when no answer arrived. */
export class ClickAmbassadorError extends Error {
  /** HTTP status; 0 when the request never got an answer. */
  readonly status: number;
  /** `error.code` of the API's error envelope; `connection` or `timeout` when no answer arrived. */
  readonly code: ErrorCode | "connection" | "timeout" | (string & {});
  /** For `invalid`: the fields that failed, as `{ path, message }`. */
  readonly details?: ErrorDetail[];
  /** The request id header of the answer, when there is one. Quote it to support. */
  readonly requestId?: string;
  /** The answer's headers. */
  readonly headers?: Headers;

  constructor(init: {
    status: number;
    code: string;
    message: string;
    details?: ErrorDetail[];
    requestId?: string;
    headers?: Headers;
    cause?: unknown;
  }) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = new.target.name;
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
    this.requestId = init.requestId;
    this.headers = init.headers;
  }
}

/** 401: no token, or one that is unknown, revoked or expired. */
export class UnauthorizedError extends ClickAmbassadorError {}
/** 403: missing scope, wrong audience, role too low, or the daily spending cap is reached. */
export class ForbiddenError extends ClickAmbassadorError {}
/** 404: no such thing, or it belongs to another organization or creator. */
export class NotFoundError extends ClickAmbassadorError {}
/** 422: the input fails its schema (see `details`) or the domain rejects it. */
export class InvalidError extends ClickAmbassadorError {}
/** 409: the state machine refuses, or an Idempotency-Key was reused for a different request. */
export class ConflictError extends ClickAmbassadorError {}
/** 429: too many requests this minute. `retryAfter` is in seconds. */
export class RateLimitedError extends ClickAmbassadorError {
  get retryAfter(): number | undefined {
    const seconds = Number(this.headers?.get("retry-after") ?? this.headers?.get("ratelimit-reset"));
    return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
  }
}
/** 501: the platform cannot do it. Never retried and never answered with invented data. */
export class UnsupportedError extends ClickAmbassadorError {}
/** 5xx: a failure on the API's side. */
export class InternalError extends ClickAmbassadorError {}
/** No answer: DNS, TLS, a dropped connection. */
export class ConnectionError extends ClickAmbassadorError {}
/** No answer within `timeoutMs`. */
export class TimeoutError extends ConnectionError {}

const BY_CODE: Record<string, typeof ClickAmbassadorError> = {
  unauthorized: UnauthorizedError,
  forbidden: ForbiddenError,
  not_found: NotFoundError,
  invalid: InvalidError,
  conflict: ConflictError,
  rate_limited: RateLimitedError,
  unsupported: UnsupportedError,
  internal: InternalError,
};
const BY_STATUS: Record<number, ErrorCode> = {
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  422: "invalid",
  429: "rate_limited",
  501: "unsupported",
};

/** The request id of an answer: the API's own header when it sends one, otherwise the edge's ray id. */
export const requestIdOf = (headers: Headers): string | undefined =>
  headers.get("x-request-id") ?? headers.get("request-id") ?? headers.get("cf-ray") ?? undefined;

/** The typed error for a failed answer. `body` is the parsed JSON, or the text when it was not JSON. */
export function errorFromResponse(status: number, headers: Headers, body: unknown): ClickAmbassadorError {
  const envelope = (body as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)?.error;
  const code = typeof envelope?.code === "string" ? envelope.code : (BY_STATUS[status] ?? "internal");
  const message =
    typeof envelope?.message === "string"
      ? envelope.message
      : `The API answered ${status}${typeof body === "string" && body ? `: ${body.slice(0, 200)}` : ""}`;
  const ErrorClass = BY_CODE[code] ?? (status >= 500 ? InternalError : ClickAmbassadorError);
  return new ErrorClass({
    status,
    code,
    message,
    details: Array.isArray(envelope?.details) ? (envelope.details as ErrorDetail[]) : undefined,
    requestId: requestIdOf(headers),
    headers,
  });
}
