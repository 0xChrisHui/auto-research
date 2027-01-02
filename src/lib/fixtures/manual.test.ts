import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabase, type TestDatabase } from "../testing/database.ts";
import { consumeTicket, issueTicket, listManualRuns, ManualRunError, MAX_F2_RUNS, TICKET_TTL_MS } from "./manual.ts";

// 人工验收运行（计划 3.5，CR-001）：名额、一次性入场码、过期回收。

let db: TestDatabase;
beforeAll(async () => {
  db = await testDatabase();
});
afterAll(() => db.close());

const code = (url: string) => new URL(url, "http://127.0.0.1").searchParams.get("ticket")!;

describe("入场码", () => {
  it("只存哈希、只能用一次、过期作废；并发提交只有一个成功", async () => {
    const ticket = await issueTicket(db.web, { purpose: "e2e", ciRun: "1-1" });
    expect(await db.admin("select ticket_hash from business_test.manual_tickets where ticket_hash = $1", [code(ticket.url)])).toEqual([]);
    const both = await Promise.all([consumeTicket(db.web, code(ticket.url)), consumeTicket(db.web, code(ticket.url))]);
    expect(both.filter(Boolean)).toEqual([{ run: ticket.run }]);
    expect(await consumeTicket(db.web, code(ticket.url))).toBeNull();

    const late = await issueTicket(db.web, { purpose: "e2e", run: ticket.run });
    expect(late.run).toBe(ticket.run);
    expect(await consumeTicket(db.web, code(late.url), new Date(Date.now() + TICKET_TTL_MS + 1_000))).toBeNull();
    expect(await consumeTicket(db.web, "no-such-code")).toBeNull();
  });

  it("人工验收运行最多 3 个（自动测试的不占名额）；过期的下次签发时回收", async () => {
    const runs: string[] = [];
    for (let i = 0; i < MAX_F2_RUNS; i += 1) runs.push((await issueTicket(db.web, { purpose: "f2" })).run);
    await expect(issueTicket(db.web, { purpose: "f2" })).rejects.toMatchObject({ status: 429 });
    await expect(issueTicket(db.web, { purpose: "f2", run: "nope" })).rejects.toThrow(ManualRunError);

    const eightDaysLater = new Date(Date.now() + 8 * 24 * 60 * 60_000);
    const fresh = await issueTicket(db.web, { purpose: "f2" }, { now: eightDaysLater });
    const listed = await listManualRuns(db.web);
    for (const run of runs) expect(listed.map((entry) => entry.run)).not.toContain(run);
    expect(listed.map((entry) => entry.run)).toContain(fresh.run);
  });
});
