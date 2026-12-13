import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs as parseMcpArgs, runStdio } from "@clickambassador/mcp";
import {
  ClickAmbassador,
  ClickAmbassadorError,
  DeviceLoginError,
  pollDeviceLogin,
  SDK_VERSION,
  startDeviceLogin,
} from "@clickambassador/sdk";
import { configDir, configFile, getProfile, loadConfig, saveConfig } from "@clickambassador/sdk/profiles";
import {
  API_VERSION,
  type FieldSpec,
  type IndexEntry,
  OPERATION_SPECS,
  type OperationSpec,
  SCOPES,
  withLiveOperations,
} from "@clickambassador/sdk/spec";
import { version } from "../package.json";
import { camel, GLOBAL_FLAGS, kebab, on, type Parsed, parse, UsageError, value } from "./args.js";
import { completionScript } from "./completion.js";
import { human, pick, select, table } from "./output.js";
import { apply, plan, readCampaigns, render } from "./plan.js";

export const CLI_VERSION: string = version;

/** Everything the CLI touches outside itself, so tests can stand in for it. */
export interface Io {
  stdout(line: string): void;
  stderr(line: string): void;
  env: Record<string, string | undefined>;
  /** A person is at the terminal: stdin and stdout are TTYs and CI is not set. Never prompt otherwise. */
  interactive: boolean;
  /** stdout is a terminal: tables by default; JSON otherwise. */
  stdoutIsTTY: boolean;
  fetch?: typeof fetch;
  prompt(question: string): Promise<string>;
  readStdin(): Promise<string>;
  openBrowser(url: string): void;
  /** For tests: how the device login waits between polls. */
  sleep?: (ms: number) => Promise<void>;
  /** For tests: stands in for the stdio MCP server. */
  runMcp?: typeof runStdio;
}

/** Exit codes: one per class of failure, so a script can branch without parsing text. */
export const EXIT: Record<string, number> = {
  ok: 0,
  internal: 1,
  usage: 2,
  unauthorized: 3,
  forbidden: 4,
  not_found: 5,
  invalid: 6,
  conflict: 7,
  rate_limited: 8,
  unsupported: 9,
  connection: 10,
  timeout: 10,
  confirmation: 11,
};

class CliError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const COMMANDS: Record<string, string> = {
  login: "Sign in: approve this device in the browser, store the token",
  logout: "Forget a stored token",
  whoami: "Who the token acts as, its scopes and limits",
  profiles: "List stored profiles; `profiles use <name>` switches",
  ops: "List or search the API's operations",
  call: "Call an operation by id: ca call campaigns.create --data @file.json",
  plan: "Show what `apply` would change: ca plan -f campaigns.yaml",
  apply: "Create or update campaigns to match a file",
  doctor: "Check the token, scopes, reachability, clock and rate limit",
  mcp: "Start the MCP server on stdio",
  completion: "Print a completion script: ca completion bash|zsh|fish",
  help: "Show help",
};

const HELP = `Click Ambassador CLI ${CLI_VERSION} (API ${API_VERSION})

Usage: ca <command> [options]        (also installed as clickambassador)

Commands:
${Object.entries(COMMANDS)
  .map(([name, text]) => `  ${name.padEnd(12)}${text}`)
  .join("\n")}

Every API operation is a command: the operation id with spaces for dots.
  ca campaigns list --status active
  ca campaigns get <id>
  ca creator publications submit --campaign <id> --social-account <id> --url <link>
  ca ops                         lists them all; ca <resource> --help lists a resource's

Options for every command:
  --profile <name>         use this stored profile (default: the current one)
  --json | --table         output format (default: a table in a terminal, JSON otherwise)
  --jq <path>              print only this path of the answer: .data[].id
  --fields <a,b>           only these fields of each item
  --all                    follow pagination and return every item
  --dry-run                validate and answer as the real call would, changing nothing
  --idempotency-key <key>  make a retry of this call safe (generated when omitted)
  --data <json|@file|->    the input as JSON; flags override its fields
  --yes, -y                do not ask before a destructive or money-moving call
  --csv                    ask for CSV where the operation offers it
  --org <id>               with an account token (ca_acc_...): the organization to act in
  --base-url <url>         default https://clickambassador.com
  --quiet, -q              no notes on stderr

Environment: CLICKAMBASSADOR_API_KEY, CLICKAMBASSADOR_ORGANIZATION_ID, CLICKAMBASSADOR_BASE_URL, CLICKAMBASSADOR_PROFILE,
             CLICKAMBASSADOR_CONFIG_DIR.
Exit codes: 0 ok, 1 internal, 2 usage, 3 unauthorized, 4 forbidden, 5 not found, 6 invalid, 7 conflict,
            8 rate limited, 9 unsupported, 10 network, 11 confirmation needed.
Docs: https://clickambassador.com/developers`;

interface Context {
  io: Io;
  globals: Parsed;
  json: boolean;
  quiet: boolean;
}

const SHORT_GLOBALS: Record<string, string> = { "-y": "yes", "-h": "help", "-q": "quiet", "-d": "data", "-p": "profile" };

