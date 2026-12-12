import { OPERATION_SPECS } from "@clickambassador/sdk/spec";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { mockApi } from "../../sdk/test/mock.js";
import { createServer, type McpOptions, parseArgs, toolOf } from "../src/index.js";

async function connect(options: McpOptions, mock = mockApi()) {
  const server = createServer({ apiKey: "ca_org_test", baseUrl: "https://api.test", fetch: mock.fetch, ...options });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const names = async () => (await client.listTools()).tools.map((t) => t.name);
  return { client, mock, names };
}
const spec = (id: string) => OPERATION_SPECS.find((o) => o.id === id)!;
const everyScope = { "me.get": { data: { scopes: ["*"] } } };

describe("tool list", () => {
  it("offers the token's side only, one tool per operation, named as on the hosted server", async () => {
    const business = await (await connect({ live: false })).names();
    expect(business).toHaveLength(OPERATION_SPECS.filter((o) => o.audience !== "creator").length);
    expect(business).toContain("campaigns_create");
    expect(business).toContain("public_campaigns_list");
    expect(business).not.toContain("creator_publications_submit");

    const creator = await (await connect({ live: false, apiKey: "ca_cre_test" })).names();
    expect(creator).toContain("creator_publications_submit");
    expect(creator).not.toContain("campaigns_create");
    expect(await (await connect({ live: false, apiKey: "ca_cre_test", audience: "business" })).names()).toContain("campaigns_create");
  });

  it("hides mutating tools with --read-only and money-moving tools with --no-money", async () => {
    const readOnly = await (await connect({ live: false, readOnly: true })).names();
    expect(readOnly).toEqual(OPERATION_SPECS.filter((o) => o.audience !== "creator" && !o.mutates).map((o) => o.id.replaceAll(".", "_")));
    expect(readOnly).not.toContain("campaigns_create");

    const noMoney = await (await connect({ live: false, noMoney: true })).names();
    expect(noMoney).toContain("campaigns_create");
    for (const op of OPERATION_SPECS.filter((o) => o.moneyMovement)) expect(noMoney).not.toContain(op.id.replaceAll(".", "_"));
    expect(OPERATION_SPECS.some((o) => o.moneyMovement && o.audience !== "creator")).toBe(true);
  });

  it("offers only what the token's scopes allow, and operations newer than the package", async () => {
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
    const mock = mockApi({
      bodies: { "me.get": { data: { scopes: ["campaigns:write"] } }, "operations.list": { data: [fresh] } },
      respond: (call) => (call.url.pathname.endsWith("/duplicate") ? Response.json({ data: { id: "copy" } }, { status: 201 }) : undefined),
    });
    const { client, names } = await connect({}, mock);
    const tools = await names();
    expect(tools).toContain("campaigns_list"); // write includes read
    expect(tools).toContain("campaigns_publish");
    expect(tools).not.toContain("campaigns_fund"); // needs money:write
    expect(tools).not.toContain("members_list");
    expect(tools).toContain("public_categories_list");
    expect(tools).toContain("campaigns_duplicate");

    const result = await client.callTool({ name: "campaigns_duplicate", arguments: { id: "c1", name: "Copy" } });
    expect(result.structuredContent).toEqual({ data: { id: "copy" } });
    expect(mock.last().url.pathname).toBe("/api/v1/campaigns/c1/duplicate");
    expect(mock.last().body).toEqual({ name: "Copy" });
  });

  it("describes inputs flat, with dry_run and idempotency_key where they apply", () => {
    const publish = toolOf(spec("campaigns.publish"));
    expect(publish.inputSchema).toMatchObject({ type: "object", required: ["id"], additionalProperties: false });
    expect(Object.keys(publish.inputSchema.properties!)).toEqual(["id", "dry_run", "idempotency_key"]);
    expect(publish.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    const list = toolOf(spec("campaigns.list"));
    expect(Object.keys(list.inputSchema.properties!)).toEqual(["limit", "offset", "status"]);
    expect(list.annotations?.readOnlyHint).toBe(true);
    // A union body is one `body` argument, as on the hosted server.
    expect(toolOf(spec("campaigns.program.connect")).inputSchema).toMatchObject({
      required: ["id", "body"],
      properties: { body: { oneOf: expect.any(Array) } },
    });
  });
});

describe("tool call", () => {
  it("makes the REST call and returns the answer", async () => {
    const { client, mock } = await connect({}, mockApi({ bodies: everyScope }));
    const result = await client.callTool({ name: "campaigns_update", arguments: { id: "c1", name: "New name", idempotency_key: "key-1" } });
    expect(result.isError).toBe(false);
    expect((result.structuredContent as any).data.id).toBeTypeOf("string");
    expect(JSON.parse((result.content as any)[0].text)).toEqual(result.structuredContent);
    const call = mock.last();
    expect([call.method, call.url.pathname, call.body]).toEqual(["PATCH", "/api/v1/campaigns/c1", { name: "New name" }]);
    expect(call.headers.get("idempotency-key")).toBe("key-1");
    expect(call.headers.get("authorization")).toBe("Bearer ca_org_test");
    expect(call.headers.get("user-agent")).toMatch(/^clickambassador-js\/\S+ clickambassador-mcp\/\S+$/);
  });

  it("passes a dry run through and marks the result", async () => {
    const { client, mock } = await connect({ live: false });
    const result = await client.callTool({ name: "campaigns_publish", arguments: { id: "c1", dry_run: true } });
    expect(mock.last().url.search).toBe("?dry_run=true");
    expect(result._meta).toEqual({ "com.clickambassador/dryRun": true });
  });

  it("unwraps a union body", async () => {
    const { client, mock } = await connect({ live: false });
    await client.callTool({ name: "campaigns_program_connect", arguments: { id: "c1", body: { source: "managed" } } });
    expect(mock.last().body).toEqual({ source: "managed" });
  });

  it("returns API failures as tool errors in the API's envelope, and refuses a hidden tool", async () => {
    const { client, mock } = await connect({ live: false, readOnly: true });
    const invalid = await client.callTool({ name: "campaigns_list", arguments: { status: "active" } });
    expect(invalid.isError).toBe(false);
    const hidden = await client.callTool({ name: "campaigns_create", arguments: { name: "x", type: "clipping" } });
    expect(hidden.isError).toBe(true);
    expect(JSON.parse((hidden.content as any)[0].text).error.code).toBe("not_found");
    expect(mock.calls.filter((c) => c.operationId === "campaigns.create")).toHaveLength(0);

    const writer = await connect({ live: false });
    const failed = await writer.client.callTool({ name: "campaigns_create", arguments: { name: "x" } });
    expect(failed.isError).toBe(true);
    expect(JSON.parse((failed.content as any)[0].text)).toEqual({
      error: { code: "invalid", message: "The input is not valid", details: [{ path: "type", message: "Required" }] },
    });
  });
});

describe("command line", () => {
  it("parses its options and refuses unknown ones", () => {
    expect(parseArgs(["--audience", "creator", "--read-only", "--no-money", "--profile=work"])).toEqual({
      audience: "creator",
      readOnly: true,
      noMoney: true,
      profile: "work",
    });
    expect(() => parseArgs(["--audience", "admin"])).toThrow("business or creator");
    expect(() => parseArgs(["--nope"])).toThrow("Unknown option");
  });
});
