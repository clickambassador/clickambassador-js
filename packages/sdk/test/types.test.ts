import { describe, expectTypeOf, it } from "vitest";
import type { ItemOf, ParamsOf, ResponseOf, Schemas } from "../src/index.js";
import { ClickAmbassador } from "../src/index.js";

// Checked by `pnpm typecheck`: the generated surface keeps its types.
describe("types", () => {
  it("flattens path, query and body into one input and types the answer", () => {
    expectTypeOf<ParamsOf<"campaigns.update">>().toMatchTypeOf<{ id: string; name?: string; budgetCents?: number }>();
    expectTypeOf<ParamsOf<"campaigns.list">>().toMatchTypeOf<{ limit?: number; status?: string }>();
    expectTypeOf<ParamsOf<"campaigns.publish">>().not.toHaveProperty("dry_run");
    expectTypeOf<ResponseOf<"campaigns.list">["data"][number]>().toEqualTypeOf<Schemas["CampaignSummary"]>();
    expectTypeOf<ItemOf<"campaigns.list">>().toEqualTypeOf<Schemas["CampaignSummary"]>();
    expectTypeOf<ResponseOf<"me.get">["data"]>().toEqualTypeOf<Schemas["Me"]>();
  });

  it("requires what the API requires", () => {
    const ca = new ClickAmbassador({ apiKey: "k", fetch: (async () => Response.json({ data: [] })) as typeof fetch });
    const unused = () => {
      // @ts-expect-error id is required
      void ca.campaigns.get();
      // @ts-expect-error name and type are required
      void ca.campaigns.create({ name: "x" });
      // @ts-expect-error not a status
      void ca.campaigns.list({ status: "nope" });
      // @ts-expect-error not an operation
      void ca.request("campaigns.nope");
      void ca.campaigns.program.connect({ id: "c", source: "managed" });
      void ca.campaigns.list();
      void ca.campaigns.publish({ id: "c" }, { dryRun: true });
    };
    expectTypeOf(unused).toBeFunction();
  });
});
