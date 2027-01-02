// 把开发用户的测试环境文件复制到任务工作树的 .env.local（计划 1.14）：按变量清单整份重写（不在旧文件上合并，
// 退役的变量也就去掉了），权限 600。拒绝复制最小真实链路、放行、迁移、订阅凭证和任何正式库的值。换了密钥后重新运行。
// 用法：node scripts/sync-env-local.mjs [--from <环境文件>] [--to <工作树目录>]
// 缺省从 ~/secrets/<项目名>.env.local 复制到当前目录。只打印变量名，从不打印值。
import { execFileSync } from "node:child_process";
import { chmodSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDotenv } from "../.ai/bin/dotenv.mjs";
import { ENV_MANIFEST } from "../src/lib/env/manifest.ts";

const REFUSED = [
  /^REAL_CHAIN_/,
  /^E3_LOGIN_/,
  /^VERCEL_AUTOMATION_BYPASS_SECRET$/,
  /^SCHEMA_DATABASE_URL$/,
  /^TEST_MIGRATOR_DATABASE_URL$/,
  /^CLAUDE_CODE_OAUTH_TOKEN$/,
];

/** 正式库的连接串：正式角色或正式业务 schema。 */
const productionDatabase = (value) => /^postgres(ql)?:\/\//.test(value) && (/^postgres(ql)?:\/\/prod_/.test(value) || value.includes("business_prod"));

// 和 .ai/bin/dotenv.mjs 同一条规则：按语句取原文（引号、多行原样保留）。
const STATEMENT = /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm;

export function selectEnv(text, manifest = ENV_MANIFEST) {
  const values = parseDotenv(text);
  const raw = new Map();
  const body = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  for (const match of body.matchAll(STATEMENT)) raw.set(match[1], match[0].trim());

  const wanted = new Map(manifest.filter((entry) => entry.targets.includes("local") && !entry.forbidden).map((entry) => [entry.name, entry]));
  const copied = [];
  const skipped = [];
  for (const [name, value] of values) {
    if (REFUSED.some((pattern) => pattern.test(name))) skipped.push({ name, reason: "按规定不进工作树" });
    else if (productionDatabase(value)) skipped.push({ name, reason: "像是正式库的连接串" });
    else if (!wanted.has(name)) skipped.push({ name, reason: "变量清单里本机不用" });
    else if (value !== "") copied.push(name);
  }
  // 按清单顺序写。
  const names = [...wanted.keys()].filter((name) => copied.includes(name));
  const output = `${["# 由 scripts/sync-env-local.mjs 生成，整份覆盖；要改请改来源文件后重跑。", ...names.map((name) => raw.get(name))].join("\n")}\n`;
  const check = parseDotenv(output);
  if (names.some((name) => check.get(name) !== values.get(name))) throw new Error("重写后的值和来源不一致，没有写入");
  return { text: output, copied: names, skipped };
}

const regularFile = (path) => {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
};

export function syncEnvLocal({ from, to }) {
  if (!regularFile(from)) throw new Error(`来源不是普通文件：${from}`);
  const target = join(to, ".env.local");
  try {
    if (!lstatSync(target).isFile()) throw new Error(".env.local 不是普通文件，没有覆盖");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  // 目标必须是一个把 .env.local 排除在 Git 之外的工作树。
  try {
    execFileSync("git", ["-C", to, "check-ignore", "-q", ".env.local"], { stdio: "ignore" });
  } catch {
    throw new Error("目标目录不是把 .env.local 排除在 Git 之外的工作树");
  }
  const result = selectEnv(readFileSync(from, "utf8"));
  const temporary = join(to, `.env.local.${process.pid}.tmp`);
  try {
    writeFileSync(temporary, result.text, { mode: 0o600, flag: "wx" });
    chmodSync(temporary, 0o600);
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
  return result;
}

/** 和 pool.sh 一样：按主检出的目录名找项目的环境文件。 */
function defaultSource(directory) {
  const common = execFileSync("git", ["-C", directory, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  const project = process.env.CEZAR_PROJECT_NAME || basename(dirname(common));
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(project)) throw new Error("认不出项目名：用 --from 指定环境文件");
  return join(homedir(), "secrets", `${project}.env.local`);
}

function main(argv) {
  const option = (name) => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const to = resolve(option("--to") ?? ".");
  const from = resolve(option("--from") ?? defaultSource(to));
  const { copied, skipped } = syncEnvLocal({ from, to });
  for (const { name, reason } of skipped) console.error(`没有复制 ${name}：${reason}`);
  console.log(`已写 ${join(to, ".env.local")}（权限 600，${copied.length} 个变量）`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "出错了");
    process.exitCode = 1;
  }
}
