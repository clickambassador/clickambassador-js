/** A mistake in how the command was written: exit code 2. */
export class UsageError extends Error {}

export const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).replaceAll("_", "-");
export const camel = (name: string) => name.replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase());

/** Flags every command takes. `true` marks the ones without a value. */
export const GLOBAL_FLAGS: Record<string, boolean> = {
  profile: false,
  "base-url": false,
  org: false,
  json: true,
  table: true,
  jq: false,
  fields: false,
  all: true,
  "dry-run": true,
  "idempotency-key": false,
  yes: true,
  data: false,
  csv: true,
  quiet: true,
  help: true,
  version: true,
};
const SHORT: Record<string, string> = { y: "yes", h: "help", q: "quiet", f: "file", d: "data", p: "profile" };

export interface Parsed {
  positionals: string[];
  /** Every value given for a flag, in order; a flag without a value holds `true`. */
  flags: Map<string, (string | true)[]>;
}

/**
 * Splits a command line into positionals and `--flag value` / `--flag=value` / `--flag` / `--no-flag`. `isBoolean` says
 * which flags take no value; any other flag takes the next word, whatever it looks like.
 */
export function parse(argv: readonly string[], isBoolean: (name: string) => boolean): Parsed {
  const positionals: string[] = [];
  const flags = new Map<string, (string | true)[]>();
  const add = (name: string, value: string | true) => flags.set(name, [...(flags.get(name) ?? []), value]);
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]!;
    if (word === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    const short = /^-([a-zA-Z])$/.exec(word)?.[1];
    if (!word.startsWith("--") && !(short && SHORT[short])) {
      positionals.push(word);
      continue;
    }
    const [name, inline] = short ? [SHORT[short]!, undefined] : (word.slice(2).split(/=(.*)/s, 2) as [string, string | undefined]);
    if (inline !== undefined) add(name, inline);
    else if (name.startsWith("no-") && isBoolean(name.slice(3))) add(name.slice(3), "false");
    else if (isBoolean(name)) add(name, argv[i + 1] === "true" || argv[i + 1] === "false" ? argv[++i]! : true);
    else if (i + 1 < argv.length) add(name, argv[++i]!);
    else throw new UsageError(`--${name} needs a value`);
  }
  return { positionals, flags };
}

/** The last value of a flag that takes one. */
export function value(parsed: Parsed, name: string): string | undefined {
  const last = parsed.flags.get(name)?.at(-1);
  if (last === true) throw new UsageError(`--${name} needs a value`);
  return last;
}
export const on = (parsed: Parsed, name: string) => {
  const last = parsed.flags.get(name)?.at(-1);
  return last !== undefined && last !== "false";
};
