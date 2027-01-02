// “预算”页要的数据（计划 1.8）：每项本月（Claude 份额按计费周期）已用多少、上限多少、最终账单付多少。
import { CLAUDE_SHARE_MICRO, SERVICE_LABEL, SERVICE_MONTHLY_CAPS } from "@/lib/budget/prices";
import { serverDb } from "@/lib/db/server";
import { createContext } from "@/lib/runtime/context";

export type BudgetRow = { key: string; label: string; usedMicro: number | null; limitMicro: number | null; note: string };

const SERVICES = ["exa", "brave", "jina", "voyage", "xai", "gemini", "meta"] as const;

export async function loadBudget(run: string | null): Promise<{ period: string; month: string; rows: BudgetRow[] }> {
  const context = await createContext({ run, db: serverDb() });
  const usage = await context.budget.usage();
  const data = await context.db.tx(async (t) => ({
    services: await t.query<{ service: string; used: number }>(
      "select service, coalesce(sum(coalesce(settled_micro, reserved_micro)), 0)::bigint as used from budget_ledger " +
        "where state <> 'released' and kind = 'api' and month = $1 group by service",
      [usage.month],
    ),
    // 订阅通道的折合金额只记账：命令行没给金额的记 null，不当 0。
    subscription: await t.one<{ total: number; known: number; unknown: number }>(
      "select coalesce(sum(settled_micro), 0)::bigint as total, count(settled_micro)::int as known, " +
        "(count(*) - count(settled_micro))::int as unknown from budget_ledger where kind = 'subscription' and state = 'settled' and period = $1",
      [usage.period],
    ),
  }));
  const used = new Map(data.services.map((row) => [row.service, row.used]));
  const subscription = data.subscription ?? { total: 0, known: 0, unknown: 0 };

  const rows: BudgetRow[] = [
    {
      key: "share",
      label: "Claude API 份额（本计费周期）",
      usedMicro: usage.share.usedMicro,
      limitMicro: usage.share.limitMicro || CLAUDE_SHARE_MICRO,
      note: "用订阅附带的额度抵扣，账单 $0",
    },
    {
      key: "subscription",
      label: "订阅（折合）",
      usedMicro: subscription.known === 0 && subscription.unknown > 0 ? null : subscription.total,
      limitMicro: null,
      note: subscription.unknown > 0 && subscription.known > 0 ? `另有 ${subscription.unknown} 次没给金额` : "只记账，占订阅用量，账单 $0",
    },
    {
      key: "workspace",
      label: "Claude 工作区（本月）",
      usedMicro: usage.workspace.usedMicro,
      limitMicro: usage.workspace.limitMicro,
      note: "工作区硬上限",
    },
    ...SERVICES.map((service) => ({
      key: service,
      label: SERVICE_LABEL[service] ?? service,
      usedMicro: used.get(service) ?? 0,
      limitMicro: SERVICE_MONTHLY_CAPS[service] ?? 0,
      note: "另付，按实际花费",
    })),
    { key: "vercel", label: "Vercel 工作台项目", usedMicro: null, limitMicro: 5_000_000, note: "已用金额看 Vercel 控制台；账单 $0" },
  ];
  return { period: usage.period, month: usage.month, rows };
}
