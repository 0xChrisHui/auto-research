// 开、关、列出场次。只有 root 能开（写 /etc/auto-research/claude-run.sessions/）。
// 用法：
//   ops/claude-run/window open --name E3-1 --commit <提交号> --hours 2 --calls 3 [--entry prod]
//   ops/claude-run/window close <场次名>
//   ops/claude-run/window list
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "./lib/config.ts";
import { listSessions, SESSION_NAME, type SessionFile } from "./lib/sessions.ts";
import { overlapsWindow } from "./lib/time.ts";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const command = args[0];
const config = loadConfig(option("--config") ?? "/etc/auto-research/claude-run.conf");

if (command === "list") {
  for (const s of listSessions(config.sessionsDir)) {
    console.log(`${s.name}\t入口 ${s.entry}\t提交 ${s.commit}\t到 ${s.deadline}\t共 ${s.maxCalls} 次`);
  }
  process.exit(0);
}

if (command === "close") {
  const name = args[1] ?? "";
  if (!SESSION_NAME.test(name)) fail("场次名不对。用法：window close <场次名>");
  try {
    unlinkSync(join(config.sessionsDir, `${name}.json`));
  } catch {
    fail("没有这个场次。");
  }
  console.log(`已关闭 ${name}。`);
  process.exit(0);
}

if (command !== "open") fail("用法：window open|close|list");

const name = option("--name") ?? "";
const commit = option("--commit") ?? "";
const hours = Number(option("--hours"));
const calls = Number(option("--calls"));
const entry = option("--entry") ?? "test";
if (!SESSION_NAME.test(name)) fail("缺 --name（例如 E3-1、F2-1）。");
if (!/^[0-9a-f]{7,40}$/.test(commit)) fail("缺 --commit（受测的提交号）。");
if (!(hours > 0 && hours <= 12)) fail("缺 --hours（0 到 12 之间）。");
if (!Number.isInteger(calls) || calls < 1 || calls > 100) fail("缺 --calls（这一场总共能调几次）。");
if (entry !== "test" && entry !== "prod") fail("--entry 只认 test 或 prod。");
if (listSessions(config.sessionsDir).some((s) => s.name === name)) fail("同名场次还在，先 close。");

const now = new Date();
const deadline = new Date(now.getTime() + hours * 3600 * 1000);
// 测试场次只能开在夜间窗口之外；正式探针场次可以在窗口外。
if (entry === "test" && overlapsWindow(now, deadline, config.window)) fail("这段时间碰到夜间窗口，换个时间或缩短时长。");

const session: SessionFile = {
  name,
  entry,
  commit,
  openedAt: now.toISOString(),
  deadline: deadline.toISOString(),
  maxCalls: calls,
};
mkdirSync(config.sessionsDir, { recursive: true, mode: 0o755 });
writeFileSync(join(config.sessionsDir, `${name}.json`), `${JSON.stringify(session, null, 2)}\n`, { flag: "wx", mode: 0o644 });
console.log(`已开场次 ${name}：${entry} 入口，到 ${session.deadline}，共 ${calls} 次。`);
