#!/usr/bin/env node
// 离线测试用的假命令行：行为读 $HOME/fake-scenario.json，每次调用记进 $HOME/fake-calls.jsonl。
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const home = process.env.HOME ?? "";
const scenario = JSON.parse(readFileSync(join(home, "fake-scenario.json"), "utf8"));
const args = process.argv.slice(2);
const log = (entry) => appendFileSync(join(home, "fake-calls.jsonl"), `${JSON.stringify(entry)}\n`);

if (args[0] === "--version") {
  console.log(scenario.version ?? "2.1.330 (Claude Code)");
  process.exit(0);
}
if (args[0] === "auth") {
  console.log(JSON.stringify(scenario.authStatus ?? { authMethod: "oauth_token" }));
  process.exit(scenario.authExit ?? 0);
}

let stdin = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) stdin += chunk;
log({ args, envKeys: Object.keys(process.env).sort(), stdin });
await new Promise((resolve) => setTimeout(resolve, scenario.sleepMs ?? 0));
const out = scenario.runStdout ?? {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "",
  usage: { input_tokens: 10, output_tokens: 2 },
  structured_output: { items: [] },
};
process.stdout.write(typeof out === "string" ? out : JSON.stringify(out));
process.exit(scenario.runExit ?? 0);
