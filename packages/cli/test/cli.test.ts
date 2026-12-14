import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OPERATION_SPECS } from "@clickambassador/sdk/spec";
import { describe, expect, it } from "vitest";
import { fakeDevice, type MockOptions, mockApi, sample } from "../../sdk/test/mock.js";
import { GLOBAL_FLAGS, kebab } from "../src/args.js";
import { EXIT, type Io, run } from "../src/cli.js";

interface Setup extends MockOptions {
  env?: Record<string, string>;
  /** A person at a terminal (prompts allowed, tables by default). Default: an agent, piped. */
  terminal?: boolean;
  answers?: string[];
  stdin?: string;
  device?: ReturnType<typeof fakeDevice>;
  dir?: string;
}

function cli(setup: Setup = {}) {
  const mock = mockApi(setup);
  const dir = setup.dir ?? mkdtempSync(join(tmpdir(), "ca-cli-"));
  const opened: string[] = [];
  const mcp: unknown[] = [];
  const answers = [...(setup.answers ?? [])];
  const ca = async (...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const io: Io = {
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
      env: {
        CLICKAMBASSADOR_CONFIG_DIR: dir,
        CLICKAMBASSADOR_BASE_URL: "https://api.test",
        CLICKAMBASSADOR_API_KEY: "ca_org_test",
        ...setup.env,
      },
      interactive: !!setup.terminal,
      stdoutIsTTY: !!setup.terminal,
      fetch: ((input: string | URL, init?: RequestInit) =>
        String(input).includes("/auth/device/") && setup.device
          ? setup.device.fetch(input, init)
          : mock.fetch(input, init)) as typeof fetch,
      prompt: async () => answers.shift() ?? "",
      readStdin: async () => setup.stdin ?? "",
      openBrowser: (url) => void opened.push(url),
      sleep: async () => {},
      runMcp: async (options) => void mcp.push(options),
    };
    const code = await run(argv, io);
    return {
      code,
      out: out.join("\n"),
      err: err.join("\n"),
      json: () => JSON.parse(out.join("\n")),
      error: () => JSON.parse(err.at(-1)!).error,
    };
  };
  return { ca, mock, dir, opened, mcp };
}
const UUID = "3f2a8c1e-5b7d-4e9a-8c1b-2d3e4f5a6b7c";

