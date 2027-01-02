import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabase, type TestDatabase } from "../testing/database.ts";
import { cleanupRun } from "./cleanup.ts";
import { ensureRun, RunClosedError } from "./runs.ts";

// 清理一个运行编号（计划 3.5 S-02）：只删本运行的行，可重复调用，清完不再接收新数据。

let db: TestDatabase;
beforeAll(async () => {
  db = await testDatabase();
});
afterAll(() => db.close());

async function seed(run: string) {
  await db.web.tx(run, async (t) => {
    await ensureRun(t, run);
    const topic = await t.insert("topics", { name: run, fixture_run: run });
    const item = await t.insert("items", { title: run, fixture_run: run });
    await t.insert("item_topics", { item_id: item!.id, topic_id: topic!.id, fixture_run: run });
    const upload = await t.insert("uploads", { filename: "f", content_type: "image/png", size: 1, fixture_run: run });
    await t.insert("upload_parts", { upload_id: upload!.id, n: 0, data: Buffer.from("x") as unknown as string, size: 1, sha256: "s", fixture_run: run });
  });
}

const count = async (run: string) => {
  const rows = await db.admin<{ n: number }>(
    "select (select count(*) from business_test.topics where fixture_run = $1)::int + (select count(*) from business_test.items where fixture_run = $1)::int + " +
      "(select count(*) from business_test.upload_parts where fixture_run = $1)::int as n",
    [run],
  );
  return rows[0]!.n;
};

describe("按运行编号清理", () => {
  it("只删本运行，可重复调用，留一行审计记录，之后拒绝新数据", async () => {
    await seed("clean-a");
    await seed("clean-b");
    const first = await cleanupRun("clean-a", [], db.web);
    expect(first.deleted).toMatchObject({ topics: 1, items: 1 });
    expect(await count("clean-a")).toBe(0);
    expect(await count("clean-b")).toBe(3);
    await cleanupRun("clean-a", [], db.web);
    expect(await db.admin("select status from business_test.fixture_runs where run = 'clean-a'")).toEqual([{ status: "cleaned" }]);
    await expect(db.web.tx("clean-a", (t) => ensureRun(t, "clean-a"))).rejects.toThrow(RunClosedError);
  });

  it("没见过的编号：0 行、不报错", async () => {
    expect(await cleanupRun("never-seen", [], db.web)).toEqual({ run: "never-seen", status: "cleaned", deleted: {} });
  });
});
