import { describe, expect, it } from "vitest";
import { ClickAmbassador, UnauthorizedError } from "../src/index.js";
import { OPERATION_SPECS } from "../src/spec.js";

// Reads the production API through the endpoints that need no credentials. Creates nothing. Run with `pnpm test:live`.
describe.runIf(process.env.CLICKAMBASSADOR_LIVE === "1")("live API, without credentials", () => {
  const ca = new ClickAmbassador({ apiKey: "", baseUrl: "https://clickambassador.com" });

  it("lists the operations, and this package knows them", async () => {
    const { data } = await ca.operations.list();
    expect(data.length).toBeGreaterThan(200);
    const known = new Set(OPERATION_SPECS.map((o) => o.id));
    const unknown = data.filter((o) => !known.has(o.id)).map((o) => o.id);
    if (unknown.length) console.warn(`The live API has operations this package was not generated with: ${unknown.join(", ")}`);
    for (const op of data.filter((o) => known.has(o.id))) {
      const mine = OPERATION_SPECS.find((o) => o.id === op.id)!;
      expect({ id: op.id, method: op.method, path: op.path }).toEqual({ id: mine.id, method: mine.method, path: mine.path });
    }
  });

  it("reads the public marketplace", async () => {
    expect(Array.isArray((await ca.public.categories.list()).data)).toBe(true);
    expect(Array.isArray((await ca.public.industries.list()).data)).toBe(true);
    const page = await ca.public.campaigns.list();
    expect(page.pagination).toMatchObject({ page: 1 });
  });

  it("answers 401 in the error envelope without a token", async () => {
    await expect(ca.me.get()).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(ca.me.get()).rejects.toMatchObject({ status: 401, code: "unauthorized" });
  });
});
