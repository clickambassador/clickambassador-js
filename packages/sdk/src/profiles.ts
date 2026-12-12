/**
 * Where the CLI keeps tokens, for Node tools that want to reuse them (the MCP server does). Node only: never imported
 * by the client itself.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Profile {
  apiKey: string;
  baseUrl?: string;
  audience?: "business" | "creator";
  scopes?: string[];
  /** Who the token acts as, for `ca profiles`. */
  label?: string;
  tokenId?: string;
  createdAt?: string;
}

export interface Config {
  /** The profile used when none is named. */
  current?: string;
  profiles: Record<string, Profile>;
}

type Env = Record<string, string | undefined>;

/** `CLICKAMBASSADOR_CONFIG_DIR`, else the OS config dir: `%APPDATA%\clickambassador` or `$XDG_CONFIG_HOME/clickambassador` (`~/.config/clickambassador`). */
export function configDir(env: Env = process.env): string {
  if (env.CLICKAMBASSADOR_CONFIG_DIR) return env.CLICKAMBASSADOR_CONFIG_DIR;
  if (process.platform === "win32" && env.APPDATA) return join(env.APPDATA, "clickambassador");
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "clickambassador");
}

export const configFile = (env?: Env) => join(configDir(env), "config.json");

export function loadConfig(env?: Env): Config {
  try {
    const parsed = JSON.parse(readFileSync(configFile(env), "utf8"));
    return { ...parsed, profiles: parsed.profiles ?? {} };
  } catch {
    return { profiles: {} }; // no file yet, or one we cannot read: start empty
  }
}

/** Writes the config readable by its owner only (0600, in a 0700 directory), since it holds tokens. */
export function saveConfig(config: Config, env?: Env): void {
  const dir = configDir(env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = configFile(env);
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600); // the mode above applies only when the file is created
}

/** The named profile, else `CLICKAMBASSADOR_PROFILE`, else the current one. */
export function getProfile(name?: string, env: Env = process.env): { name: string; profile: Profile | undefined } {
  const config = loadConfig(env);
  const chosen = name ?? env.CLICKAMBASSADOR_PROFILE ?? config.current ?? "default";
  return { name: chosen, profile: config.profiles[chosen] };
}

export const configExists = (env?: Env) => existsSync(configFile(env));
