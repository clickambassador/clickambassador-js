import { ClickAmbassador, ClickAmbassadorError } from "@clickambassador/sdk";
import { getProfile } from "@clickambassador/sdk/profiles";
import { type IndexEntry, type OperationSpec, scopesAllow, withLiveOperations } from "@clickambassador/sdk/spec";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { version } from "../package.json";

export const MCP_VERSION: string = version;

export interface McpOptions {
  /** Default: `CLICKAMBASSADOR_API_KEY`, then the CLI's stored profile. */
  apiKey?: string;
  /** Default: `CLICKAMBASSADOR_BASE_URL`, then the profile's, then https://clickambassador.com. */
  baseUrl?: string;
  /** The CLI profile to take the token from when no key is given. */
  profile?: string;
  /** Offer only this side's tools. Default: the side of the token (`ca_org_` business, `ca_cre_` creator). */
  audience?: "business" | "creator";
  /** Hide every tool that changes something. */
  readOnly?: boolean;
  /** Hide every tool that moves money. */
  noMoney?: boolean;
  fetch?: typeof fetch;
  /** Ask the API for operations newer than this package and for the token's scopes. Default true. */
  live?: boolean;
}

type Json = Record<string, unknown>;

/** `campaigns.create` is the tool `campaigns_create`, as on the hosted server. */
export const toolName = (id: string) => id.replaceAll(".", "_");

/** The tool of an operation: its path, query and body fields as one flat object, as on the hosted server. */
export function toolOf(op: OperationSpec): Tool {
  const properties: Record<string, Json> = {};
  const required: string[] = [];
  for (const [name, field] of Object.entries(op.fields)) {
    if (op.bodySchema && field.in === "body") continue; // a union body travels whole, as `body`
    properties[name] = field.schema;
    if (field.required) required.push(name);
  }
  if (op.bodySchema) {
    properties.body = op.bodySchema;
    required.push("body");
  }
  if (op.dryRun)
    properties.dry_run = { type: "boolean", default: false, description: "Validate and answer as the real call would, changing nothing" };
  if (op.mutates)
    properties.idempotency_key = {
      type: "string",
      maxLength: 255,
      description:
        "Any unique string. Repeating the call with the same key and arguments within 24 hours returns the first result instead of acting again",
    };
  const known = Object.values(op.fields).some((f) => f.in !== "path") || !op.description.includes("Newer than this package");
  return {
    name: toolName(op.id),
    title: op.summary,
    description: op.description + (op.scopes.length ? ` Needs the scope ${op.scopes.join(" and ")}.` : ""),
    inputSchema: { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: !known },
    annotations: { title: op.summary, readOnlyHint: !op.mutates, destructiveHint: op.destructive, idempotentHint: op.idempotent },
    _meta: {
      "com.clickambassador/operationId": op.id,
      "com.clickambassador/audience": op.audience,
      "com.clickambassador/moneyMovement": op.moneyMovement,
    },
  };
}

/** The operations a server with these options offers, before the token's scopes are known. */
export function offered(ops: readonly OperationSpec[], options: Pick<McpOptions, "audience" | "readOnly" | "noMoney">): OperationSpec[] {
  return ops.filter(
    (op) =>
      (!options.audience || op.audience === "any" || op.audience === options.audience) &&
      !(options.readOnly && op.mutates) &&
      !(options.noMoney && op.moneyMovement),
  );
}

