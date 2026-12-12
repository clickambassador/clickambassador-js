import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/spec.ts", "src/profiles.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  target: "es2022",
});
