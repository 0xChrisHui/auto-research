import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureRun, writeSetting } from "../fixtures/runs.ts";
import { createContext, type BuiltContext } from "../runtime/context.ts";
import { testDatabase, type TestDatabase } from "../testing/database.ts";
import { runClaudeTasks } from "./tasks.ts";

// 批次找回和通道交接（计划 1.17"切换通道"、3.4 操作键）。

let db: TestDatabase;
beforeAll(async () => {
  db = await testDatabase();
});
afterAll(() => db.close());

const schema = { type: "object", properties: { relevant: { type: "boolean" } }, required: ["relevant"] };

async function setup(run: string, titles: string[]): Promise<string[]> {
  return db.web.tx(run, async (t) => {
    await ensureRun(t, run);
    await writeSetting(t, run, "mocks.claude", { "assess.triage": { default: { output: { relevant: true } } } });
    const ids: string[] = [];
    for (const title of titles) ids.push((await t.insert("items", { title, body: `${title}的正文`, fixture_run: run }))!.id);
    return ids;
  });
}

const context = (run: string): Promise<BuiltContext> => createContext({ run, db: db.worker, forceMock: true, env: {} });

const calls = async (run: string, operation: string) =>
  (await db.admin("select 1 from business_test.mock_records where fixture_run = $1 and operation = $2", [run, operation])).length;

describe("批次找回", () => {
  it("有意图、没批次号，对方那里一个都没有：重提", async () => {
    const itemIds = await setup("b1", ["甲"]);
    await runClaudeTasks(await context("b1"), { kind: "assess.triage", itemIds, schema, backend: "api", simulate: "lose-batch-id" });
    expect(await db.admin("select status, batch_id from business_test.batches where fixture_run = 'b1'")).toEqual([{ status: "intent", batch_id: null }]);

    const next = await context("b1");
    next.adapters.claude.listBatches = async () => [];
    const results = await runClaudeTasks(next, { kind: "assess.triage", itemIds, schema, backend: "api" });
    // 模拟批次即刻结束：重提的批次同一轮就收回来了。
    expect(results).toMatchObject([{ ok: true, status: "done" }]);
    expect(await db.admin("select status from business_test.batches where fixture_run = 'b1'")).toEqual([{ status: "collected" }]);
    expect(await calls("b1", "batches.create")).toBe(2);
    expect(next.notes()).toContain("批次已重提");
  });
});

describe("通道交接", () => {
  it("API 批次还在途时切到订阅：不给订阅通道派任务；收完以后才交过去，同一条不做两遍", async () => {
    const [first] = await setup("b2", ["乙"]);
    await runClaudeTasks(await context("b2"), { kind: "assess.triage", itemIds: [first!], schema, backend: "api" });

    const [second] = await setup("b2", ["丙"]);
    const waiting = await context("b2");
    const real = waiting.adapters.claude.retrieveBatch.bind(waiting.adapters.claude);
    waiting.adapters.claude.retrieveBatch = async (id) => ({ ...(await real(id)), ended: false });
    const during = await runClaudeTasks(waiting, { kind: "assess.triage", itemIds: [first!, second!], schema, backend: "subscription" });
    expect(during.map((result) => result.ok)).toEqual([false, false]);
    expect(await calls("b2", "bridge.run")).toBe(0);
    expect(waiting.notes()).toContain("等旧通道的任务结束后再换通道");

    const after = await runClaudeTasks(await context("b2"), { kind: "assess.triage", itemIds: [first!, second!], schema, backend: "subscription" });
    expect(after.map((result) => [result.ok, result.status])).toEqual([
      [true, "done"],
      [true, "done"],
    ]);
    expect(await calls("b2", "bridge.run")).toBe(1);
    expect(await db.admin("select item_id, channel from business_test.claude_tasks where fixture_run = 'b2' order by seq")).toEqual([
      { item_id: first, channel: "api" },
      { item_id: second, channel: "subscription" },
    ]);
  });
});