/** Takes the options every command has out of the command line, wherever they stand. */
function splitGlobals(argv: readonly string[]): { globals: Parsed; rest: string[] } {
  const taken: string[] = [];
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]!;
    if (word === "--") {
      rest.push(...argv.slice(i));
      break;
    }
    const name = word.startsWith("--") ? word.slice(2).split("=")[0]! : SHORT_GLOBALS[word];
    if (name === undefined || !(name in GLOBAL_FLAGS)) rest.push(word);
    else {
      taken.push(word.startsWith("--") ? word : `--${name}`);
      if (!GLOBAL_FLAGS[name] && !word.includes("=") && i + 1 < argv.length) taken.push(argv[++i]!);
    }
  }
  return { globals: parse(taken, (name) => GLOBAL_FLAGS[name] === true), rest };
}

/** Runs one command line and returns the exit code. Never throws and never exits the process. */
export async function run(argv: readonly string[], io: Io): Promise<number> {
  let ctx: Context = { io, globals: { positionals: [], flags: new Map() }, json: !io.stdoutIsTTY, quiet: false };
  try {
    const { globals, rest } = splitGlobals(argv);
    ctx = { io, globals, json: on(globals, "json") || (!io.stdoutIsTTY && !on(globals, "table")), quiet: on(globals, "quiet") };
    const lead = rest.findIndex((word) => word.startsWith("-"));
    const words = lead < 0 ? rest : rest.slice(0, lead);
    const tail = rest.slice(words.length);
    const [command, ...more] = words;

    if (on(globals, "version")) io.stdout(CLI_VERSION);
    else if (!command || command === "help" || (on(globals, "help") && command in COMMANDS && command !== "login")) io.stdout(HELP);
    else if (command === "login" && on(globals, "help")) io.stdout(LOGIN_HELP);
    else if (command === "login") await login(ctx, tail);
    else if (command === "logout") logout(ctx);
    else if (command === "whoami") emit(ctx, await client(ctx).ca.me.get());
    else if (command === "profiles") profiles(ctx, more);
    else if (command === "ops") await ops(ctx, more, tail);
    else if (command === "doctor") return await doctor(ctx);
    else if (command === "completion") io.stdout(completionScript(more[0]));
    else if (command === "__complete") io.stdout((await complete(ctx, [...more, ...tail])).join("\n"));
    else if (command === "plan" || command === "apply") await planOrApply(ctx, command, tail);
    else if (command === "mcp")
      await (io.runMcp ?? runStdio)({
        ...parseMcpArgs(tail),
        profile: value(globals, "profile"),
        ...(value(globals, "base-url") ? { baseUrl: value(globals, "base-url") } : {}),
      });
    else if (command === "call") {
      if (!more[0]) throw new UsageError("Usage: ca call <operationId> [--data <json|@file|->] [--field value ...]");
      await callOperation(ctx, await find(ctx, more[0]), more.slice(1), tail);
    } else await operationCommand(ctx, words, tail);
    return EXIT.ok!;
  } catch (err) {
    return report(ctx, err);
  }
}

/** Prints a failure (as JSON when the output is JSON) and returns its exit code. */
function report(ctx: Context, err: unknown): number {
  const code =
    err instanceof UsageError
      ? "usage"
      : err instanceof CliError || err instanceof ClickAmbassadorError
        ? err.code
        : err instanceof DeviceLoginError
          ? err.code === "access_denied"
            ? "forbidden"
            : "unauthorized"
          : "internal";
  const message = err instanceof Error ? err.message : String(err);
  const api = err instanceof ClickAmbassadorError ? err : undefined;
  if (ctx.json) {
    ctx.io.stderr(
      JSON.stringify({
        error: {
          code,
          message,
          ...(api?.details ? { details: api.details } : {}),
          ...(api?.status ? { status: api.status } : {}),
          ...(api?.requestId ? { requestId: api.requestId } : {}),
        },
      }),
    );
  } else {
    ctx.io.stderr(`Error (${code}): ${message}`);
    for (const detail of api?.details ?? []) ctx.io.stderr(`  ${detail.path}: ${detail.message}`);
    if (code === "unauthorized" && !(err instanceof DeviceLoginError))
      ctx.io.stderr("Sign in with `ca login`, or set CLICKAMBASSADOR_API_KEY.");
    if (api?.requestId) ctx.io.stderr(`Request id: ${api.requestId}`);
  }
  return EXIT[code] ?? EXIT.internal!;
}

const note = (ctx: Context, line: string) => {
  if (!ctx.quiet) ctx.io.stderr(line);
};

function emit(ctx: Context, body: unknown): void {
  const jq = value(ctx.globals, "jq");
  const fields = value(ctx.globals, "fields")
    ?.split(",")
    .map((f) => f.trim());
  if (jq) {
    for (const found of select(body, jq)) ctx.io.stdout(typeof found === "string" ? found : JSON.stringify(found));
    return;
  }
  const shown = fields ? pick(body, fields) : body;
  ctx.io.stdout(typeof shown === "string" ? shown.trimEnd() : ctx.json ? JSON.stringify(shown ?? null, null, 2) : human(shown, fields));
}