/** The MCP server: one tool per operation, each call sent to the REST API with the token. Connect it to a transport. */
export function createServer(options: McpOptions = {}): Server {
  const profile = options.apiKey ? undefined : getProfile(options.profile).profile;
  const apiKey = options.apiKey ?? (process.env.CLICKAMBASSADOR_API_KEY || profile?.apiKey);
  const ca = new ClickAmbassador({
    apiKey: apiKey ?? "",
    baseUrl: options.baseUrl ?? (process.env.CLICKAMBASSADOR_BASE_URL || profile?.baseUrl),
    fetch: options.fetch,
    userAgent: `clickambassador-mcp/${MCP_VERSION}`,
  });
  const audience =
    options.audience ?? (apiKey?.startsWith("ca_org_") ? "business" : apiKey?.startsWith("ca_cre_") ? "creator" : profile?.audience);

  // Asked once, on first use; when the API cannot be reached the tools of this package's own document still work.
  let loaded: Promise<Map<string, OperationSpec>> | undefined;
  const operations = () =>
    (loaded ??= (async () => {
      const live = options.live !== false;
      const index = live
        ? await ca.operations.list().then(
            (r) => r.data as IndexEntry[],
            () => [],
          )
        : [];
      const scopes =
        live && apiKey
          ? await ca.me.get().then(
              (r) => r.data.scopes,
              () => undefined,
            )
          : undefined;
      const ops = offered(withLiveOperations(index), { ...options, audience }).filter(
        (op) => !scopes || op.public || scopesAllow(scopes, op),
      );
      return new Map(ops.map((op) => [toolName(op.id), op]));
    })());

  const server = new Server(
    { name: "clickambassador", title: "Click Ambassador", version: MCP_VERSION },
    {
      capabilities: { tools: {} },
      instructions:
        "Click Ambassador: businesses run clipping and ambassador campaigns, creators join, publish and get paid. Call me_get first: it says whom the token acts as, its scopes and its daily spending cap. Money is integer cents. Tools marked destructive or moving money deserve a confirmation; use dry_run where a tool has it.",
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [...(await operations()).values()].map(toolOf) }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const op = (await operations()).get(request.params.name);
    if (!op)
      return failure(
        "not_found",
        `Unknown tool: ${request.params.name}${options.readOnly || options.noMoney ? " (this server hides some tools: --read-only / --no-money)" : ""}`,
      );
    const { dry_run: dryRun, idempotency_key: idempotencyKey, ...args } = (request.params.arguments ?? {}) as Json;
    const { body, ...withoutBody } = args;
    const params = op.bodySchema ? { ...withoutBody, ...(body as Json | undefined) } : args;
    try {
      const { body: answer, response } = await ca.requestWithResponse(op, params, {
        dryRun: dryRun === true,
        idempotencyKey: typeof idempotencyKey === "string" ? idempotencyKey : undefined,
      });
      const meta = {
        ...(response.idempotencyReplayed ? { "com.clickambassador/idempotencyReplayed": true } : {}),
        ...(response.dryRun ? { "com.clickambassador/dryRun": true } : {}),
      };
      const structured = typeof answer === "object" && answer !== null && !Array.isArray(answer);
      return {
        content: [{ type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer ?? null) }],
        ...(structured ? { structuredContent: answer as Json } : {}),
        isError: false,
        ...(Object.keys(meta).length ? { _meta: meta } : {}),
      };
    } catch (err) {
      if (err instanceof ClickAmbassadorError) {
        const hint = err.code === "unauthorized" && !apiKey ? " Set CLICKAMBASSADOR_API_KEY or run `ca login`." : "";
        return failure(err.code, err.message + hint, err.details);
      }
      return failure("invalid", err instanceof Error ? err.message : String(err)); // a missing path argument, for one
    }
  });
  return server;
}

/** A failure the model can act on is a tool result, as the protocol asks, in the API's error envelope. */
const failure = (code: string, message: string, details?: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify({ error: { code, message, ...(details ? { details } : {}) } }) }],
  isError: true,
});

export const USAGE = `Click Ambassador MCP server (stdio)

Usage: clickambassador-mcp [options]

  --audience business|creator   offer only this side's tools (default: the token's side)
  --read-only                   hide every tool that changes something
  --no-money                    hide every tool that moves money
  --profile <name>              the CLI profile to take the token from
  --base-url <url>              default https://clickambassador.com
  --help, --version

The token comes from CLICKAMBASSADOR_API_KEY, else from the profile stored by \`ca login\`.`;

/** The options named on a command line. Throws on one it does not know. */
export function parseArgs(argv: readonly string[]): McpOptions {
  const options: McpOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i]!.split(/=(.*)/s, 2) as [string, string | undefined];
    const value = () => {
      const v = inline ?? argv[++i];
      if (v === undefined) throw new Error(`${flag} needs a value`);
      return v;
    };
    if (flag === "--read-only") options.readOnly = true;
    else if (flag === "--no-money") options.noMoney = true;
    else if (flag === "--profile") options.profile = value();
    else if (flag === "--base-url") options.baseUrl = value();
    else if (flag === "--audience") {
      const audience = value();
      if (audience !== "business" && audience !== "creator") throw new Error("--audience is business or creator");
      options.audience = audience;
    } else throw new Error(`Unknown option: ${flag}`);
  }
  return options;
}

/** Serves over stdin/stdout until the client disconnects. Nothing but protocol messages may go to stdout. */
export async function runStdio(options: McpOptions = {}): Promise<void> {
  await createServer(options).connect(new StdioServerTransport());
}
