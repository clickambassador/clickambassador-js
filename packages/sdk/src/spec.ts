/**
 * The full description of every operation (audience, scopes, flags, inputs as JSON Schema) and the scope catalogue.
 * A separate entry point, so the client itself stays small. The CLI and the MCP server are built on it.
 */
export { API_VERSION } from "./generated/operations.js";
export { OPERATION_SPECS, SCOPES } from "./generated/spec.js";
export type { FieldSpec, OperationSpec, ScopeSpec } from "./types.js";

import { OPERATION_SPECS } from "./generated/spec.js";
import type { OperationSpec } from "./types.js";

/** One entry of the live operations index (`GET /api/v1/operations`). */
export interface IndexEntry {
  id: string;
  audience: "business" | "creator" | "any";
  area: string;
  scope: string | null;
  method: string;
  path: string;
  summary: string;
  flags: { mutates: boolean; idempotent: boolean; destructive: boolean; moneyMovement: boolean };
  dryRun: boolean;
  public: boolean;
}

/**
 * The operations this package was generated with, plus the ones in the live index it does not know yet, so a tool
 * built on it can call an operation the day it ships. An unknown one has no input schema beyond its path parameters.
 */
export function withLiveOperations(index: readonly IndexEntry[]): OperationSpec[] {
  const known = new Set(OPERATION_SPECS.map((o) => o.id));
  const fresh = index
    .filter((entry) => !known.has(entry.id))
    .map(
      (entry): OperationSpec => ({
        id: entry.id,
        audience: entry.audience,
        area: entry.area,
        scopes: [...(entry.scope ? [entry.scope] : []), ...(entry.flags.moneyMovement ? ["money:write"] : [])],
        summary: entry.summary,
        description: `${entry.summary}. Newer than this package: see https://clickambassador.com/developers/api for its inputs.`,
        method: entry.method,
        path: entry.path,
        ...entry.flags,
        dryRun: entry.dryRun,
        public: entry.public,
        fields: Object.fromEntries(
          [...entry.path.matchAll(/\{(\w+)\}/g)].map((m) => [m[1]!, { in: "path" as const, required: true, schema: { type: "string" } }]),
        ),
      }),
    );
  return [...OPERATION_SPECS, ...fresh];
}

/** Whether a token with these scopes may call the operation: `x:write` includes `x:read`, `*` is everything. */
export function scopesAllow(held: readonly string[], op: Pick<OperationSpec, "scopes">): boolean {
  const has = (scope: string) =>
    held.includes("*") || held.includes(scope) || (scope.endsWith(":read") && held.includes(`${scope.slice(0, -5)}:write`));
  return op.scopes.every(has);
}
