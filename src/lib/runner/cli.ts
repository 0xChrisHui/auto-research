// pnpm runner tick --host server|local；pnpm runner run <任务> [--payload <JSON>]（计划 3.1 第 2、8 项）。
import { existsSync } from "node:fs";
import { adminDb } from "../db/admin.ts";
import type { HostKind, JobContext } from "../contracts/context.ts";
import { findJob, registry } from "../registry/index.ts";
import { runJob, type RunOutcome } from "./run-job.ts";
import { tick } from "./tick.ts";

const USAGE = "用法：pnpm runner tick --host server|local\n      pnpm runner run <任务名> [--payload '<JSON>']";

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

const print = (result: RunOutcome) => console.log(`${result.job}：${result.outcome}${result.reason ? `（${result.reason}）` : ""}`);

/** 不碰数据库的任务：没有连接串也能跑（例如从模板建课题目录）。 */
function offlineContext(payload: unknown): JobContext {
  const unavailable = async (): Promise<never> => {
    throw new Error("这个任务声明为离线，不能访问数据库或外部服务");
  };
  return {
    run: null,
    env: process.env,
    now: () => new Date(),
    db: { tx: unavailable },
    payload,
    host: "local",
    deadline: new Date(Date.now() + 240_000),
    invocationId: null,
    note: (text: string) => console.log(text),
    log: (text: string) => console.log(text),
    notify: unavailable,
    claudeBackend: "api",
  } as unknown as JobContext;
}

async function main(args: string[]): Promise<number> {
  // 本机从 .env.local 读配置；服务器上由 systemd 的环境文件给，已有变量不覆盖。
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const [command, name] = args;
  if (command === "tick") {
    const host = option(args, "--host") as HostKind | undefined;
    if (host !== "server" && host !== "local") return fail(USAGE);
    const results = await tick({ db: adminDb(), host, jobs: registry().jobs });
    results.forEach(print);
    return results.some((result) => result.outcome === "failed") ? 1 : 0;
  }
  if (command === "run" && name) {
    const job = findJob(name);
    if (!job) return fail(`没有这个任务：${name}`);
    const raw = option(args, "--payload");
    let payload: unknown;
    try {
      payload = raw ? JSON.parse(raw) : undefined;
    } catch {
      return fail("--payload 不是 JSON");
    }
    if (job.offline) {
      const result = await job.run(offlineContext(payload));
      print({ job: job.name, outcome: result.skipped ? "skipped" : result.outcome, reason: result.reason });
      return 0;
    }
    const result = await runJob(job, { db: adminDb(), run: null, host: job.host, payload });
    print(result);
    return result.outcome === "failed" ? 1 : 0;
  }
  return fail(USAGE);
}

function fail(message: string): number {
  console.error(message);
  return 2;
}

process.exitCode = await main(process.argv.slice(2));
// 连接池空闲 10 秒后自己关；这里直接结束，免得 systemd 单元多等。
process.exit();
