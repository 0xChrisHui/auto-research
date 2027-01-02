// pnpm manual-ticket：F2 时在使用者电脑上签发、列出和清理人工验收运行（计划 3.5，CR-001）。
//   issue --target <地址> [--run <编号>] --open   签发并直接在浏览器打开；只打印运行编号，入场码不进输出
//   list                                          未清理的人工验收运行
//   cleanup <编号> | cleanup --expired             清理
// 写库前先核对本机环境，对不上就停下。连的是 .env.local 里的测试库。
import { execFileSync, spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { cleanupRun } from "../src/lib/fixtures/cleanup.ts";
import { issueTicket, listManualRuns, reclaimExpired } from "../src/lib/fixtures/manual.ts";
import { createDatabase } from "../src/lib/db/database.ts";
import type { Db } from "../src/lib/db/types.ts";
import { boardCleaners } from "../src/lib/registry/fixtures.ts";
import type { EnvLike } from "../src/lib/runtime/environment.ts";

const USAGE = "用法：pnpm manual-ticket issue --target <地址> [--run <编号>] --open | list | cleanup <编号> | cleanup --expired";

export class Refused extends Error {}

/** 写库前核对：本机开发环境、Mock 适配器、测试库的 web 角色、不是正式 schema、登记表在。 */
export async function preflight(db: Db, env: EnvLike): Promise<void> {
  if (env.VERCEL_ENV && env.VERCEL_ENV !== "development") throw new Refused("只能在本机开发环境运行（现在设着 VERCEL_ENV）");
  if (env.NODE_ENV === "production") throw new Refused("只能在本机开发环境运行（现在 NODE_ENV=production）");
  if ((env.ADAPTER_MODE ?? "mock") !== "mock") throw new Refused("ADAPTER_MODE 要是 mock");
  const row = await db.tx(null, (t) =>
    t.one<{ role: string; schema: string; table: string | null }>(
      "select current_user as role, current_schema() as schema, to_regclass('fixture_runs')::text as table",
    ),
  );
  if (row?.role !== "test_web") throw new Refused("当前数据库角色不是测试库的 web 角色（test_web）");
  if (row.schema === "business_prod") throw new Refused("业务 schema 是 business_prod，拒绝写入");
  if (!row.table) throw new Refused("这个库里没有 fixture_runs 表：先在测试库跑过迁移");
}

/** 链接只能指向 https 站点或本机。 */
export function entryUrl(target: string, path: string): string {
  const base = new URL(target);
  const loopback = base.hostname === "localhost" || base.hostname === "127.0.0.1";
  if (base.protocol !== "https:" && !(base.protocol === "http:" && loopback)) throw new Refused("--target 要是 https 地址（本机可以 http）");
  return new URL(path, base.origin).toString();
}

const currentCommit = (): string | undefined => {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
};

// Windows 上不经 cmd，免得它解释网址里的字符。
export function openCommand(platform: NodeJS.Platform, url: string): [string, string[]] {
  if (platform === "darwin") return ["open", [url]];
  if (platform === "win32") return ["rundll32", ["url.dll,FileProtocolHandler", url]];
  return ["xdg-open", [url]];
}

function openInBrowser(url: string): Promise<void> {
  const [command, args] = openCommand(process.platform, url);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.once("error", () => reject(new Refused("打不开浏览器。入场码 30 分钟后自动失效；这个运行可以用 cleanup 清掉。")));
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

const option = (args: string[], name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

export type Deps = { db: Db; env: EnvLike; print: (line: string) => void; open: (url: string) => Promise<void> };

export async function run(args: string[], deps: Deps): Promise<number> {
  const [command, first] = args;
  const { db, print } = deps;
  if (command === "issue") {
    const target = option(args, "--target");
    if (!target || !args.includes("--open")) {
      print(USAGE);
      return 2;
    }
    entryUrl(target, "/login");
    await preflight(db, deps.env);
    const ticket = await issueTicket(db, { purpose: "f2", run: option(args, "--run"), commit: currentCommit() }, { cleaners: boardCleaners() });
    print(`运行编号：${ticket.run}（入场链接 30 分钟内有效，只能用一次）`);
    await deps.open(entryUrl(target, ticket.url));
    return 0;
  }
  if (command === "list") {
    await preflight(db, deps.env);
    const runs = (await listManualRuns(db)).filter((entry) => entry.kind === "f2");
    if (runs.length === 0) print("没有未清理的人工验收运行。");
    for (const entry of runs) print(`${entry.run}  签发 ${entry.issuedAt}  ${entry.status === "cleaning" ? "清理中" : "未清理"}`);
    return 0;
  }
  if (command === "cleanup" && first === "--expired") {
    await preflight(db, deps.env);
    let total = 0;
    for (;;) {
      const cleaned = await reclaimExpired(db, new Date(), boardCleaners());
      total += cleaned.length;
      cleaned.forEach((entry) => print(`已清理 ${entry}`));
      if (cleaned.length === 0) break;
    }
    print(`过期运行清理完：${total} 个。`);
    return 0;
  }
  if (command === "cleanup" && first) {
    await preflight(db, deps.env);
    // 只清人工入口签发的运行，别的编号不碰。
    const known = (await listManualRuns(db)).some((entry) => entry.run === first);
    if (!known) {
      print(`没有未清理的人工验收运行 ${first}。`);
      return 1;
    }
    await cleanupRun(first, boardCleaners(), db);
    print(`已清理 ${first}`);
    return 0;
  }
  print(USAGE);
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = createDatabase("web");
  try {
    process.exitCode = await run(process.argv.slice(2), { db, env: process.env, print: (line) => console.log(line), open: openInBrowser });
  } catch (error) {
    // 错误信息只来自我们自己的话；数据库错误原文不打印。
    console.error(error instanceof Refused || (error as Error).constructor.name === "ManualRunError" ? (error as Error).message : "出错了，没有完成。");
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