describe("arguments become the request", () => {
  it("maps flags to the query of a read", async () => {
    const { ca, mock } = cli();
    expect((await ca("campaigns", "list", "--status", "active", "--limit=5")).code).toBe(0);
    expect([mock.last().method, mock.last().url.pathname, mock.last().url.search]).toEqual([
      "GET",
      "/api/v1/campaigns",
      "?status=active&limit=5",
    ]);
    expect(mock.last().headers.get("authorization")).toBe("Bearer ca_org_test");
    expect(mock.last().headers.get("user-agent")).toMatch(/^clickambassador-js\/\S+ clickambassador-cli\/\S+$/);
  });

  it("names the organization an account token acts in with --org or the environment", async () => {
    const { ca, mock } = cli();
    await ca("campaigns", "list");
    expect(mock.last().headers.has("x-organization-id")).toBe(false);
    await ca("campaigns", "list", "--org", "org-1");
    expect(mock.last().headers.get("x-organization-id")).toBe("org-1");
    const fromEnv = cli({ env: { CLICKAMBASSADOR_ORGANIZATION_ID: "org-2" } });
    await fromEnv.ca("campaigns", "list");
    expect(fromEnv.mock.last().headers.get("x-organization-id")).toBe("org-2");
  });

  it("help shows a JSON option's fields in full, and --data @- reads stdin", async () => {
    const help = (await cli().ca("campaigns", "create", "--help")).out;
    expect(help).not.toContain("…");
    for (const field of ["maxPayoutPerCreatorCents", "milestones", "conversionEvent", "lengthGuidance", "minFollowers (integer or null)"])
      expect(help).toContain(field);
    const { ca, mock } = cli({ stdin: '{"name":"From stdin","type":"clipping"}' });
    expect((await ca("campaigns", "create", "--data", "@-")).code).toBe(0);
    expect(mock.last().body).toMatchObject({ name: "From stdin" });
  });

  it("takes path parameters as words or flags, and dashes for underscores", async () => {
    const { ca, mock } = cli();
    await ca("campaigns", "get", "c1");
    expect(mock.last().url.pathname).toBe("/api/v1/campaigns/c1");
    await ca("campaigns", "budget", "get", "--id", "c2");
    expect(mock.last().url.pathname).toBe("/api/v1/campaigns/c2/budget");
    await ca("creator-lists", "members", "add", "l1", "--creator", UUID);
    expect(mock.last().operationId).toBe("creator_lists.members.add");
    expect(mock.last().pathParams).toEqual({ id: "l1", creatorId: UUID });
  });

  it("maps flags to a typed JSON body: --campaign is campaignId, lists, numbers, JSON", async () => {
    const { ca, mock } = cli();
    await ca("creator", "publications", "submit", "--campaign", UUID, "--social-account", UUID, "--url", "https://tiktok.com/@a/video/1");
    expect(mock.last().operationId).toBe("creator.publications.submit");
    expect(mock.last().body).toEqual({ campaignId: UUID, socialAccountId: UUID, url: "https://tiktok.com/@a/video/1" });

    await ca(
      "campaigns",
      "create",
      "--name",
      "Summer",
      "--type",
      "clipping",
      "--platforms",
      "tiktok,youtube",
      "--budget-cents",
      "500000",
      "--config",
      '{"cpmCents":300}',
      "--brand-id",
      "null",
      "--use-defaults",
    );
    expect(mock.last().body).toEqual({
      name: "Summer",
      type: "clipping",
      platforms: ["tiktok", "youtube"],
      budgetCents: 500000,
      config: { cpmCents: 300 },
      brandId: null,
      useDefaults: true,
    });
    expect(mock.last().headers.get("idempotency-key")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("refuses a fraction of a cent, a bad choice and an unknown option, before calling", async () => {
    const { ca, mock } = cli();
    expect(await ca("campaigns", "create", "--name", "x", "--type", "clipping", "--budget-cents", "12.5")).toMatchObject({
      code: EXIT.usage,
    });
    expect(await ca("campaigns", "list", "--status", "nope")).toMatchObject({ code: EXIT.usage });
    const unknown = await ca("campaigns", "list", "--colour", "red");
    expect(unknown.code).toBe(EXIT.usage);
    expect(JSON.parse(unknown.err).error).toMatchObject({ code: "usage" });
    expect(await ca("campaigns", "get")).toMatchObject({ code: EXIT.usage });
    expect(await ca("campaigns", "frobnicate")).toMatchObject({ code: EXIT.usage });
    expect(mock.calls.filter((c) => c.operationId !== "operations.list")).toHaveLength(0);
  });

  it("call takes an operation id and --data from text, a file or stdin; flags win", async () => {
    const { ca, mock, dir } = cli({ stdin: '{"name":"From stdin"}' });
    await ca("call", "campaigns.update", "--id", "c1", "--data", '{"name":"A","industry":"games"}', "--name", "B");
    expect([mock.last().method, mock.last().url.pathname, mock.last().body]).toEqual([
      "PATCH",
      "/api/v1/campaigns/c1",
      { name: "B", industry: "games" },
    ]);
    writeFileSync(join(dir, "body.json"), '{"name":"From file","type":"ambassador"}');
    await ca("call", "campaigns.create", "--data", `@${join(dir, "body.json")}`);
    expect(mock.last().body).toEqual({ name: "From file", type: "ambassador" });
    await ca("call", "campaigns.update", "c1", "-d", "-");
    expect(mock.last().body).toEqual({ name: "From stdin" });
    expect(await ca("call", "campaigns.create", "--data", "not json")).toMatchObject({ code: EXIT.usage });
  });

  it.each(OPERATION_SPECS.map((o) => [o.id, o] as const))(
    "%s: flags built from the document reach the API as documented",
    async (id, op) => {
      const { ca, mock } = cli();
      const input = Object.fromEntries(Object.entries(op.fields).map(([name, field]) => [name, sample(field.schema)]));
      const argv = Object.entries(input).flatMap(([name, v]) => [
        `--${kebab(name)}`,
        typeof v === "object" && v !== null ? JSON.stringify(v) : String(v),
      ]);
      const result = await ca(...id.split("."), ...argv, "--yes");
      expect(result.err).toBe("");
      expect(result.code).toBe(0);
      const call = mock.last();
      expect(call.operationId).toBe(id);
      const rest = Object.fromEntries(Object.entries(input).filter(([n]) => op.fields[n]!.in !== "path"));
      if (op.method === "GET" || op.method === "DELETE")
        expect(Object.fromEntries(call.url.searchParams)).toEqual(Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, String(v)])));
      else expect(call.body).toEqual(Object.keys(rest).length ? rest : undefined);
    },
  );

  it("no operation field is named like an option of every command", () => {
    const fields = new Set(OPERATION_SPECS.flatMap((o) => Object.keys(o.fields).map(kebab)));
    expect(Object.keys(GLOBAL_FLAGS).filter((f) => fields.has(f))).toEqual([]);
    const roots = new Set(OPERATION_SPECS.map((o) => o.id.split(".")[0]));
    expect(
      ["login", "logout", "whoami", "profiles", "ops", "call", "plan", "apply", "doctor", "mcp", "completion", "help"].filter((c) =>
        roots.has(c),
      ),
    ).toEqual([]);
  });

  it("runs an operation newer than the CLI, found in the live index and remembered", async () => {
    const fresh = {
      id: "campaigns.duplicate",
      audience: "business",
      area: "campaigns",
      scope: "campaigns:write",
      method: "POST",
      path: "/api/v1/campaigns/{id}/duplicate",
      summary: "Duplicate a campaign",
      flags: { mutates: true, idempotent: false, destructive: false, moneyMovement: false },
      dryRun: false,
      public: false,
    };
    const { ca, mock } = cli({
      bodies: { "operations.list": { data: [fresh] } },
      respond: (call) => (call.url.pathname.endsWith("/duplicate") ? Response.json({ data: { id: "copy" } }, { status: 201 }) : undefined),
    });
    const result = await ca("campaigns", "duplicate", "c1", "--name", "Copy", "--keep-budget", "true", "--budget-cents", "100");
    expect(result.json()).toEqual({ data: { id: "copy" } });
    expect(mock.last().body).toEqual({ name: "Copy", keepBudget: true, budgetCents: 100 });
    await ca("campaigns", "duplicate", "c2");
    expect(mock.calls.filter((c) => c.operationId === "operations.list")).toHaveLength(1); // the index is cached
    expect((await ca("ops", "duplicate")).json().data).toEqual([expect.objectContaining({ id: "campaigns.duplicate", new: true })]);
  });
});

