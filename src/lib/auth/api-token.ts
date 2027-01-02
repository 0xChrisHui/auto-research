// /api/v1 的令牌鉴权（计划 3.4“令牌请求的运行编号”“鉴权结果”）：access 板块在建请求上下文之前调它。
// 库里只存哈希。按哈希找行只经迁移里的窄策略（app.token_lookup，只给 web 角色），普通查询仍按运行编号限域。
import { createHash } from "node:crypto";
import type { Db } from "../db/types.ts";
import { fixturesOpen, type EnvLike } from "../runtime/environment.ts";

export type TokenScope = "read" | "write" | "ingest";

export type ApiToken = {
  id: string;
  scope: TokenScope;
  /** 夹具运行编号；真实令牌是 null。 */
  run: string | null;
  revoked: boolean;
  /** 那个运行的状态；真实令牌、没登记过的运行是 null。 */
  runStatus: "active" | "cleaning" | "cleaned" | null;
};

export type TokenAuth =
  | { ok: true; tokenId: string; scope: TokenScope; run: string | null }
  | { ok: false; error: "invalid_token" | "token_revoked" | "run_closed" };

export const hashApiToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** db 要是 web 角色的连接。查不到返回 null。 */
export async function lookupApiToken(db: Db, hash: string): Promise<ApiToken | null> {
  return db.tx(null, async (t) => {
    await t.query("select set_config('app.token_lookup', $1, true)", [hash]);
    const row = await t.one<{ id: string; scope: TokenScope; revoked_at: string | null; fixture_run: string | null }>(
      "select id, scope, revoked_at, fixture_run from api_tokens where token_hash = $1",
      [hash],
    );
    if (!row) return null;
    let runStatus: ApiToken["runStatus"] = null;
    if (row.fixture_run !== null) {
      await t.query("select set_config('app.fixture_run', $1, true)", [row.fixture_run]);
      const run = await t.one<{ status: NonNullable<ApiToken["runStatus"]> }>("select status from fixture_runs where run = $1", [row.fixture_run]);
      runStatus = run?.status ?? null;
    }
    return { id: row.id, scope: row.scope, run: row.fixture_run, revoked: row.revoked_at !== null, runStatus };
  });
}

/** 三种拒绝都回 401，在建上下文之前：零写入、零适配器调用。范围够不够由调用方按接口判断。 */
export async function authenticateApiToken(db: Db, token: string, env: EnvLike = process.env): Promise<TokenAuth> {
  const found = token === "" ? null : await lookupApiToken(db, hashApiToken(token));
  if (!found) return { ok: false, error: "invalid_token" };
  if (found.revoked) return { ok: false, error: "token_revoked" };
  // 带运行编号的令牌只在开着夹具的部署上、运行还在进行时有效。
  if (found.run !== null && (!fixturesOpen(env, await db.schema()) || (found.runStatus !== null && found.runStatus !== "active"))) {
    return { ok: false, error: "run_closed" };
  }
  return { ok: true, tokenId: found.id, scope: found.scope, run: found.run };
}
