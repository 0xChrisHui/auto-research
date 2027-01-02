// pnpm runner tick --host server|local；pnpm runner run <任务> [--payload <JSON>] [--service <服务>]（计划 3.1 第 2、8 项）。
// smoke、release-record 给服务器的更新脚本用（ops/systemd/switch-release.sh）。
import { existsSync, readFileSync } from "node:fs";
import { adminDb } from "../db/admin.ts";
import { assertStartupEnv } from "../env/startup.ts";
import type { HostKind, JobContext } from "../contracts/context.ts";
import { findJob, registry } from "../registry/index.ts";
import { recordRelease } from "../release/record.ts";
import { missingColumns, requiredColumns } from "../release/schema-check.ts";
import { createContext } from "../runtime/context.ts";
import { runJob, type RunOutcome } from "./run-job.ts";
import { tick } from "./tick.ts";

const USAGE =
  "用法：pnpm runner tick --host server|local\n      pnpm runner run <任务名> [--payload '<JSON>'] [--service <服务>]\n      pnpm runner smoke\n      pnpm runner release-record --commit <提交号> --migration ok|no --smoke ok|no [--rollback]";

/** 冒烟：登记能装起来、库连得上、这个版本要的表和列都在。退出码 3 表示需要的迁移还没成功。 */
async function smoke(): Promise<number> {
  registry();
  const types = readFileSync(new URL("../database.types.ts", import.meta.url), "utf8");
  const missing = await adminDb().tx(null, (t) => missingColumns(t, requiredColumns(types)));
  if (missing.length > 0) {
    console.error(`库里缺：${missing.slice(0, 5).join("、")}${missing.length > 5 ? " 等" : ""}`);
    return 3;
  }
  console.error("冒烟通过");
  return 0;
}

/** 记一次版本切换；标准输出只有结果词，给脚本判断。 */
async function releaseRecord(args: string[]): Promise<number> {
  const commit = option(args, "--commit") ?? "";
  const migration = option(args, "--migration");
  const smokeResult = option(args, "--smoke");
  if (!/^[0-9a-f]{40}$/.test(commit) || !["ok", "no"].includes(migration ?? "") || !["ok", "no"].includes(smokeResult ?? "")) {
    return fail(USAGE);
  }
  const context = await createContext({ run: null, db: adminDb() });
  const { status, reason } = await recordRelease(context, {
    commit,
    migrationOk: migration === "ok",
    smokeOk: smokeResult === "ok",
    rollback: args.includes("--rollback"),
  });
  console.error(reason);
  console.log(status);
  return 0;
}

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
  // 和网页用同一套启动校验（计划 1.10、CR-002）：例如 CLAUDE_BACKEND 拼错就停下，不能悄悄改走付费的 API。
  try {
    assertStartupEnv(process.env);
  } catch (error) {
    return fail((error as Error).message);
  }
  const [command, name] = args;
  if (command === "smoke") return smoke();
  if (command === "release-record") return releaseRecord(args);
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
    // --service <名> 是 foundation.adapter-smoke 的简写。
    const service = option(args, "--service");
    if (service) payload = { ...(payload as object | undefined), service };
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
