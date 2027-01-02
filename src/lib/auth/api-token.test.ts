// 令牌查找（计划 3.4“鉴权结果”、E2 的五种合成令牌）：进程内 Postgres，真实迁移里的行级策略。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabase, type TestDatabase } from "../testing/database.ts";
import { authenticateApiToken, hashApiToken, lookupApiToken } from "./api-token.ts";

const OPEN = { VERCEL_ENV: "preview", E2E_FIXTURES_ENABLED: "1", E2E_FIXTURE_TOKEN: "fixture-token-for-test" };

let db: TestDatabase;
beforeAll(async () => {
  db = await testDatabase();
  await db.admin(
    "insert into business_test.fixture_runs (run, fixture_run, status) values ('run-a', 'run-a', 'active'), ('run-b', 'run-b', 'cleaning')",
  );
  const tokens: [string, string | null, boolean][] = [
    ["ar_token_a", "run-a", false],
    ["ar_token_b", "run-b", false],
    ["ar_token_real", null, false],
    ["ar_token_revoked", null, true],
  ];
  for (const [token, run, revoked] of tokens) {
    await db.admin(
      "insert into business_test.api_tokens (token_hash, prefix, scope, name, fixture_run, revoked_at) values ($1, $2, 'read', $2, $3, case when $4 then now() end)",
      [hashApiToken(token), token.slice(0, 8), run, revoked],
    );
  }
});
afterAll(() => db.close());

describe("API 令牌查找", () => {
  it("五种合成令牌各查一次：有效的带出范围和运行编号，其余按原因拒绝", async () => {
    expect(await authenticateApiToken(db.web, "ar_token_a", OPEN)).toMatchObject({ ok: true, scope: "read", run: "run-a" });
    expect(await authenticateApiToken(db.web, "ar_token_real", OPEN)).toMatchObject({ ok: true, run: null });
    expect(await authenticateApiToken(db.web, "ar_token_b", OPEN)).toEqual({ ok: false, error: "run_closed" });
    expect(await authenticateApiToken(db.web, "ar_token_revoked", OPEN)).toEqual({ ok: false, error: "token_revoked" });
    expect(await authenticateApiToken(db.web, "ar_token_missing", OPEN)).toEqual({ ok: false, error: "invalid_token" });
    expect(await authenticateApiToken(db.web, "", OPEN)).toEqual({ ok: false, error: "invalid_token" });
    expect(await lookupApiToken(db.web, hashApiToken("ar_token_b"))).toMatchObject({ run: "run-b", revoked: false, runStatus: "cleaning" });
  });

  it("不开夹具的部署不认带运行编号的令牌，真实令牌照常", async () => {
    for (const env of [{ VERCEL_ENV: "production" }, { VERCEL_ENV: "preview", E2E_FIXTURES_ENABLED: "0" }, {}]) {
      expect(await authenticateApiToken(db.web, "ar_token_a", env)).toEqual({ ok: false, error: "run_closed" });
      expect(await authenticateApiToken(db.web, "ar_token_real", env)).toMatchObject({ ok: true });
    }
  });

  it("按哈希查只给 web 角色；不带哈希的普通查询仍按运行编号限域", async () => {
    await expect(lookupApiToken(db.worker, hashApiToken("ar_token_a"))).rejects.toThrow(/permission denied/);
    const plain = await db.web.tx(null, (t) => t.query<{ prefix: string }>("select prefix from api_tokens order by prefix"));
    expect(plain.map((row) => row.prefix)).toEqual(["ar_token", "ar_token"]);
    const scoped = await db.web.tx("run-a", (t) => t.query<{ fixture_run: string }>("select fixture_run from api_tokens"));
    expect(scoped.map((row) => row.fixture_run)).toEqual(["run-a"]);
  });
});
