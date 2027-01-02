// D1 数据库探测（计划 3.1 第 10 项、“到 D1 才做”第 21 步；NP-01～NP-07、RK-015）。两种跑法，看手上有什么：
// - 本机、开发用户：用测试库连接串只读检查扩展装在哪个 schema、版本，业务角色能不能直接用 halfvec 和 pg_trgm，
//   中文能不能抽出三元组。每条检查在只读事务里做完就回滚。
// - e2e 工作流的 integration 部署（只给 BASE_URL 和放行密钥，没有连接串）：问部署自己的深查接口，业务表读得到、写得进才回 ok。
// 用法：node scripts/d1-probe.mjs schema [--env-file <文件>]。只打印结论，不打印连接串、地址和密钥。
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { parseDotenv } from "../.ai/bin/dotenv.mjs";
import { connectionString, DatabaseConfigError } from "../src/lib/db/connection.ts";

const EXTENSIONS = { vector: "0.8.7", pg_trgm: "1.6" };

/** query(sql) 返回行数组；每次调用是一个独立的只读事务。 */
export async function probeSchema(query) {
  const results = [];
  const add = (level, text) => results.push({ level, text });
  const check = async (title, work) => {
    try {
      await work();
    } catch (error) {
      add("不通过", `${title}：查询失败（${error?.code ?? error?.name ?? "未知"}）`);
    }
  };

  const [who] = await query("select current_user as role, current_schema() as schema, current_setting('server_version') as version");
  if (!who.schema || who.schema === "business_prod") {
    add("不通过", who.schema ? "连的是正式库的业务 schema，不继续查" : "这个角色的 search_path 里没有业务 schema");
    return results;
  }
  add("通过", `角色 ${who.role}，业务 schema ${who.schema}，PostgreSQL ${who.version}`);

  await check("扩展", async () => {
    const rows = await query(
      "select e.extname as name, e.extversion as version, n.nspname as schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname in ('vector', 'pg_trgm')",
    );
    for (const [name, expected] of Object.entries(EXTENSIONS)) {
      const found = rows.find((row) => row.name === name);
      if (!found) add("不通过", `扩展 ${name} 没装（NP-04～NP-06：由项目所有者角色装进 ${who.schema}）`);
      else if (found.schema !== who.schema) add("不通过", `扩展 ${name} 装在 ${found.schema}，要装在 ${who.schema}（NP-06）`);
      else add(found.version === expected ? "通过" : "注意", `扩展 ${name} ${found.version} 在 ${found.schema}${found.version === expected ? "" : `（预期 ${expected}）`}`);
    }
  });
  await check("向量类型", async () => {
    await query("select '[1,0,0]'::halfvec(3) <=> '[0,1,0]'::halfvec(3) as distance");
    add("通过", "业务角色能直接用 halfvec 和 <=>");
  });
  await check("三元组", async () => {
    await query("select similarity('abc', 'abd') as score");
    const [row] = await query("select cardinality(show_trgm('前端审美')) as count");
    if (Number(row.count) > 0) add("通过", `中文能抽出三元组（${row.count} 个，NP-07）`);
    else add("注意", "中文抽不出三元组：中日韩关键词检索改用 ILIKE 顺序扫描（NP-07）");
  });
  await check("排序规则", async () => {
    const [row] = await query("select datcollate as collate, datctype as ctype from pg_database where datname = current_database()");
    add("通过", `排序规则 ${row.collate}，字符分类 ${row.ctype}`);
  });
  await check("业务表", async () => {
    const [row] = await query("select count(*)::int as count from pg_tables where schemaname = current_schema()");
    add(Number(row.count) > 0 ? "通过" : "注意", Number(row.count) > 0 ? `业务表 ${row.count} 张` : "还没有业务表：迁移跑完后再查一次");
  });
  return results;
}

/**
 * 对一个部署做深查。放行头只经 HTTPS 发给 BASE_URL 本身，不跟跳转。
 * @param {string} baseUrl
 * @param {{ bypass?: string, fetcher?: typeof fetch }} [options]
 */
export async function probeDeployment(baseUrl, { bypass, fetcher = fetch } = {}) {
  const fail = (text) => [{ level: "不通过", text }];
  let target;
  try {
    target = new URL("/api/health?deep=1", baseUrl);
  } catch {
    return fail("BASE_URL 不是合法地址");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname);
  if (target.protocol !== "https:" && !loopback) return fail("BASE_URL 要用 HTTPS（只有本机地址可以用 HTTP）");
  let response;
  try {
    response = await fetcher(target.href, {
      headers: bypass && !loopback ? { "x-vercel-protection-bypass": bypass } : {},
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return fail("部署连不上");
  }
  const body = await response.json().catch(() => null);
  if (response.status === 200 && body?.status === "ok") return [{ level: "通过", text: `部署的数据库深查 ok（schema 模式 ${body.previewSchemaMode}）` }];
  if (typeof body?.status === "string") return fail(`部署的数据库深查是 ${body.status}`);
  if (response.status === 404) return fail("这个部署没开深查（Preview 变量 HEALTH_DEEP_ENABLED=1）");
  if ([301, 302, 303, 307, 308, 401, 403].includes(response.status)) return fail(`被部署保护挡住（HTTP ${response.status}）：检查放行密钥`);
  return fail(`深查接口返回 HTTP ${response.status}`);
}

async function probeRole(role, env) {
  const client = new pg.Client({ connectionString: connectionString(env, role), connectionTimeoutMillis: 15_000, statement_timeout: 15_000 });
  await client.connect();
  try {
    return await probeSchema(async (sql) => {
      await client.query("begin read only");
      try {
        return (await client.query(sql)).rows;
      } finally {
        await client.query("rollback");
      }
    });
  } finally {
    await client.end();
  }
}

async function main(argv) {
  if (argv[0] !== "schema") throw new Error("用法：node scripts/d1-probe.mjs schema [--env-file <文件>]");
  const at = argv.indexOf("--env-file");
  if (at < 0 && process.env.BASE_URL) {
    const results = await probeDeployment(process.env.BASE_URL, { bypass: process.env.VERCEL_AUTOMATION_BYPASS_SECRET });
    for (const { level, text } of results) console.log(`[部署] ${level}  ${text}`);
    process.exitCode = results.some((line) => line.level === "不通过") ? 1 : 0;
    return;
  }
  const file = at >= 0 ? argv[at + 1] : existsSync(".env.local") ? ".env.local" : undefined;
  const env = file ? { ...Object.fromEntries(parseDotenv(readFileSync(file, "utf8"))) } : { ...process.env };
  // 槽位模式只给 PR 预览用，探测查的是共享测试库本身。
  delete env.PREVIEW_SCHEMA_MODE;

  const roles = [
    ["web", "DATABASE_URL"],
    ["worker", "WORKER_DATABASE_URL"],
  ].filter(([, name]) => env[name]);
  if (roles.length === 0) throw new Error("没有 DATABASE_URL 或 WORKER_DATABASE_URL");
  let failed = false;
  for (const [role] of roles) {
    for (const { level, text } of await probeRole(role, env)) {
      console.log(`[${role}] ${level}  ${text}`);
      if (level === "不通过") failed = true;
    }
  }
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((error) => {
    // 连接错误的原文可能带主机名，只打印类型。
    console.error(error instanceof DatabaseConfigError || error.message.startsWith("用法") || error.message.startsWith("没有") ? error.message : `出错：${error.code ?? error.name}`);
    process.exitCode = 1;
  });
}
