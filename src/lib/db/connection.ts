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
  return value;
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
