import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobDefinition } from "../contracts/registry.ts";
import { scoped } from "../db/scope.ts";
import { claimFetchRequest, finishFetchRequest } from "../queue/consume.ts";
import { enqueueFetchRequest } from "../queue/enqueue.ts";
import { testDatabase, type TestDatabase } from "../testing/database.ts";
import { runJob } from "./run-job.ts";
import { due } from "./tick.ts";

// 租约和调用标识（计划 3.5"跑一次"）：并发只有一个领到；被中途结束、租约过期后接着跑，做完的不重复。

let db: TestDatabase;
beforeAll(async () => {
  db = await testDatabase();
});
afterAll(() => db.close());

const options = (run: string, invocationId?: string) => ({ db: db.worker, run, host: "server" as const, forceMock: true, env: {}, invocationId });

/** 一次处理一条样板投喂；hangAfter 条之后卡住不返回，相当于函数被平台结束。 */
const consumer = (handled: string[], hangAfter = Number.POSITIVE_INFINITY): JobDefinition => ({
  name: "test.consume",
  host: "server",
  async run(context) {
    for (let count = 0; ; count += 1) {
      const owner = `${context.invocationId}-${hangAfter}`;
      const request = await context.db.tx((t) => claimFetchRequest(t, ["sample"], owner, context.now()));
      if (!request) return { outcome: "done", reason: `处理 ${count} 条` };
      if (count === hangAfter) await new Promise(() => {});
      handled.push(request.url!);
      await context.db.tx((t) => finishFetchRequest(t, request.id, owner, { status: "done" }, context.now()));
    }
  },
});

const feed = async (run: string, count: number) => {
  for (let i = 0; i < count; i += 1) await enqueueFetchRequest(scoped(db.web, run), { kind: "sample", url: `https://example.com/${run}/${i}` });
};

describe("运行器的租约", () => {
  it("同一任务并发只有一个领到", async () => {
    await feed("r1", 2);
    const handled: string[] = [];
    const results = await Promise.all([runJob(consumer(handled), options("r1")), runJob(consumer(handled), options("r1"))]);
    expect(results.map((result) => result.outcome).sort()).toEqual(["busy", "done"]);
    expect(handled).toHaveLength(2);
  });

  it("中途被结束：租约在时回“正在跑”，过期后同一调用标识接着跑，已处理的不重复", async () => {
    await feed("r2", 3);
    const handled: string[] = [];
    void runJob(consumer(handled, 1), options("r2", "call-1"));
    await expect.poll(async () => handled.length, { timeout: 10_000 }).toBe(1);
    await expect.poll(async () => (await db.admin("select 1 from business_test.fetch_requests where fixture_run = 'r2' and claimed_by is not null")).length).toBe(1);
    expect(await runJob(consumer(handled), options("r2", "call-1"))).toMatchObject({ outcome: "busy", reason: "正在跑" });
    expect(await runJob(consumer(handled), options("r2", "call-2"))).toMatchObject({ outcome: "busy" });

    // 时间过去：任务租约和条目租约都到期。
    await db.admin("update business_test.job_state set lease_until = now() - interval '1 second' where fixture_run = 'r2'");
    await db.admin("update business_test.fetch_requests set claimed_until = now() - interval '1 second' where fixture_run = 'r2' and status = 'queued'");
    const resumed = await runJob(consumer(handled), options("r2", "call-1"));
    expect(resumed).toMatchObject({ outcome: "done", reason: "处理 2 条" });
    expect(new Set(handled).size).toBe(3);
    expect(handled).toHaveLength(3);
    // 做完以后同一调用标识返回原结果，不开新一轮。
    const again = await runJob(consumer(handled), options("r2", "call-1"));
    expect(again).toMatchObject({ outcome: "done", runId: resumed.runId });
    expect(await db.admin("select 1 from business_test.runs where fixture_run = 'r2'")).toHaveLength(1);
  });

  it("失败记运行记录，原因不带错误原文", async () => {
    const broken: JobDefinition = {
      name: "test.broken",
      host: "server",
      async run() {
        throw new TypeError("带着数据的原文");
      },
    };
    expect(await runJob(broken, options("r3"))).toMatchObject({ outcome: "failed", reason: "任务出错（TypeError）" });
    expect(await db.admin("select status, reason from business_test.runs where fixture_run = 'r3'")).toEqual([
      { status: "failed", reason: "任务出错（TypeError）" },
    ]);
  });

  it("按频率到期；没到下次可试时间不跑", () => {
    const job: JobDefinition = { name: "x", host: "server", everyMinutes: 15, run: async () => ({ outcome: "done" }) };
    const now = new Date("2027-01-02T10:00:00Z");
    expect(due(job, null, now)).toBe(true);
    expect(due(job, { lastRunAt: "2027-01-02T09:50:00Z", nextAttemptAt: null }, now)).toBe(false);
    expect(due(job, { lastRunAt: "2027-01-02T09:46:00Z", nextAttemptAt: null }, now)).toBe(true);
    expect(due(job, { lastRunAt: null, nextAttemptAt: "2027-01-02T11:00:00Z" }, now)).toBe(false);
    expect(due({ ...job, everyMinutes: undefined }, null, now)).toBe(false);
  });
});
