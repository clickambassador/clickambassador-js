import { UsageError } from "./args.js";

/**
 * `--jq`: a path into the answer, in jq's notation: `.data[].id`, `.data[0].name`, `.pagination.total`. Paths only, not
 * the whole jq language; pipe `--json` into jq for more. Returns every value the path reaches.
 */
export function select(input: unknown, expression: string): unknown[] {
  const steps = [...expression.trim().matchAll(/\.([A-Za-z_][\w-]*)|\.?\[(\d*)\]|\.\["([^"]+)"\]/g)];
  if (expression.trim() !== "." && steps.map((s) => s[0]).join("") !== expression.trim())
    throw new UsageError(`--jq takes a path such as .data[].id, not: ${expression}`);
  let values = [input];
  for (const [, key, index, quoted] of steps) {
    values = values.flatMap((v): unknown[] => {
      if (key !== undefined || quoted !== undefined)
        return v !== null && typeof v === "object" ? [(v as Record<string, unknown>)[(key ?? quoted)!]] : [undefined];
      if (!Array.isArray(v)) return [];
      return index === "" ? v : [v[Number(index)]];
    });
  }
  return values.filter((v) => v !== undefined);
}

const cell = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** Rows as an aligned text table. */
export function table(rows: Record<string, unknown>[], columns?: string[]): string {
  if (!rows.length) return "(none)";
  // Without a choice: the scalar columns of the first row, as many as fit a terminal.
  const names =
    columns ??
    Object.keys(rows[0]!)
      .filter((k) => rows.some((r) => r[k] !== null && typeof r[k] !== "object"))
      .slice(0, 8);
  const text = rows.map((r) => names.map((n) => clip(cell(r[n]), 48)));
  const widths = names.map((n, i) => Math.max(n.length, ...text.map((r) => r[i]!.length)));
  const line = (cells: string[]) =>
    cells
      .map((c, i) => c.padEnd(widths[i]!))
      .join("  ")
      .trimEnd();
  return [line(names.map((n) => n.toUpperCase())), ...text.map(line)].join("\n");
}

/** An API answer for a person: a table for a list, `key: value` lines for one thing. */
export function human(body: unknown, columns?: string[]): string {
  if (typeof body === "string") return body;
  const { data, pagination, ...extra } = (body ?? {}) as { data?: unknown; pagination?: Record<string, unknown> } & Record<string, unknown>;
  const lines: string[] = [];
  if (Array.isArray(data) && data.every((d) => d !== null && typeof d === "object"))
    lines.push(table(data as Record<string, unknown>[], columns));
  else if (data !== null && typeof data === "object")
    lines.push(
      ...Object.entries(data)
        .filter(([k]) => !columns || columns.includes(k))
        .map(([k, v]) => `${k}: ${cell(v)}`),
    );
  else return JSON.stringify(body, null, 2);
  for (const [k, v] of Object.entries(extra)) lines.push(`${k}: ${cell(v)}`);
  if (pagination && Array.isArray(data)) {
    const { total, hasMore } = pagination as { total?: number; hasMore?: boolean };
    if (total !== undefined ? total > data.length : hasMore)
      lines.push(`Showing ${data.length}${total !== undefined ? ` of ${total}` : ""}. Add --all for every page.`);
  }
  return lines.join("\n");
}

/** `--fields id,name`: only these fields of each item of `data` (or of `data` itself). */
export function pick(body: unknown, fields: string[]): unknown {
  const only = (item: unknown) =>
    item !== null && typeof item === "object" ? Object.fromEntries(fields.map((f) => [f, (item as Record<string, unknown>)[f]])) : item;
  const { data } = (body ?? {}) as { data?: unknown };
  if (data === undefined) return body;
  return { ...(body as object), data: Array.isArray(data) ? data.map(only) : only(data) };
}
