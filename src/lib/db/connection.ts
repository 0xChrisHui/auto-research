// 选哪条连接串、这条事务用哪个 schema（附录 B.4 预览槽位的应用侧规则）。纯函数，方便离线测。
import type { EnvLike } from "../runtime/environment.ts";

export type DbRole = "web" | "worker";

const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

/** 开了预览槽位、且不是 integration 部署（它连共享测试库）。 */
export function slotMode(env: EnvLike): boolean {
  return env.PREVIEW_SCHEMA_MODE === "slots" && env.VERCEL_GIT_COMMIT_REF !== "integration";
}

/** 槽位模式下两种角色都只有 preview_web 的连接串：PR 预览里没有共享测试库的凭据。 */
export function connectionString(env: EnvLike, role: DbRole): string {
  const name = slotMode(env) ? "PREVIEW_SLOT_DATABASE_URL" : role === "web" ? "DATABASE_URL" : "WORKER_DATABASE_URL";
  const value = (env[name] ?? "").trim();
  if (value === "") throw new DatabaseConfigError(`缺 ${name}`);
  assertTls(name, value);
  return value;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", ""]);
const VERIFIED_SSL = new Set(["require", "verify-ca", "verify-full"]);

/**
 * 远程库必须走校验证书的 TLS（NP-02）：node-postgres 把 require 当 verify-full；disable、prefer、no-verify
 * 和 uselibpqcompat 都会放松校验。本机回环地址不要求。错误里不带连接串。
 */
function assertTls(name: string, value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new DatabaseConfigError(`${name} 不是连接串`);
  }
  if (LOOPBACK.has(url.hostname)) return;
  const modes = url.searchParams.getAll("sslmode");
  if (modes.length !== 1 || !VERIFIED_SSL.has(modes[0]!) || url.searchParams.has("uselibpqcompat")) {
    throw new DatabaseConfigError(`${name} 要带 sslmode=verify-full（或 require），不能关闭证书校验`);
  }
}

/** 应用不写死 schema 名：缺省用角色自己的 search_path，只有显式给了 DB_SCHEMA 才覆盖。 */
export function schemaOverride(env: EnvLike): string | null {
  const name = (env.DB_SCHEMA ?? "").trim();
  if (name === "") return null;
  if (!IDENTIFIER.test(name)) throw new DatabaseConfigError("DB_SCHEMA 只能是小写标识符");
  return name;
}

export function isIdentifier(value: string): boolean {
  return IDENTIFIER.test(value);
}

export class DatabaseConfigError extends Error {}
