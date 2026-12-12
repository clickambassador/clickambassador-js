import { MCP_VERSION, parseArgs, runStdio, USAGE } from "./index.js";

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) console.log(USAGE);
else if (argv.includes("--version")) console.log(MCP_VERSION);
else {
  try {
    await runStdio(parseArgs(argv));
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(2);
  }
}
