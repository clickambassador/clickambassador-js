import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (p: string) => fileURLToPath(new URL(`./packages/${p}`, import.meta.url));

// Tests run against the sources, so no build is needed first.
export default defineConfig({
  resolve: {
    alias: [
      { find: "@clickambassador/sdk/spec", replacement: src("sdk/src/spec.ts") },
      { find: "@clickambassador/sdk/profiles", replacement: src("sdk/src/profiles.ts") },
      { find: "@clickambassador/sdk", replacement: src("sdk/src/index.ts") },
      { find: "@clickambassador/mcp", replacement: src("mcp/src/index.ts") },
    ],
  },
  test: { include: ["packages/*/test/**/*.test.ts"] },
});
