import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabase, type TestDatabase } from "./database.ts";

// 迁移在真实的 Postgres 引擎上建得起来，行级策略按运行编号限域（计划 3.3）。

let db: TestDatabase;
beforeAll(async () => {
  db = await testDatabase();
});
afterAll(() => db.close());

describe("迁移和行级策略", () => {
  it("事务只看得到、只写得进本运行编号的行", async () => {
    await db.web.tx("run-a", (t) => t.insert("topics", { name: "运行 A 的课题", fixture_run: "run-a" }));
    await db.web.tx(null, (t) => t.insert("topics", { name: "真实课题" }));
    const names = (run: string | null) => db.worker.tx(run, async (t) => (await t.query<{ name: string }>("select name from topics")).map((row) => row.name));
    expect(await names("run-a")).toEqual(["运行 A 的课题"]);
    expect(await names("run-b")).toEqual([]);
    expect(await names(null)).toEqual(["真实课题"]);
    await expect(db.web.tx("run-a", (t) => t.insert("topics", { name: "越界", fixture_run: "run-b" }))).rejects.toThrow(/row-level security/);
  });

  it("网页角色删不掉真实的运行记录和上传", async () => {
    await db.web.tx(null, (t) => t.insert("runs", { job: "real" }));
    expect(await db.web.tx(null, (t) => t.exec("delete from runs"))).toBe(0);
  });
});
