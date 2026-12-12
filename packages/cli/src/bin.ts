import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { run } from "./cli.js";

const terminal = !!process.stdin.isTTY && !!process.stdout.isTTY;

process.exitCode = await run(process.argv.slice(2), {
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
  env: process.env,
  interactive: terminal && !process.env.CI,
  stdoutIsTTY: !!process.stdout.isTTY,
  async prompt(question) {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return await rl.question(question);
    } finally {
      rl.close();
    }
  },
  async readStdin() {
    let text = "";
    for await (const chunk of process.stdin) text += chunk;
    return text;
  },
  openBrowser(url) {
    const [command, args] =
      process.platform === "darwin"
        ? ["open", [url]]
        : process.platform === "win32"
          ? ["cmd", ["/c", "start", "", url]]
          : ["xdg-open", [url]];
    // Best effort: the URL is printed too, so a machine without a browser loses nothing.
    spawn(command, args, { stdio: "ignore", detached: true })
      .on("error", () => {})
      .unref();
  },
});
