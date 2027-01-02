import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findJob } from "../registry/index.ts";
import { AddressNotAllowed } from "../net/address.ts";
import { runJob } from "../runner/run-job.ts";
import { testDatabase, type TestDatabase } from "../testing/database.ts";
import { scoped } from "../db/scope.ts";
import { claimFetchRequest, finishFetchRequest } from "./consume.ts";
import { enqueueFetchRequest, enqueueIndex, IntakeRejected } from "./enqueue.ts";

// 投喂队列和索引请求（计划 3.4 操作键）、地基的样板和占位任务。

let db: TestDatabase;
beforeAll(async () => {
  db = await testDatabase();
});
afterAll(() => db.close());

const rows = (run: string, sql: string) => db.worker.tx(run, (t) => t.query<Record<string, unknown>>(sql));

describe("投喂入队", () => {
  it("同一链接（只差跟踪参数、末尾斜杠、片段）只有一条；私有标记保留", async () => {
    const context = scoped(db.web, "q1");
    const first = await enqueueFetchRequest(context, { kind: "link", url: "https://Example.com/post/?utm_source=x#top", private: true });
    const again = await enqueueFetchRequest(context, { kind: "link", url: "https://example.com/post" });
    expect(again).toEqual({ id: first.id, created: false, status: "queued" });
    expect(await rows("q1", "select private, url from fetch_requests")).toEqual([{ private: true, url: "https://Example.com/post/?utm_source=x#top" }]);
  });

  it("地址不允许、上传没完成：不入队", async () => {
    const context = scoped(db.web, "q2");
    await expect(enqueueFetchRequest(context, { kind: "link", url: "http://127.0.0.1/x" })).rejects.toThrow(AddressNotAllowed);
    await expect(enqueueFetchRequest(context, { kind: "file", uploadId: "00000000-0000-0000-0000-000000000000" })).rejects.toThrow(IntakeRejected);
    await expect(enqueueFetchRequest(context, { kind: "text", text: "  " })).rejects.toThrow(IntakeRejected);
    expect(await rows("q2", "select 1 from fetch_requests")).toHaveLength(0);
  });

  it("索引请求同一来源和版本只有一条", async () => {
    const context = scoped(db.web, "q3");
    const first = await enqueueIndex(context, { sourceKind: "log", sourceId: "l1", version: 1, text: "笔记", private: true });
    expect(await enqueueIndex(context, { sourceKind: "log", sourceId: "l1", version: 1, text: "改了" })).toEqual({ id: first.id, created: false });
    expect(await enqueueIndex(context, { sourceKind: "log", sourceId: "l1", version: 2, text: "改了" })).toMatchObject({ created: true });
  });
});

describe("领取和处理", () => {
  it("一条只有一个人领到；租约过期后别人接手，原来的人写不进结果", async () => {
    await enqueueFetchRequest(scoped(db.web, "q4"), { kind: "text", text: "一条" });
    const now = new Date();
    const claim = (owner: string, at: Date) => db.worker.tx("q4", (t) => claimFetchRequest(t, ["text"], owner, at));
    const mine = await claim("a", now);
    expect(mine).not.toBeNull();
    expect(await claim("b", now)).toBeNull();
    const later = new Date(now.getTime() + 6 * 60_000);
    expect((await claim("b", later))?.id).toBe(mine!.id);
    expect(await db.worker.tx("q4", (t) => finishFetchRequest(t, mine!.id, "a", { status: "done" }, later))).toBe(false);
    expect(await db.worker.tx("q4", (t) => finishFetchRequest(t, mine!.id, "b", { status: "done" }, later))).toBe(true);
  });

  it("占位任务写资料和出处；样板任务只吃样板投喂", async () => {
    const context = scoped(db.web, "q5");
    await enqueueFetchRequest(context, { kind: "link", url: "https://example.com/a", sourceName: "会员站点", private: true });
    await enqueueFetchRequest(context, { kind: "text", text: "一段文字\n第二行" });
    await enqueueFetchRequest(context, { kind: "sample", url: "https://example.com/sample" });

    const run = (name: string) => runJob(findJob(name)!, { db: db.worker, run: "q5", host: "server", forceMock: true, env: {} });
    expect(await run("foundation.placeholder-ingest")).toMatchObject({ outcome: "done", reason: "处理 2 条投喂" });
    const items = await rows("q5", "select title, source_name, visibility from items order by title");
    expect(items).toEqual([
      { title: "https://example.com/a", source_name: "会员站点", visibility: "private" },
      { title: "一段文字", source_name: "投喂", visibility: "public" },
    ]);
    expect(await rows("q5", "select status from fetch_requests where kind = 'sample'")).toEqual([{ status: "queued" }]);

    expect(await run("foundation.sample-ingest")).toMatchObject({ outcome: "done", reason: "新增 2" });
    expect(await rows("q5", "select status from fetch_requests")).toEqual([{ status: "done" }, { status: "done" }, { status: "done" }]);
    expect(await run("foundation.sample-ingest")).toMatchObject({ outcome: "nothing-to-do" });
  });
});
