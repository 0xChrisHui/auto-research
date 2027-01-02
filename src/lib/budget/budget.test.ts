// 预算闸的纯规则（计划 1.8、1.14）：两条周期线、降档、服务月上限、计费周期键。
import { describe, expect, it } from "vitest";
import type { Tx } from "../db/types.ts";
import { sample } from "../testing/samples.ts";
import { claudeTierAllows, createBudget, overCap, periodKey } from "./gate.ts";
import { SERVICE_MONTHLY_CAPS } from "./prices.ts";

type Ledgers = {
  billing_cycle: { used_micro_usd: number; share_micro_usd: number };
  calendar_month: { used_micro_usd: number; workspace_limit_micro_usd: number };
};

describe("预算闸", () => {
  it("CL-15 计费周期和自然月两条线都记，任一条过九成就只留提问和初筛", async () => {
    const ledgers = sample("claude", "cl-two-ledgers").input as Ledgers;
    const tx = { one: async (sql: string) => ({ used: sql.includes("and period") ? ledgers.billing_cycle.used_micro_usd : ledgers.calendar_month.used_micro_usd }) };
    const budget = createBudget({
      tx: (work) => work(tx as unknown as Tx),
      run: null,
      env: { VERCEL_ENV: "production" },
      now: () => new Date("2027-01-15T00:00:00Z"),
      shareMicro: ledgers.billing_cycle.share_micro_usd,
      notify: async () => {},
    });
    const usage = await budget.usage();
    expect(usage.workspace.limitMicro).toBe(ledgers.calendar_month.workspace_limit_micro_usd);
    expect(usage.ratio).toBeCloseTo(0.9625);
    expect((["user", "triage", "background", "experiment"] as const).filter((purpose) => claudeTierAllows(usage.ratio, purpose))).toEqual(["user", "triage"]);
    expect(claudeTierAllows(0.89, "experiment")).toBe(true);
  });

  it("服务月上限是硬停", () => {
    expect(overCap(SERVICE_MONTHLY_CAPS.meta!, 1, SERVICE_MONTHLY_CAPS.meta!)).toBe(true);
    expect(overCap(0, SERVICE_MONTHLY_CAPS.meta!, SERVICE_MONTHLY_CAPS.meta!)).toBe(false);
  });

  it("计费周期从 BUDGET_CYCLE_DAY 起算", () => {
    expect(periodKey(new Date("2027-01-04T00:00:00Z"), { BUDGET_CYCLE_DAY: "5" })).toBe("2026-12");
    expect(periodKey(new Date("2027-01-05T00:00:00Z"), { BUDGET_CYCLE_DAY: "5" })).toBe("2027-01");
  });
});
