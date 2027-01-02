import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContext } from "../runtime/context.ts";
import { testDatabase, type TestDatabase } from "../testing/database.ts";
import { recordRelease } from "./record.ts";
import { missingColumns, requiredColumns } from "./schema-check.ts";

// 版本切换（计划 1.16、3.1 第 9 项）：需要的表列都在才算迁移成功；判断写进 releases，同一提交只切换一次。

let db: TestDatabase;
beforeAll(async () => {
  db = await testDatabase();
});
afterAll(() => db.close());

const types = readFileSync(new URL("../database.types.ts", import.meta.url), "utf8");
const commit = (digit: string) => digit.repeat(40);

describe("版本切换", () => {
  it("类型文件里的表和列在跑过迁移的库里都有；缺一列就认出来", async () => {
    const required = requiredColumns(types);
    expect(required.size).toBeGreaterThan(25);
    expect(required.get("releases")).toContain("commit_sha");
    expect(await db.worker.tx(null, (t) => missingColumns(t, required))).toEqual([]);
    const next = new Map([...required, ["items", [...required.get("items")!, "added_later"]]]);
    expect(await db.worker.tx(null, (t) => missingColumns(t, next))).toEqual(["items.added_later"]);
  });

  it("没过不切换并提醒；切换过的提交再记是“已经是当前版本”；回退单独记", async () => {
    const context = await createContext({ run: null, db: db.worker, env: {} });
    const record = (digit: string, migrationOk = true, smokeOk = true, rollback = false) =>
      recordRelease(context, { commit: commit(digit), migrationOk, smokeOk, rollback }).then((result) => result.status);
    expect(await record("a")).toBe("switched");
    expect(await record("b", false)).toBe("kept_migration");
    expect(await record("b", true, false)).toBe("kept_smoke");
    expect(await record("b")).toBe("switched");
    expect(await record("b")).toBe("already_current");
    expect(await record("a", true, true, true)).toBe("rolled_back");
    expect(await record("a")).toBe("already_current");
    const alerts = await db.admin<{ title: string }>("select title from business_test.alerts order by seq");
    expect(alerts.map((alert) => alert.title)).toEqual(["迁移没成功，保持旧版本", "冒烟没过，保持旧版本"]);
  });
});