/** The client for this command: `--profile` first, then CLICKAMBASSADOR_API_KEY, then the current profile. */
function client(ctx: Context) {
  const { io, globals } = ctx;
  const named = value(globals, "profile");
  const { name, profile } = getProfile(named, io.env);
  if (named && !profile)
    throw new UsageError(`No profile named ${named}. \`ca profiles\` lists them; \`ca login --profile ${named}\` creates it.`);
  const fromEnv = named ? undefined : io.env.CLICKAMBASSADOR_API_KEY || undefined;
  const apiKey = fromEnv ?? profile?.apiKey;
  const ca = new ClickAmbassador({
    apiKey: apiKey ?? "",
    organizationId: value(globals, "org") ?? (io.env.CLICKAMBASSADOR_ORGANIZATION_ID || undefined),
    baseUrl: value(globals, "base-url") ?? (io.env.CLICKAMBASSADOR_BASE_URL || profile?.baseUrl || "https://clickambassador.com"),
    fetch: io.fetch,
    userAgent: `clickambassador-cli/${CLI_VERSION}`,
  });
  return { ca, apiKey, source: fromEnv ? "CLICKAMBASSADOR_API_KEY" : apiKey ? `profile ${name}` : undefined };
}

async function confirm(ctx: Context, what: string): Promise<void> {
  if (on(ctx.globals, "yes")) return;
  // An agent or a script is never asked: it must say --yes.
  if (!ctx.io.interactive) throw new CliError("confirmation", `${what}. Pass --yes to proceed.`);
  if (!/^y(es)?$/i.test((await ctx.io.prompt(`${what}. Proceed? [y/N] `)).trim())) throw new CliError("confirmation", "Cancelled");
}

// ── Operations ───────────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;

/**
 * The operations this CLI was built with plus the ones the live index has gained since, so a new operation works
 * without a new release. The index is kept in the config directory: `fresh` reads it as it is, `daily` refreshes it
 * when it is a day old, `now` always.
 */
async function operations(ctx: Context, refresh: "fresh" | "daily" | "now"): Promise<OperationSpec[]> {
  const { ca } = client(ctx);
  const file = join(configDir(ctx.io.env), "operations.json");
  let cache: { fetchedAt: number; baseUrl: string; data: IndexEntry[] } | undefined;
  try {
    cache = JSON.parse(readFileSync(file, "utf8"));
    if (cache?.baseUrl !== ca.baseUrl) cache = undefined;
  } catch {
    // no cache yet
  }
  if (refresh === "now" || (refresh === "daily" && (!cache || Date.now() - cache.fetchedAt > DAY))) {
    try {
      cache = {
        fetchedAt: Date.now(),
        baseUrl: ca.baseUrl,
        data: (await ca.operations.list({}, { maxRetries: 0, timeoutMs: 10_000 })).data as IndexEntry[],
      };
      mkdirSync(configDir(ctx.io.env), { recursive: true, mode: 0o700 });
      writeFileSync(file, JSON.stringify(cache));
    } catch {
      // offline, or the directory is read-only: the built-in operations still work
    }
  }
  return withLiveOperations(cache?.data ?? []);
}

/** The operation with this id; asks the live index once when the built-in list does not have it. */
async function find(ctx: Context, id: string): Promise<OperationSpec> {
  const wanted = id.replaceAll("-", "_");
  const op = (await operations(ctx, "fresh")).find((o) => o.id === wanted) ?? (await operations(ctx, "now")).find((o) => o.id === wanted);
  if (!op) throw new UsageError(`Unknown operation: ${id}. \`ca ops\` lists them.`);
  return op;
}

const builtIn = new Set(OPERATION_SPECS.map((o) => o.id));
const segments = (words: readonly string[]) => words.map((w) => w.replaceAll("-", "_"));

/** `ca campaigns list --status active`: the leading words name the operation; what follows them fills path parameters. */
async function operationCommand(ctx: Context, words: string[], tail: string[]): Promise<void> {
  const parts = segments(words);
  for (const all of [await operations(ctx, "fresh"), undefined]) {
    const ops = all ?? (await operations(ctx, "now")); // second round: ask the live index
    for (let n = parts.length; n > 0; n--) {
      const op = ops.find((o) => o.id === parts.slice(0, n).join("."));
      if (op) return callOperation(ctx, op, words.slice(n), tail);
    }
    const group = `${parts.join(".")}.`;
    const inGroup = ops.filter((o) => o.id.startsWith(group));
    if (inGroup.length) {
      ctx.io.stdout(
        `Usage: ca ${words.join(" ")} <command> [options]\n\n${table(inGroup.map((o) => ({ command: `ca ${o.id.replaceAll(".", " ")}`, does: o.summary })))}`,
      );
      return;
    }
  }
  throw new UsageError(`Unknown command: ${words.join(" ")}. \`ca --help\` lists commands, \`ca ops\` lists operations.`);
}

const unwrap = (schema: Record<string, any>): { type?: string; schema: Record<string, any>; nullable: boolean } => {
  const variants: Record<string, any>[] | undefined = schema.anyOf ?? schema.oneOf;
  if (variants) return { ...unwrap(variants.find((v) => v.type !== "null") ?? {}), nullable: variants.some((v) => v.type === "null") };
  const types: string[] = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  return {
    type: types.find((t) => t !== "null") ?? (schema.enum || schema.const !== undefined ? "string" : undefined),
    schema,
    nullable: types.includes("null"),
  };
};

/** The field a flag names: `--campaign-id` and `--campaign` are both `campaignId`. */
const fieldOf = (op: OperationSpec, flag: string) => [flag, camel(flag), `${camel(flag)}Id`].find((name) => op.fields[name]);

