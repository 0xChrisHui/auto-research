// foundation.adapter-smoke：只在 sandbox 模式下跑、限请求次数和金额、记账、两次之间隔 1 小时。
// 这里用 Mock 传输（不出网），只把适配器模式改成 sandbox。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobContext } from "@/lib/contracts/context";
import { createContext } from "@/lib/runtime/context";
import { testDatabase, type TestDatabase } from "@/lib/testing/database";
import { runAdapterSmoke, SMOKE_SERVICES, type SmokeService } from "./adapter-smoke";

const RUN = "smoke";
const ENV = {
  ADAPTER_MODE: "mock",
  ALERT_FROM: "alerts@example.invalid",
  ...Object.fromEntries(
    ["VOYAGE_API_KEY", "EXA_API_KEY", "BRAVE_API_KEY", "JINA_API_KEY", "XAI_API_KEY", "GEMINI_API_KEY", "RESEND_API_KEY", "META_API_KEY", "OPENALEX_API_KEY"].map((name) => [
      name,
      "test-key-not-real",
    ]),
  ),
};

let db: TestDatabase;
beforeAll(async () => {
  db = await testDatabase();
});
afterAll(() => db.close());

const checkpoints = new Map<string, unknown>();

async function smoke(payload: unknown, options: { mode?: "mock" | "sandbox"; env?: Record<string, string>; at?: number } = {}) {
  const context = await createContext({ run: RUN, db: db.worker, env: { ...ENV, ...options.env } });
  const job = {
    ...context,
    now: () => new Date(Date.now() + (options.at ?? 0)),
    adapters: { ...context.adapters, mode: options.mode ?? "sandbox" },
    host: "server",
    payload,
    deadline: new Date(Date.now() + 600_000),
    invocationId: null,
    checkpoint: {
      get: async () => (checkpoints.get(RUN) as never) ?? null,
      set: async (value: unknown) => void checkpoints.set(RUN, value),
    },
  } as unknown as JobContext;
  return runAdapterSmoke(job);
}

const ledger = (service: string) =>
  db.admin<{ state: string; reserved_micro: number; settled_micro: number }>(
    "select state, reserved_micro, settled_micro from business_test.budget_ledger where service = $1 and fixture_run = $2 order by created_at",
    [service, RUN],
  );

describe("适配器冒烟", () => {
  it("只在 sandbox 模式下运行，服务名要认得", async () => {
    await expect(smoke({ service: "voyage" }, { mode: "mock" })).rejects.toThrow("只在 ADAPTER_MODE=sandbox");
    await expect(smoke({ service: "nothing" })).rejects.toThrow("要指明服务");
    await expect(smoke(undefined)).rejects.toThrow("要指明服务");
    await expect(smoke({ service: "gemini" })).rejects.toThrow("url");
  });

  it("每个服务最多 3 个请求，逐个记账；同一服务一小时内不重复", async () => {
    const first = await smoke({ service: "voyage" });
    expect(first).toMatchObject({ outcome: "done" });
    expect(first.reason).toContain("2 次请求");
    expect((await ledger("voyage")).map((row) => row.state)).toEqual(["settled", "settled"]);
    await expect(smoke({ service: "voyage" })).resolves.toMatchObject({ outcome: "nothing-to-do", skipped: true });
    expect(await ledger("voyage")).toHaveLength(2);
    await expect(smoke({ service: "voyage" }, { at: 61 * 60 * 1000 })).resolves.toMatchObject({ outcome: "done" });
    expect(await ledger("voyage")).toHaveLength(4);
  });

  it("其余服务各跑通一次，单个服务的记账不超过 0.50 美元", async () => {
    const rest = SMOKE_SERVICES.filter((service): service is Exclude<SmokeService, "voyage" | "claude-sub"> => service !== "voyage" && service !== "claude-sub");
    // 接入清单 E3 要在运行记录里看到的值。
    const receipts: Partial<Record<SmokeService, string[]>> = {
      claude: ["提交了 2 条的小批次"],
      exa: ["costDollars 0.005"],
      brave: ["限速头 limit="],
      jina: ["tokens 40"],
      xai: ["请求号 resp_mock"],
      gemini: ["countTokens 1050", "usageMetadata 合计 1050"],
      resend: ["邮件 mock-mail-", "去重键 smoke-"],
    };
    for (const service of rest) {
      const result = await smoke({ service, ...(service === "gemini" ? { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" } : {}) });
      expect(result, service).toMatchObject({ outcome: "done" });
      for (const receipt of receipts[service] ?? []) expect(result.reason, service).toContain(receipt);
      const rows = await ledger(service);
      expect(rows.length, service).toBeGreaterThan(0);
      expect(rows.length, service).toBeLessThanOrEqual(3);
      expect(rows.reduce((sum, row) => sum + Number(row.settled_micro), 0), service).toBeLessThanOrEqual(500_000);
    }
    // OpenAlex 按回执记账（OA-02），不是按预留。
    expect((await ledger("openalex")).map((row) => Number(row.settled_micro))).toEqual([100]);
  });

  it("claude：第一次单条往返加提交 2 条小批次，第二次按 custom_id 收结果、按批次价结算", async () => {
    // 上一条用例里 claude 已经跑过第一次。
    expect((await ledger("claude")).map((row) => row.state)).toEqual(["settled", "reserved"]);
    const collected = await smoke({ service: "claude" }, { at: 2 * 60 * 60 * 1000 });
    expect(collected).toMatchObject({ outcome: "done" });
    expect(collected.reason).toContain("2 条按 custom_id 对回");
    const rows = await ledger("claude");
    expect(rows.map((row) => row.state)).toEqual(["settled", "settled"]);
    expect(Number(rows[1]!.settled_micro)).toBeGreaterThan(0);
    expect(Number(rows[1]!.settled_micro)).toBeLessThanOrEqual(Number(rows[1]!.reserved_micro));
    // 收完之后回到第一步。
    await expect(smoke({ service: "claude" }, { at: 4 * 60 * 60 * 1000 })).resolves.toMatchObject({ outcome: "done" });
    expect(await ledger("claude")).toHaveLength(4);
  });

  it("订阅通道：要带 CLAUDE_BACKEND=subscription；先核对再各发一次，记订阅次数", async () => {
    await expect(smoke({ service: "claude-sub" })).rejects.toThrow("CLAUDE_BACKEND=subscription");
    await expect(smoke({ service: "claude-sub" }, { env: { CLAUDE_BACKEND: "subscription" }, at: 2 * 60 * 60 * 1000 })).resolves.toMatchObject({
      outcome: "done",
    });
    expect((await ledger("claude-subscription")).map((row) => row.state)).toEqual(["settled", "settled"]);
  });
});