describe("options of every command", () => {
  it("--dry-run and --idempotency-key travel; a dry run is refused where there is none", async () => {
    const { ca, mock } = cli();
    const result = await ca("campaigns", "publish", "c1", "--dry-run", "--idempotency-key", "k-1");
    expect(result.err).toBe("Dry run: nothing changed.");
    expect(mock.last().url.search).toBe("?dry_run=true");
    expect(mock.last().headers.get("idempotency-key")).toBe("k-1");
    expect(await ca("campaigns", "refund", "c1", "--dry-run")).toMatchObject({ code: EXIT.usage });
  });

  it("--all follows pagination; --jq and --fields select", async () => {
    const items = Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, name: `Campaign ${i}`, status: "active" }));
    const { ca, mock } = cli({
      bodies: {
        "campaigns.list": (call) => {
          const offset = Number(call.url.searchParams.get("offset") ?? 0);
          return { data: items.slice(offset, offset + 2), pagination: { limit: 2, offset, total: 5 } };
        },
      },
    });
    expect((await ca("campaigns", "list", "--limit", "2", "--all")).json().data).toHaveLength(5);
    expect(mock.calls).toHaveLength(3);
    expect((await ca("campaigns", "list", "--limit", "2", "--jq", ".data[].id")).out).toBe("c0\nc1");
    expect((await ca("campaigns", "list", "--jq", ".pagination.total")).out).toBe("5");
    expect((await ca("campaigns", "list", "--limit", "2", "--fields", "id,status")).json().data).toEqual([
      { id: "c0", status: "active" },
      { id: "c1", status: "active" },
    ]);
    expect(await ca("campaigns", "get", "c1", "--all")).toMatchObject({ code: EXIT.usage });
    expect(await ca("campaigns", "list", "--jq", "map(.id)")).toMatchObject({ code: EXIT.usage });
  });

  it("prints a table in a terminal and JSON when piped or asked", async () => {
    const bodies = { "brands.list": { data: [{ id: "b1", name: "Acme", logo: { url: "x" } }] } };
    const table = await cli({ terminal: true, bodies }).ca("brands", "list");
    expect(table.out).toBe("ID  NAME\nb1  Acme");
    expect((await cli({ terminal: true, bodies }).ca("brands", "list", "--json")).json().data[0].name).toBe("Acme");
    expect((await cli({ bodies }).ca("brands", "list")).json().data[0].id).toBe("b1");
  });

  it("--csv asks for CSV and prints it as it came", async () => {
    const { ca, mock } = cli({
      respond: (call) =>
        call.headers.get("accept") === "text/csv"
          ? new Response("day,views\n1,2\n", { headers: { "content-type": "text/csv" } })
          : undefined,
    });
    expect((await ca("analytics", "campaign", "get", "c1", "--csv")).out).toBe("day,views\n1,2");
    expect(mock.last().headers.get("accept")).toBe("text/csv");
  });

  it("shows help without calling", async () => {
    const { ca, mock } = cli();
    expect((await ca("--help")).out).toContain("Usage: ca <command>");
    const help = await ca("campaigns", "fund", "--help");
    expect(help.out).toContain("POST /api/v1/campaigns/{id}/fund");
    expect(help.out).toContain("MOVES MONEY");
    expect(help.out).toContain("--amount-cents");
    expect((await ca("campaigns", "program")).out).toContain("ca campaigns program connect");
    expect((await ca("login", "--help")).out).toContain("--spend-cap");
    expect(mock.calls).toHaveLength(0);
  });
});

