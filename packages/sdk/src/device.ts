import { DEFAULT_BASE_URL, SDK_VERSION } from "./client.js";

/** Device login (RFC 8628): a tool asks for a token, a person approves it at https://clickambassador.com/device. */

export interface DeviceEndpoint {
  /** Default: `CLICKAMBASSADOR_BASE_URL`, then https://clickambassador.com. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

export interface DeviceLoginRequest extends DeviceEndpoint {
  /** Shown to the person who approves, and the name of the token. */
  clientName: string;
  audience: "business" | "creator";
  /** At least one, such as `["campaigns:read"]` or `["*"]`. The person may grant fewer. */
  scopes: string[];
}

export interface DeviceLogin {
  deviceCode: string;
  /** What the person types, such as `BCDF-GHJK`. */
  userCode: string;
  verificationUri: string;
  /** The same page with the code filled in. */
  verificationUriComplete: string;
  /** Seconds until the codes expire. */
  expiresIn: number;
  /** Seconds to wait between polls. */
  interval: number;
}

export interface DeviceToken {
  /** The API token. It is returned once and cannot be read again. */
  accessToken: string;
  audience: "business" | "creator";
  scopes: string[];
  /** Seconds until the token expires; absent when it does not. */
  expiresIn?: number;
  token: {
    id: string;
    name: string;
    prefix: string;
    scopes: string[];
    expiresAt: string | null;
    dailySpendCapCents: number | null;
    orgId: string | null;
    creatorId: string | null;
  };
}

export class DeviceLoginError extends Error {
  /** OAuth's error: `access_denied`, `expired_token`, `invalid_grant`, `invalid_scope`, `invalid_request`, `slow_down`... */
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "DeviceLoginError";
    this.code = code;
  }
}

const base = (o: DeviceEndpoint) => {
  const fromEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.CLICKAMBASSADOR_BASE_URL;
  return (o.baseUrl ?? (fromEnv || DEFAULT_BASE_URL)).replace(/\/+$/, "");
};

async function post(o: DeviceEndpoint, path: string, body: unknown): Promise<{ status: number; json: Record<string, any> }> {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (typeof document === "undefined") headers["user-agent"] = `clickambassador-js/${SDK_VERSION}`;
  const res = await (o.fetch ?? fetch)(`${base(o)}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json: typeof json === "object" && json !== null ? json : {} };
}

/** Step 1: asks for the codes. Show `userCode` and `verificationUri` (or open `verificationUriComplete`), then poll. */
export async function startDeviceLogin(request: DeviceLoginRequest): Promise<DeviceLogin> {
  const { status, json } = await post(request, "/api/v1/auth/device/code", {
    client_name: request.clientName,
    audience: request.audience,
    scopes: request.scopes,
  });
  if (status !== 200 || typeof json.device_code !== "string")
    throw new DeviceLoginError(json.error ?? "invalid_request", json.error_description ?? `The device endpoint answered ${status}`);
  return {
    deviceCode: json.device_code,
    userCode: json.user_code,
    verificationUri: json.verification_uri,
    verificationUriComplete: json.verification_uri_complete ?? json.verification_uri,
    expiresIn: json.expires_in,
    interval: json.interval ?? 5,
  };
}

/** One poll: the token, or `null` while the person has not answered. Throws `DeviceLoginError` when the login is over. */
export async function pollDeviceLoginOnce(
  login: Pick<DeviceLogin, "deviceCode">,
  endpoint: DeviceEndpoint = {},
): Promise<DeviceToken | null | "slow_down"> {
  const { status, json } = await post(endpoint, "/api/v1/auth/device/token", {
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: login.deviceCode,
  });
  if (status === 200 && typeof json.access_token === "string") {
    const t = json.token ?? {};
    return {
      accessToken: json.access_token,
      audience: json.audience,
      scopes: String(json.scope ?? "")
        .split(" ")
        .filter(Boolean),
      ...(typeof json.expires_in === "number" ? { expiresIn: json.expires_in } : {}),
      token: {
        id: t.id,
        name: t.name,
        prefix: t.prefix,
        scopes: t.scopes ?? [],
        expiresAt: t.expires_at ?? null,
        dailySpendCapCents: t.daily_spend_cap_cents ?? null,
        orgId: t.org_id ?? null,
        creatorId: t.creator_id ?? null,
      },
    };
  }
  if (json.error === "authorization_pending") return null;
  if (json.error === "slow_down") return "slow_down";
  throw new DeviceLoginError(json.error ?? "server_error", json.error_description ?? `The device endpoint answered ${status}`);
}

/**
 * Step 2: polls until the person approves (resolves with the token) or the login ends (rejects with `DeviceLoginError`:
 * `access_denied`, `expired_token`, ...). Waits `interval` seconds between polls and slows down when told to.
 */
export async function pollDeviceLogin(
  login: Pick<DeviceLogin, "deviceCode" | "interval" | "expiresIn">,
  options: DeviceEndpoint & { signal?: AbortSignal /** For tests: how to wait. */; sleep?: (ms: number) => Promise<void> } = {},
): Promise<DeviceToken> {
  const wait = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = Date.now() + login.expiresIn * 1000;
  let interval = login.interval;
  for (;;) {
    await wait(interval * 1000);
    if (options.signal?.aborted) throw options.signal.reason;
    let result: Awaited<ReturnType<typeof pollDeviceLoginOnce>>;
    try {
      result = await pollDeviceLoginOnce(login, options);
    } catch (err) {
      if (err instanceof DeviceLoginError) throw err;
      result = null; // the network dropped one poll: the next one may get through
    }
    if (result === "slow_down") interval += 5;
    else if (result) return result;
    if (Date.now() >= deadline) throw new DeviceLoginError("expired_token", "The code expired before it was approved; start again");
  }
}