async function readInput(ctx: Context, raw: string): Promise<string> {
  if (raw === "-" || raw === "@-") return ctx.io.readStdin();
  if (raw.startsWith("@")) {
    try {
      return readFileSync(raw.slice(1), "utf8");
    } catch {
      throw new UsageError(`Cannot read the file ${raw.slice(1)}`);
    }
  }
  return raw;
}

async function json(ctx: Context, raw: string, flag: string): Promise<unknown> {
  try {
    return JSON.parse(await readInput(ctx, raw));
  } catch (err) {
    if (err instanceof UsageError) throw err;
    throw new UsageError(`--${flag} takes JSON (or @file, or - for stdin)`);
  }
}

/** A flag's text as the value its schema asks for. Money is integer cents: a fraction is refused, never rounded. */
async function coerce(ctx: Context, flag: string, raw: string | true, schema: Record<string, any>): Promise<unknown> {
  const { type, schema: inner, nullable } = unwrap(schema);
  if (raw === "null" && nullable) return null;
  if (type === "boolean") {
    if (raw === true || raw === "true") return true;
    if (raw === "false") return false;
    throw new UsageError(`--${flag} is true or false`);
  }
  if (raw === true) throw new UsageError(`--${flag} needs a value`);
  if (type === "integer" || type === "number") {
    const n = Number(raw);
    if (raw.trim() === "" || Number.isNaN(n) || (type === "integer" && !Number.isInteger(n)))
      throw new UsageError(`--${flag} takes a ${type === "integer" ? "whole number" : "number"}, not ${raw}`);
    return n;
  }
  if (type === "object" || type === "array") return json(ctx, raw, flag);
  if (type === "string") {
    if (inner.enum && !inner.enum.includes(raw)) throw new UsageError(`--${flag} is one of: ${inner.enum.join(", ")}`);
    return raw;
  }
  // No type to go by (an operation newer than this CLI): JSON when it reads as JSON, text otherwise.
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** The operation's input from `--data`, the flags and the positionals. */
async function buildParams(ctx: Context, op: OperationSpec, parsed: Parsed, positionals: string[]): Promise<Record<string, unknown>> {
  const known = builtIn.has(op.id);
  const data = value(ctx.globals, "data");
  const base = data === undefined ? {} : await json(ctx, data, "data");
  if (base === null || typeof base !== "object" || Array.isArray(base)) throw new UsageError("--data takes a JSON object");
  const params: Record<string, unknown> = { ...base };

  for (const [flag, values] of parsed.flags) {
    const name = fieldOf(op, flag) ?? (known ? undefined : camel(flag));
    if (!name)
      throw new UsageError(
        `${op.id} has no option --${flag}. Its options: ${
          Object.keys(op.fields)
            .map((f) => `--${kebab(f)}`)
            .join(", ") || "(none)"
        }`,
      );
    const schema = op.fields[name]?.schema ?? {};
    const { type, schema: inner } = unwrap(schema);
    const first = values[0]!;
    // A list: `--platforms tiktok,youtube`, the flag repeated, or JSON.
    if (type === "array" && !(values.length === 1 && typeof first === "string" && /^\s*\[|^@|^-$/.test(first))) {
      params[name] = await Promise.all(
        values.flatMap((v) => (v === true ? [] : v.split(","))).map((v) => coerce(ctx, flag, v.trim(), inner.items ?? {})),
      );
    } else params[name] = await coerce(ctx, flag, values.at(-1)!, schema);
  }

  const open = Object.keys(op.fields).filter((name) => op.fields[name]!.in === "path" && params[name] === undefined);
  if (positionals.length > open.length)
    throw new UsageError(
      `${op.id} takes ${open.length ? `${open.map((n) => `<${n}>`).join(" ")} and options` : "options only"}; unexpected: ${positionals.slice(open.length).join(" ")}`,
    );
  positionals.forEach((word, i) => {
    params[open[i]!] = word;
  });
  const missing = Object.keys(op.fields).filter((name) => op.fields[name]!.in === "path" && params[name] === undefined);
  if (missing.length)
    throw new UsageError(`${op.id} needs ${missing.map((n) => `<${n}>`).join(" ")}. See: ca ${op.id.replaceAll(".", " ")} --help`);
  return params;
}

const describeField = (name: string, field: FieldSpec): Record<string, string> => {
  const { type, schema } = unwrap(field.schema);
  const kind = schema.enum
    ? schema.enum.join("|")
    : type === "array"
      ? `${unwrap(schema.items ?? {}).type ?? "value"},...`
      : type === "object"
        ? "json"
        : (type ?? "value");
  return {
    option: field.in === "path" ? `<${name}>` : `--${kebab(name)}`,
    takes: kind,
    required: field.required ? "yes" : "",
    about: String(field.schema.description ?? schema.description ?? ""),
  };
};

function operationHelp(op: OperationSpec): string {
  const command = `ca ${op.id.replaceAll(".", " ")}`;
  const inPath = Object.keys(op.fields).filter((n) => op.fields[n]!.in === "path");
  const marks = [
    op.mutates ? "changes data" : "reads only",
    op.idempotent && op.mutates ? "idempotent" : "",
    op.destructive ? "DESTRUCTIVE" : "",
    op.moneyMovement ? "MOVES MONEY" : "",
    op.dryRun ? "supports --dry-run" : "",
    op.paginated ? "supports --all" : "",
    op.csv ? "supports --csv" : "",
  ];
  return [
    `${op.summary}`,
    "",
    `Usage: ${command}${inPath.map((n) => ` <${n}>`).join("")} [options]`,
    "",
    op.description,
    "",
    `${op.method} ${op.path}`,
    op.public
      ? "Needs no credentials."
      : `For ${op.audience === "any" ? "business and creator" : op.audience} tokens${op.scopes.length ? ` with the scope ${op.scopes.join(" + ")}` : ""}.`,
    marks.filter(Boolean).join(" · "),
    ...(Object.keys(op.fields).length
      ? ["", fieldTable(Object.entries(op.fields).map(([name, field]) => describeField(name, field)))]
      : []),
    ...Object.entries(op.fields).flatMap(([name, field]) => shapeHelp(`--${kebab(name)}`, field.schema)),
  ].join("\n");
}

type Shape = {
  type?: unknown;
  description?: string;
  properties?: Record<string, Shape>;
  anyOf?: Shape[];
  items?: Shape;
  enum?: unknown[];
  examples?: unknown[];
  default?: unknown;
};
const WIDTH = 100;

/** Text broken at spaces to `width`, every line after the first indented to line up under it. */
function wrap(text: string, width: number, indent: string): string {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line].join(`\n${indent}`);
}

/** The options table with nothing cut off: the last column wraps under itself. */
function fieldTable(rows: Record<string, string>[]): string {
  const names = ["option", "takes", "required"] as const;
  const widths = names.map((n) => Math.min(Math.max(n.length, ...rows.map((r) => r[n]!.length)), 44));
  const lead = (r: Record<string, string>) => names.map((n, i) => r[n]!.padEnd(widths[i]!)).join("  ");
  const indent = " ".repeat(widths.reduce((sum, w) => sum + w + 2, 0));
  return [
    `${lead({ option: "OPTION", takes: "TAKES", required: "REQUIRED" })}  ABOUT`,
    ...rows.map((r) => `${lead(r)}  ${wrap(r.about!, Math.max(WIDTH - indent.length, 30), indent)}`.trimEnd()),
  ].join("\n");
}

/** A JSON option's fields, when the API document describes them: `--config`, `--brief`, `--eligibility`. */
function shapeHelp(flag: string, schema: Shape, depth = 0): string[] {
  const variants = schema.anyOf?.filter((v) => v.properties) ?? (schema.properties ? [schema] : []);
  if (!variants.length) return [];
  const kind = (f: Shape): string =>
    f.enum
      ? f.enum.join("|")
      : f.type === "array"
        ? `${f.items ? kind(f.items) : "value"}[]`
        : f.anyOf
          ? f.anyOf.map(kind).join(" or ")
          : String(f.type ?? "value");
  const pad = "  ".repeat(depth + 1);
  return [
    "",
    `${"  ".repeat(depth)}${flag} takes JSON${variants.length > 1 ? ", one of these shapes" : ""}:`,
    ...variants.flatMap((v) => [
      ...(variants.length > 1 && v.description ? [`${pad}${v.description}`] : []),
      ...Object.entries(v.properties!).flatMap(([name, f]) => {
        const head = `${name} (${kind(f)}${f.default !== undefined ? `, default ${JSON.stringify(f.default)}` : ""})`;
        const nested = f.type === "array" ? f.items : f;
        return [
          `${pad}  ${wrap(`${head}${f.description ? `: ${f.description}` : ""}`, WIDTH - pad.length - 4, `${pad}    `)}`,
          ...(nested?.properties
            ? [
                `${pad}    fields: ${Object.entries(nested.properties)
                  .map(([n, x]) => `${n} (${kind(x)})`)
                  .join(", ")}`,
              ]
            : []),
        ];
      }),
      ...(v.examples?.length ? [`${pad}  Example: ${JSON.stringify(v.examples[0])}`] : []),
    ]),
  ];
}

async function callOperation(ctx: Context, op: OperationSpec, positionals: string[], tail: string[]): Promise<void> {
  if (on(ctx.globals, "help")) return ctx.io.stdout(operationHelp(op));
  const parsed = parse(tail, (flag) => {
    const name = fieldOf(op, flag);
    return !!name && unwrap(op.fields[name]!.schema).type === "boolean";
  });
  const params = await buildParams(ctx, op, parsed, [...positionals, ...parsed.positionals]);
  const dryRun = on(ctx.globals, "dry-run");
  if (dryRun && !op.dryRun) throw new UsageError(`${op.id} does not support --dry-run`);
  if ((op.destructive || op.moneyMovement) && !dryRun)
    await confirm(ctx, `${op.id} ${op.moneyMovement ? "moves money" : "cannot be undone"} (${op.summary})`);

  const { ca } = client(ctx);
  const options = {
    dryRun,
    idempotencyKey: value(ctx.globals, "idempotency-key"),
    ...(on(ctx.globals, "csv") ? { headers: { accept: "text/csv" } } : {}),
  };
  if (on(ctx.globals, "all")) {
    if (!op.paginated) throw new UsageError(`${op.id} is not paginated: --all does not apply`);
    return emit(ctx, { data: await ca.paginate(op, params, options).all() });
  }
  const { body, response } = await ca.requestWithResponse(op, params, options);
  if (response.dryRun) note(ctx, "Dry run: nothing changed.");
  if (response.idempotencyReplayed) note(ctx, "Replayed: this Idempotency-Key was already used, the first result is shown.");
  emit(ctx, body);
}

async function ops(ctx: Context, words: string[], tail: string[]): Promise<void> {
  const parsed = parse(tail, (flag) => ["refresh", "mutating", "read-only", "money", "destructive"].includes(flag));
  const search = [...words, ...parsed.positionals].join(" ").toLowerCase();
  const audience = value(parsed, "audience");
  const scope = value(parsed, "scope");
  const area = value(parsed, "area");
  const found = (await operations(ctx, on(parsed, "refresh") ? "now" : "daily")).filter(
    (o) =>
      (!search || `${o.id} ${o.summary}`.toLowerCase().includes(search)) &&
      (!audience || o.audience === audience || o.audience === "any") &&
      (!scope || o.scopes.includes(scope)) &&
      (!area || o.area === area) &&
      (!on(parsed, "mutating") || o.mutates) &&
      (!on(parsed, "read-only") || !o.mutates) &&
      (!on(parsed, "money") || o.moneyMovement) &&
      (!on(parsed, "destructive") || o.destructive),
  );
  const flags = (o: OperationSpec) =>
    [
      o.mutates ? "mutates" : "",
      o.idempotent && o.mutates ? "idempotent" : "",
      o.destructive ? "destructive" : "",
      o.moneyMovement ? "money" : "",
      o.dryRun ? "dry-run" : "",
      o.public ? "public" : "",
    ].filter(Boolean);
  if (ctx.json || value(ctx.globals, "jq")) {
    return emit(ctx, {
      data: found.map((o) => ({
        id: o.id,
        audience: o.audience,
        area: o.area,
        scopes: o.scopes,
        method: o.method,
        path: o.path,
        summary: o.summary,
        flags: flags(o),
        new: !builtIn.has(o.id),
      })),
    });
  }
  ctx.io.stdout(
    table(
      found.map((o) => ({
        id: o.id,
        audience: o.audience,
        scope: o.scopes.join(" ") || "-",
        flags: flags(o).join(",") || "-",
        summary: o.summary,
      })),
    ),
  );
  note(ctx, `${found.length} operations. \`ca <id with spaces> --help\` describes one.`);
}

// ── Sign-in ──────────────────────────────────────────────────────────────────

const LOGIN_HELP = `ca login: approve this device in the browser and store the token as a profile.

  --audience business|creator   who the token acts for (default business)
  --scopes <a,b>                ask for these scopes only
  --read-only                   ask for read scopes only
  --spend-cap <cents>           refuse the login unless a daily spending cap of at most this is set
  --name <text>                 the token's name on the Developers page
  --no-browser                  print the link instead of opening it
  --profile <name>              store under this profile (default: default)`;

async function login(ctx: Context, tail: string[]): Promise<void> {
  const { io, globals } = ctx;
  const parsed = parse(tail, (flag) => ["no-browser", "read-only"].includes(flag));
  const unknown = [...parsed.flags.keys()].filter(
    (f) => !["audience", "scopes", "spend-cap", "name", "no-browser", "read-only"].includes(f),
  );
  if (unknown.length)
    throw new UsageError(
      `ca login has no option --${unknown[0]}. Options: --audience business|creator, --scopes <a,b>, --read-only, --spend-cap <cents>, --name <text>, --no-browser, --profile <name>`,
    );
  const audience = value(parsed, "audience") ?? "business";
  if (audience !== "business" && audience !== "creator") throw new UsageError("--audience is business or creator");
  const cap = value(parsed, "spend-cap");
  if (cap !== undefined && !/^\d+$/.test(cap)) throw new UsageError("--spend-cap is a whole number of cents, such as 5000 for 50.00");

  // Without --scopes: everything this side can do except moving money, which is asked for by name.
  const mine = Object.entries(SCOPES)
    .filter(([, s]) => s.audience === "any" || s.audience === audience)
    .map(([name]) => name);
  const scopes =
    value(parsed, "scopes")
      ?.split(/[\s,]+/)
      .filter(Boolean) ?? mine.filter((s) => (on(parsed, "read-only") ? s.endsWith(":read") : s !== "money:write"));
  const baseUrl = value(globals, "base-url") ?? (io.env.CLICKAMBASSADOR_BASE_URL || "https://clickambassador.com");
  const endpoint = { baseUrl, fetch: io.fetch };

  const started = await startDeviceLogin({ ...endpoint, clientName: value(parsed, "name") ?? "Click Ambassador CLI", audience, scopes });
  io.stderr(`To sign in, open ${started.verificationUri} and enter the code ${started.userCode}`);
  io.stderr(`(or open ${started.verificationUriComplete})`);
  if (cap !== undefined) io.stderr(`When you approve, set a daily spending cap of at most ${cap} cents: this login is refused otherwise.`);
  if (io.interactive && !on(parsed, "no-browser")) io.openBrowser(started.verificationUriComplete);
  io.stderr(`Waiting for approval (the code expires in ${Math.round(started.expiresIn / 60)} minutes)...`);
  const granted = await pollDeviceLogin(started, { ...endpoint, sleep: io.sleep });

  // --spend-cap is a condition on the token: one that can move money without that cap is not kept.
  const movesMoney = granted.scopes.includes("*") || granted.scopes.includes("money:write");
  const grantedCap = granted.token.dailySpendCapCents;
  if (cap !== undefined && movesMoney && (grantedCap === null || grantedCap > Number(cap))) {
    throw new CliError(
      "forbidden",
      `The token was approved ${grantedCap === null ? "without a daily spending cap" : `with a daily cap of ${grantedCap} cents`}, not the ${cap} cents asked for with --spend-cap. It was not stored: revoke the token "${granted.token.name}" (${granted.token.prefix}...) in the dashboard under Developers, then sign in again.`,
    );
  }

  const ca = new ClickAmbassador({
    apiKey: granted.accessToken,
    baseUrl,
    fetch: io.fetch,
    userAgent: `clickambassador-cli/${CLI_VERSION}`,
  });
  const me = await ca.me.get().then(
    (r) => r.data,
    () => undefined,
  );
  const label = me?.organization
    ? `${me.organization.name} (${me.user.email}, ${me.organization.role})`
    : me?.creator
      ? `@${me.creator.username}`
      : undefined;
  const name = value(globals, "profile") ?? io.env.CLICKAMBASSADOR_PROFILE ?? "default";
  const config = loadConfig(io.env);
  config.profiles[name] = {
    apiKey: granted.accessToken,
    ...(baseUrl !== "https://clickambassador.com" ? { baseUrl } : {}),
    audience: granted.audience,
    scopes: granted.scopes,
    ...(label ? { label } : {}),
    tokenId: granted.token.id,
    createdAt: new Date().toISOString(),
  };
  config.current = name;
  saveConfig(config, io.env);

  const summary = {
    profile: name,
    audience: granted.audience,
    as: label ?? null,
    scopes: granted.scopes,
    tokenId: granted.token.id,
    dailySpendCapCents: grantedCap,
    expiresAt: granted.token.expiresAt,
  };
  if (ctx.json) io.stdout(JSON.stringify(summary, null, 2));
  else
    io.stdout(`Signed in${label ? ` as ${label}` : ""} (${granted.audience}). Stored as the profile "${name}" in ${configFile(io.env)}.`);
  if (movesMoney && grantedCap === null) note(ctx, "This token can move money and has no daily spending cap.");
}

function logout(ctx: Context): void {
  const { name, profile } = getProfile(value(ctx.globals, "profile"), ctx.io.env);
  if (!profile) throw new UsageError(`No profile named ${name}: nothing to forget`);
  const config = loadConfig(ctx.io.env);
  delete config.profiles[name];
  if (config.current === name) config.current = Object.keys(config.profiles)[0];
  saveConfig(config, ctx.io.env);
  ctx.io.stdout(ctx.json ? JSON.stringify({ removed: name, tokenId: profile.tokenId ?? null }) : `Forgot the profile "${name}".`);
  // The token itself lives on until it is revoked or expires.
  if (profile.tokenId)
    note(
      ctx,
      `Its token is still valid. To revoke it: ca call tokens.revoke --id ${profile.tokenId} (with a token that holds tokens:write), or the dashboard under Developers.`,
    );
}

function profiles(ctx: Context, words: string[]): void {
  const config = loadConfig(ctx.io.env);
  if (words[0] === "use") {
    if (!words[1] || !config.profiles[words[1]])
      throw new UsageError(`Usage: ca profiles use <name>. Profiles: ${Object.keys(config.profiles).join(", ") || "(none)"}`);
    config.current = words[1];
    saveConfig(config, ctx.io.env);
    return ctx.io.stdout(ctx.json ? JSON.stringify({ current: words[1] }) : `Now using the profile "${words[1]}".`);
  }
  if (words.length) throw new UsageError("Usage: ca profiles | ca profiles use <name>");
  // Never the token itself.
  const rows = Object.entries(config.profiles).map(([name, p]) => ({
    name,
    current: name === config.current,
    audience: p.audience ?? "",
    as: p.label ?? "",
    baseUrl: p.baseUrl ?? "https://clickambassador.com",
    createdAt: p.createdAt ?? "",
  }));
  ctx.io.stdout(
    ctx.json
      ? JSON.stringify({ data: rows }, null, 2)
      : rows.length
        ? table(rows.map((r) => ({ ...r, current: r.current ? "*" : "" })))
        : "No profiles yet. Sign in with `ca login`.",
  );
}

// ── Doctor ───────────────────────────────────────────────────────────────────

async function doctor(ctx: Context): Promise<number> {
  const { ca, apiKey, source } = client(ctx);
  const checks: { check: string; status: "ok" | "warn" | "fail"; detail: string }[] = [];
  const add = (check: string, status: "ok" | "warn" | "fail", detail: string) => checks.push({ check, status, detail });

  try {
    const started = Date.now();
    const { body, response } = await ca.requestWithResponse("operations.list", {}, { maxRetries: 0 });
    add("reachability", "ok", `${ca.baseUrl} answered in ${Date.now() - started} ms`);
    const fresh = body.data.filter((o) => !builtIn.has(o.id)).map((o) => o.id);
    add(
      "operations",
      "ok",
      `${body.data.length} live, ${builtIn.size} built in${fresh.length ? `; newer than this CLI (they still work): ${fresh.join(", ")}` : ""}`,
    );
    const server = Date.parse(response.headers.get("date") ?? "");
    const skew = Math.round((Date.now() - server) / 1000);
    if (Number.isNaN(server)) add("clock", "warn", "the answer carried no Date header to compare with");
    else
      add(
        "clock",
        Math.abs(skew) > 60 ? "warn" : "ok",
        Math.abs(skew) > 60
          ? `this machine is ${Math.abs(skew)} s ${skew > 0 ? "ahead of" : "behind"} the server: expiry times will look wrong`
          : `within ${Math.abs(skew)} s of the server`,
      );
  } catch (err) {
    add("reachability", "fail", `${ca.baseUrl}: ${err instanceof Error ? err.message : err}`);
  }

  if (!apiKey) add("token", "fail", "none: sign in with `ca login` or set CLICKAMBASSADOR_API_KEY");
  else {
    try {
      const { body, response } = await ca.requestWithResponse("me.get", {}, { maxRetries: 0 });
      const me = body.data;
      add(
        "token",
        "ok",
        `from ${source}: ${me.audience}, ${me.organization ? `${me.organization.name} as ${me.user.email} (${me.organization.role})` : me.creator ? `@${me.creator.username}` : me.user.email}`,
      );
      add("scopes", me.scopes.length ? "ok" : "warn", me.scopes.join(" ") || "none");
      const money = me.scopes.includes("*") || me.scopes.includes("money:write");
      const { dailySpendCapCents: capCents, spentTodayCents } = me.limits;
      add(
        "money",
        money && capCents === null ? "warn" : "ok",
        !money
          ? "this token cannot move money"
          : capCents === null
            ? "can move money with no daily cap"
            : `can move money: ${spentTodayCents} of ${capCents} cents used today`,
      );
      const rate = response.rateLimit;
      if (rate)
        add(
          "rate limit",
          rate.remaining < rate.limit / 10 ? "warn" : "ok",
          `${rate.remaining} of ${rate.limit} requests left this minute, resets in ${rate.reset} s`,
        );
      else add("rate limit", "warn", "the answer carried no RateLimit headers");
    } catch (err) {
      add("token", "fail", `from ${source}: ${err instanceof Error ? err.message : err}`);
    }
  }

  try {
    const mode = statSync(configFile(ctx.io.env)).mode & 0o777;
    if (process.platform !== "win32")
      add(
        "config file",
        mode & 0o077 ? "warn" : "ok",
        mode & 0o077
          ? `${configFile(ctx.io.env)} is readable by others (mode ${mode.toString(8)}): run chmod 600 on it`
          : `${configFile(ctx.io.env)} (mode 600)`,
      );
  } catch {
    // no stored profiles: nothing to check
  }

  const failed = checks.some((c) => c.status === "fail");
  ctx.io.stdout(
    ctx.json ? JSON.stringify({ ok: !failed, sdk: SDK_VERSION, cli: CLI_VERSION, api: API_VERSION, checks }, null, 2) : table(checks),
  );
  return failed ? EXIT.internal! : EXIT.ok!;
}

// ── Config as code ───────────────────────────────────────────────────────────

async function planOrApply(ctx: Context, command: "plan" | "apply", tail: string[]): Promise<void> {
  const parsed = parse(tail, () => false);
  const file = value(parsed, "file") ?? parsed.positionals[0];
  if (!file) throw new UsageError(`Usage: ca ${command} -f campaigns.yaml`);
  const desired = readCampaigns(await readInput(ctx, file === "-" ? "-" : `@${file}`));
  const { ca } = client(ctx);
  const changes = await plan(ca, desired);
  const pending = changes.filter((c) => c.action !== "unchanged");
  const dryRun = command === "plan" || on(ctx.globals, "dry-run");

  if (!ctx.json) ctx.io.stdout(render(changes));
  if (dryRun || !pending.length) {
    if (ctx.json) ctx.io.stdout(JSON.stringify({ applied: false, changes }, null, 2));
    else if (command === "apply" && pending.length) ctx.io.stdout("Dry run: nothing changed.");
    return;
  }
  await confirm(ctx, `Apply ${pending.length} change${pending.length > 1 ? "s" : ""}`);
  const done = await apply(ca, changes);
  ctx.io.stdout(
    ctx.json
      ? JSON.stringify({ applied: true, changes, results: done }, null, 2)
      : done.map((d) => `${d.action === "create" ? "Created" : "Updated"} ${d.name} (${d.id})`).join("\n"),
  );
}

// ── Completion ───────────────────────────────────────────────────────────────

/** The words that can come next: `ca __complete <words so far...> <word being typed>`. */
async function complete(ctx: Context, words: string[]): Promise<string[]> {
  const typing = words.at(-1) ?? "";
  const before = segments(words.slice(0, -1).filter((w) => !w.startsWith("-")));
  const ops = await operations(ctx, "fresh");
  if (typing.startsWith("-")) {
    const op = ops.find((o) => o.id === before.join("."));
    return [
      ...Object.keys(op?.fields ?? {})
        .filter((n) => op!.fields[n]!.in !== "path")
        .map((n) => `--${kebab(n)}`),
      ...Object.keys(GLOBAL_FLAGS).map((f) => `--${f}`),
    ];
  }
  if (before[0] === "call") return before.length === 1 ? ops.map((o) => o.id) : [];
  const prefix = before.length ? `${before.join(".")}.` : "";
  const next = new Set(
    ops.filter((o) => o.id.startsWith(prefix)).map((o) => o.id.slice(prefix.length).split(".")[0]!.replaceAll("_", "-")),
  );
  return [...(before.length ? [] : Object.keys(COMMANDS)), ...next];
}