describe("failures", () => {
  it.each([
    [401, "unauthorized", 3],
    [403, "forbidden", 4],
    [404, "not_found", 5],
    [422, "invalid", 6],
    [409, "conflict", 7],
    [429, "rate_limited", 8],
    [501, "unsupported", 9],
    [500, "internal", 1],
  ])(
    "%i %s exits %i, with the error as JSON on stderr",
    async (status, code, exit) => {
      const { ca } = cli({
        respond: () =>
          Response.json(
            { error: { code, message: `it was ${code}`, details: [{ path: "name", message: "Required" }] } },
            { status, headers: { "x-request-id": "req_9", "retry-after": "0" } },
          ),
      });
      const result = await ca("campaigns", "list", "--idempotency-key", "x");
      expect(result.code).toBe(exit);
      expect(result.out).toBe("");
      expect(JSON.parse(result.err)).toEqual({
        error: { code, message: `it was ${code}`, details: [{ path: "name", message: "Required" }], status, requestId: "req_9" },
      });
    },
    15_000,
  );

  it("exits 10 when the API cannot be reached, and reads plainly in a terminal", async () => {
    const down = cli({ terminal: true, respond: () => Promise.reject(new TypeError("fetch failed")) });
    const result = await down.ca("campaigns", "list");
    expect(result.code).toBe(EXIT.connection);
    expect(result.err).toContain("Error (connection): Could not reach https://api.test");
  }, 15_000);

  it("says how to sign in when there is no token", async () => {
    const result = await cli({ terminal: true, env: { CLICKAMBASSADOR_API_KEY: "" } }).ca("campaigns", "list");
    expect(result.code).toBe(EXIT.unauthorized);
    expect(result.err).toContain("ca login");
  });
});

describe("destructive and money-moving operations", () => {
  it("never prompts an agent: without --yes they are refused, with it they run", async () => {
    const { ca, mock } = cli();
    for (const argv of [
      ["brands", "delete", "b1"],
      ["campaigns", "fund", "c1", "--amount-cents", "5000"],
    ]) {
      const refused = await ca(...argv);
      expect(refused.code).toBe(EXIT.confirmation);
      expect(JSON.parse(refused.err).error.message).toContain("--yes");
    }
    expect(mock.calls).toHaveLength(0);
    expect((await ca("campaigns", "fund", "c1", "--amount-cents", "5000", "--yes")).code).toBe(0);
    expect(mock.last().body).toEqual({ amountCents: 5000 });
    expect((await ca("brands", "delete", "b1", "-y")).code).toBe(0);
  });

  it("asks a person, and a dry run needs no asking", async () => {
    const no = cli({ terminal: true, answers: ["n"] });
    expect((await no.ca("campaigns", "cancel", "c1")).code).toBe(EXIT.confirmation);
    expect(no.mock.calls).toHaveLength(0);
    const yes = cli({ terminal: true, answers: ["y"] });
    expect((await yes.ca("campaigns", "cancel", "c1")).code).toBe(0);
    expect(yes.mock.last().operationId).toBe("campaigns.cancel");
    const dry = cli();
    expect((await dry.ca("campaigns", "fund", "c1", "--amount-cents", "5000", "--dry-run")).code).toBe(0);
    expect(dry.mock.last().url.search).toBe("?dry_run=true");
  });
});

