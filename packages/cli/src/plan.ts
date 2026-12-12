import { createHash } from "node:crypto";
import type { ClickAmbassador } from "@clickambassador/sdk";
import { OPERATION_SPECS } from "@clickambassador/sdk/spec";
import { parse as parseYaml } from "yaml";
import { UsageError } from "./args.js";

/** Config as code for campaigns: a file says what the campaigns should be, `plan` shows the difference, `apply` makes it so. */

const fieldsOf = (id: string) =>
  Object.entries(OPERATION_SPECS.find((o) => o.id === id)!.fields)
    .filter(([, f]) => f.in === "body")
    .map(([name]) => name);
const CREATE = fieldsOf("campaigns.create");
const UPDATE = fieldsOf("campaigns.update");
const ENDED = ["archived", "cancelled", "completed"];

export interface Change {
  action: "create" | "update" | "unchanged";
  name: string;
  id?: string;
  /** For an update: what the campaign has now and what the file asks for, by field. */
  diff: Record<string, { from: unknown; to: unknown }>;
  /** The body of the call that applies it. */
  body: Record<string, unknown>;
}

/** The campaigns of a YAML or JSON file: `campaigns: [...]`, a list, or one campaign. */
export function readCampaigns(text: string): Record<string, unknown>[] {
  let parsed: unknown;
  try {
    parsed = parseYaml(text);
  } catch (err) {
    throw new UsageError(`The file is not valid YAML: ${err instanceof Error ? err.message : err}`);
  }
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { campaigns?: unknown })?.campaigns)
      ? (parsed as { campaigns: unknown[] }).campaigns
      : parsed && typeof parsed === "object" && "name" in parsed
        ? [parsed]
        : null;
  if (!list?.length) throw new UsageError("The file must hold `campaigns:` with a list of campaigns (or one campaign with a name)");
  return list.map((campaign, i) => {
    if (!campaign || typeof campaign !== "object" || typeof (campaign as { name?: unknown }).name !== "string")
      throw new UsageError(`Campaign ${i + 1} needs a name`);
    const unknown = Object.keys(campaign).filter((k) => k !== "id" && !CREATE.includes(k));
    if (unknown.length)
      throw new UsageError(
        `Campaign "${(campaign as { name: string }).name}" has fields a campaign does not take: ${unknown.join(", ")}. It takes: id, ${CREATE.join(", ")}`,
      );
    return campaign as Record<string, unknown>;
  });
}

// Dates compare as instants ("2027-01-01" is "2027-01-01T00:00:00.000Z"); everything else by value, keys in any order.
const canonical = (v: unknown, key = ""): unknown =>
  Array.isArray(v)
    ? v.map((x) => canonical(x))
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canonical((v as Record<string, unknown>)[k], k)]),
        )
      : typeof v === "string" && key.endsWith("At") && !Number.isNaN(Date.parse(v))
        ? new Date(v).toISOString()
        : v;
const same = (a: unknown, b: unknown, key: string) =>
  JSON.stringify(canonical(a ?? null, key)) === JSON.stringify(canonical(b ?? null, key));

/** Compares the file with the organization's campaigns: by `id` when the file gives one, otherwise by name among those not ended. */
export async function plan(ca: ClickAmbassador, desired: Record<string, unknown>[]): Promise<Change[]> {
  const existing = await ca.campaigns.list({ limit: 100 }).all();
  const changes: Change[] = [];
  for (const want of desired) {
    const name = want.name as string;
    const matches = want.id
      ? existing.filter((c) => c.id === want.id)
      : existing.filter((c) => c.name === name && !ENDED.includes(c.status));
    if (want.id && !matches.length) throw new UsageError(`No campaign with the id ${want.id} ("${name}") in this organization`);
    if (matches.length > 1) throw new UsageError(`${matches.length} campaigns are named "${name}": add \`id:\` to the file to say which`);
    if (!matches.length) {
      if (typeof want.type !== "string") throw new UsageError(`Campaign "${name}" is new, so it needs a type (clipping or ambassador)`);
      const body = Object.fromEntries(CREATE.filter((k) => want[k] !== undefined).map((k) => [k, want[k]]));
      changes.push({
        action: "create",
        name,
        diff: Object.fromEntries(Object.entries(body).map(([k, to]) => [k, { from: undefined, to }])),
        body,
      });
      continue;
    }
    const id = matches[0]!.id;
    const current = (await ca.campaigns.get({ id })).data.campaign as Record<string, unknown>;
    if (want.type !== undefined && want.type !== current.type)
      throw new UsageError(`Campaign "${name}" is a ${current.type} campaign; its type cannot change`);
    const diff: Change["diff"] = {};
    for (const key of UPDATE)
      if (want[key] !== undefined && !same(current[key], want[key], key)) diff[key] = { from: current[key], to: want[key] };
    const body = Object.fromEntries(Object.entries(diff).map(([k, { to }]) => [k, to]));
    changes.push({ action: Object.keys(diff).length ? "update" : "unchanged", name, id, diff, body });
  }
  return changes;
}

const show = (v: unknown) => (v === undefined ? "(not set)" : JSON.stringify(v));

export function render(changes: Change[]): string {
  const lines = changes.flatMap((c) => {
    if (c.action === "unchanged") return [`= ${c.name} (${c.id}): up to date`];
    const head = c.action === "create" ? `+ ${c.name}: create` : `~ ${c.name} (${c.id}): update`;
    return [
      head,
      ...Object.entries(c.diff).map(([k, { from, to }]) =>
        c.action === "create" ? `    ${k}: ${show(to)}` : `    ${k}: ${show(from)} -> ${show(to)}`,
      ),
    ];
  });
  const count = (action: Change["action"]) => changes.filter((c) => c.action === action).length;
  return [...lines, "", `Plan: ${count("create")} to create, ${count("update")} to update, ${count("unchanged")} unchanged.`].join("\n");
}

/**
 * Makes the changes. Each call carries an Idempotency-Key derived from what it does, so running the same apply again
 * after a lost answer repeats nothing.
 */
export async function apply(ca: ClickAmbassador, changes: Change[]): Promise<{ action: string; name: string; id: string }[]> {
  const done = [];
  for (const change of changes) {
    if (change.action === "unchanged") continue;
    const idempotencyKey = `ca-apply-${createHash("sha256")
      .update(JSON.stringify([change.action, change.id ?? change.name, canonical(change.body)]))
      .digest("hex")
      .slice(0, 40)}`;
    const answer =
      change.action === "create"
        ? await ca.request("campaigns.create", change.body as never, { idempotencyKey })
        : await ca.request("campaigns.update", { id: change.id!, ...change.body }, { idempotencyKey });
    done.push({ action: change.action, name: change.name, id: (answer.data as { id: string }).id });
  }
  return done;
}