describe("login", () => {
  const signedOut = { CLICKAMBASSADOR_API_KEY: "" };

  it("shows the code, waits for approval, stores the token for its owner only, and uses it", async () => {
    const device = fakeDevice(["authorization_pending", {}]);
    const { ca, mock, dir, opened } = cli({ device, env: signedOut, terminal: true });
    const result = await ca("login", "--audience", "business");
    expect(result.code).toBe(0);
    expect(result.err).toContain("enter the code BCDF-GHJK");
    expect(opened).toEqual(["https://ca.test/device?user_code=BCDF-GHJK"]);
    expect(result.out).toContain('Stored as the profile "default"');
    expect(result.out + result.err).not.toContain("ca_org_secret");
    // Without --scopes: everything but moving money.
    expect(device.requests[0]!.body.scopes).toContain("campaigns:write");
    expect(device.requests[0]!.body.scopes).not.toContain("money:write");
    expect(device.requests[0]!.body.scopes).not.toContain("payouts:write");

    const file = join(dir, "config.json");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
      current: "default",
      profiles: { default: { apiKey: "ca_org_secret", audience: "business", tokenId: "tok-1" } },
    });

    await ca("whoami");
    expect(mock.last().headers.get("authorization")).toBe("Bearer ca_org_secret");
  });

  it("keeps several profiles, never prints a token, and never opens a browser for an agent", async () => {
    const device = fakeDevice([{}, {}]);
    const { ca, mock, opened } = cli({ device, env: signedOut });
    const first = await ca("login", "--profile", "acme", "--scopes", "campaigns:read,analytics:read");
    expect(first.json()).toMatchObject({ profile: "acme", audience: "business", tokenId: "tok-1" });
    expect(JSON.stringify(first)).not.toContain("ca_org_secret");
    expect(device.requests[0]!.body.scopes).toEqual(["campaigns:read", "analytics:read"]);
    expect(opened).toEqual([]);
    await ca("login", "--profile", "other", "--audience", "creator", "--read-only");
    expect(device.requests[2]!.body).toMatchObject({ audience: "creator" });
    expect(device.requests[2]!.body.scopes.every((s: string) => s.endsWith(":read"))).toBe(true);

    const list = await ca("profiles");
    expect(list.json().data.map((p: any) => [p.name, p.current])).toEqual([
      ["acme", false],
      ["other", true],
    ]);
    expect(list.out).not.toContain("ca_org_secret");
    expect((await ca("profiles", "use", "acme")).code).toBe(0);
    expect((await ca("campaigns", "list", "--profile", "nope")).code).toBe(EXIT.usage);

    expect((await ca("logout", "--profile", "acme")).json()).toEqual({ removed: "acme", tokenId: "tok-1" });
    await ca("me", "get");
    expect(mock.last().headers.get("authorization")).toBe("Bearer ca_org_secret"); // falls back to the profile that is left
    await ca("logout");
    expect((await ca("me", "get")).code).toBe(EXIT.unauthorized);
  });

  it("ends when the person denies or the code expires", async () => {
    expect((await cli({ device: fakeDevice(["authorization_pending", "access_denied"]), env: signedOut }).ca("login")).code).toBe(
      EXIT.forbidden,
    );
    const expired = await cli({ device: fakeDevice(["expired_token"]), env: signedOut }).ca("login");
    expect(expired.code).toBe(EXIT.unauthorized);
    expect(expired.error().message).toBe("it is expired_token"); // the error is the last line of stderr, after the progress notes
    expect((await cli({ env: signedOut }).ca("login", "--audience", "admin")).code).toBe(EXIT.usage);
    expect((await cli({ env: signedOut }).ca("login", "--spend-cap", "50.00")).code).toBe(EXIT.usage);
  });

  it("--spend-cap refuses to keep a money-moving token approved without that cap", async () => {
    const money = (cap: number | null) => {
      const device = fakeDevice([{ cap }]);
      const fetch = (async (...args: Parameters<typeof globalThis.fetch>) => {
        const res = await device.fetch(...args);
        const body = await res.json();
        return Response.json(body.access_token ? { ...body, scope: "campaigns:write money:write" } : body, { status: res.status });
      }) as typeof globalThis.fetch;
      return cli({ device: { ...device, fetch }, env: signedOut });
    };
    const uncapped = money(null);
    const refused = await uncapped.ca("login", "--scopes", "campaigns:write,money:write", "--spend-cap", "5000");
    expect(refused.code).toBe(EXIT.forbidden);
    expect(refused.error().message).toContain("without a daily spending cap");
    expect((await uncapped.ca("profiles")).json().data).toEqual([]);
    expect((await money(9000).ca("login", "--spend-cap", "5000")).code).toBe(EXIT.forbidden);
    expect((await money(5000).ca("login", "--spend-cap", "5000")).json()).toMatchObject({ dailySpendCapCents: 5000 });
  });
});

describe("config as code", () => {
  const current = {
    id: "c-1",
    name: "Summer clips",
    type: "clipping",
    status: "active",
    budgetCents: 100000,
    platforms: ["tiktok"],
    startsAt: "2027-01-01T00:00:00.000Z",
    config: { cpmCents: 300, holdDays: 7 },
    description: null,
  };
  const bodies = {
    "campaigns.list": {
      data: [
        { id: "c-1", name: "Summer clips", status: "active" },
        { id: "c-old", name: "Winter", status: "archived" },
      ],
      pagination: { limit: 100, offset: 0, total: 2 },
    },
    "campaigns.get": { data: { campaign: current } },
    "campaigns.create": { data: { id: "c-new" } },
    "campaigns.update": { data: { id: "c-1" } },
  };
  const yaml = `campaigns:
  - name: Summer clips
    budgetCents: 250000
    platforms: [tiktok]
    startsAt: 2027-01-01
    config: { holdDays: 7, cpmCents: 300 }
  - name: Winter
    type: ambassador
    accessMode: invite_only
`;
  const file = (dir: string, text = yaml) => (writeFileSync(join(dir, "campaigns.yaml"), text), join(dir, "campaigns.yaml"));
  const writes = (mock: ReturnType<typeof mockApi>) => mock.calls.filter((c) => c.method !== "GET");

  it("plan shows the difference and changes nothing", async () => {
    const { ca, mock, dir } = cli({ bodies, terminal: true });
    const result = await ca("plan", "-f", file(dir));
    expect(result.code).toBe(0);
    expect(result.out).toBe(
      [
        "~ Summer clips (c-1): update",
        "    budgetCents: 100000 -> 250000",
        "+ Winter: create",
        '    name: "Winter"',
        '    accessMode: "invite_only"',
        '    type: "ambassador"',
        "",
        "Plan: 1 to create, 1 to update, 0 unchanged.",
      ].join("\n"),
    );
    expect(writes(mock)).toHaveLength(0);
    expect((await cli({ bodies }).ca("plan", "-f", file(dir))).json()).toMatchObject({
      applied: false,
      changes: [
        { action: "update", id: "c-1", diff: { budgetCents: { from: 100000, to: 250000 } } },
        { action: "create", name: "Winter" },
      ],
    });
  });

  it("apply makes the changes with repeatable idempotency keys; an agent must say --yes", async () => {
    const { ca, mock, dir } = cli({ bodies });
    expect((await ca("apply", "-f", file(dir))).code).toBe(EXIT.confirmation);
    expect((await ca("apply", "-f", file(dir), "--dry-run")).json().applied).toBe(false);
    expect(writes(mock)).toHaveLength(0);

    const applied = await ca("apply", "-f", file(dir), "--yes");
    expect(applied.json().results).toEqual([
      { action: "update", name: "Summer clips", id: "c-1" },
      { action: "create", name: "Winter", id: "c-new" },
    ]);
    const [update, create] = writes(mock);
    expect([update!.method, update!.url.pathname, update!.body]).toEqual(["PATCH", "/api/v1/campaigns/c-1", { budgetCents: 250000 }]);
    expect([create!.method, create!.url.pathname, create!.body]).toEqual([
      "POST",
      "/api/v1/campaigns",
      { name: "Winter", accessMode: "invite_only", type: "ambassador" },
    ]);

    await ca("apply", "-f", file(dir), "--yes");
    const keys = writes(mock).map((c) => c.headers.get("idempotency-key"));
    expect(keys[0]).toMatch(/^ca-apply-[0-9a-f]{40}$/);
    expect(keys.slice(2)).toEqual(keys.slice(0, 2)); // the same apply again repeats nothing
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("does nothing when the file matches, and refuses what it cannot do", async () => {
    const { ca, mock, dir } = cli({ bodies, terminal: true });
    const same = await ca("apply", "-f", file(dir, "name: Summer clips\nbudgetCents: 100000\n"));
    expect(same.out).toContain("= Summer clips (c-1): up to date");
    expect(writes(mock)).toHaveLength(0);
    expect((await ca("plan", "-f", file(dir, "name: Summer clips\ntype: ambassador\n"))).code).toBe(EXIT.usage);
    expect((await ca("plan", "-f", file(dir, "name: New one\n"))).err).toContain("needs a type");
    expect((await ca("plan", "-f", file(dir, "name: X\nbudget: 5\n"))).err).toContain("does not take: budget");
    expect((await ca("plan", "-f", join(dir, "missing.yaml"))).code).toBe(EXIT.usage);
    expect((await ca("plan")).code).toBe(EXIT.usage);
  });
});

describe("ops, doctor, completion, mcp", () => {
  it("lists and searches operations with audience, scope and flags", async () => {
    const { ca } = cli();
    const money = (await ca("ops", "--money", "--audience", "creator")).json().data;
    expect(money.map((o: any) => o.id)).toContain("creator.payouts.request");
    expect(money.find((o: any) => o.id === "creator.payouts.request")).toMatchObject({
      audience: "creator",
      scopes: ["payouts:write", "money:write"],
      flags: expect.arrayContaining(["mutates", "money", "dry-run"]),
    });
    expect((await ca("ops", "fund")).json().data.map((o: any) => o.id)).toContain("campaigns.fund");
    expect((await ca("ops", "--read-only", "--scope", "campaigns:read")).json().data.every((o: any) => !o.flags.includes("mutates"))).toBe(
      true,
    );
    expect((await cli({ terminal: true }).ca("ops", "--destructive")).out).toContain("brands.delete");
  });

  it("doctor passes with a working token and fails without one or without the API", async () => {
    const healthy = await cli({
      bodies: {
        "me.get": {
          data: {
            audience: "business",
            user: { email: "a@b.co" },
            organization: { name: "Acme", role: "owner" },
            creator: null,
            scopes: ["campaigns:write", "money:write"],
            limits: { requestsPerMinute: 600, dailySpendCapCents: null, spentTodayCents: 0 },
          },
        },
      },
    }).ca("doctor");
    expect(healthy.code).toBe(0);
    const checks = Object.fromEntries(healthy.json().checks.map((c: any) => [c.check, c]));
    expect(checks.reachability.status).toBe("ok");
    expect(checks.token.detail).toContain("Acme as a@b.co (owner)");
    expect(checks.money).toMatchObject({ status: "warn", detail: "can move money with no daily cap" });
    expect(checks["rate limit"].detail).toBe("599 of 600 requests left this minute, resets in 42 s");

    const signedOut = await cli({ env: { CLICKAMBASSADOR_API_KEY: "" } }).ca("doctor");
    expect(signedOut.code).toBe(1);
    expect(signedOut.json().checks.find((c: any) => c.check === "token").status).toBe("fail");
    const down = await cli({ respond: () => Promise.reject(new TypeError("fetch failed")) }).ca("doctor");
    expect(down.json().checks.find((c: any) => c.check === "reachability").status).toBe("fail");
  });

  it("completes commands, resources and flags", async () => {
    const { ca } = cli();
    for (const shell of ["bash", "zsh", "fish"]) expect((await ca("completion", shell)).out).toContain("clickambassador __complete");
    expect((await ca("completion", "powershell")).code).toBe(EXIT.usage);
    const words = async (...argv: string[]) => (await ca("__complete", ...argv)).out.split("\n");
    expect(await words("")).toEqual(expect.arrayContaining(["login", "campaigns", "creator", "creator-lists"]));
    expect(await words("campaigns", "")).toEqual(expect.arrayContaining(["list", "create", "program"]));
    expect(await words("campaigns", "list", "--")).toEqual(expect.arrayContaining(["--status", "--limit", "--json"]));
  });

  it("starts the MCP server with its options", async () => {
    const { ca, mcp } = cli();
    expect((await ca("mcp", "--audience", "creator", "--read-only", "--no-money", "--profile", "work")).code).toBe(0);
    expect(mcp).toEqual([{ audience: "creator", readOnly: true, noMoney: true, profile: "work" }]);
    expect((await ca("mcp", "--nope")).code).toBe(1);
  });
});
