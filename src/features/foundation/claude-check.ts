// “检查 Claude 连接”（计划 3.1 第 2 项、“最小真实链路”的 external 一项）：发一个最小请求，记一条“外部往返”
// 运行记录和一笔预算结算。走路由表的 foundation.claude-check，不走订阅。
import { claudeCostMicro, claudeMaxCostMicro, estimateTokens } from "@/lib/budget/prices";
import { CLAUDE_ROUTES } from "@/lib/contracts/claude-routes";
import type { Context } from "@/lib/contracts/context";

export type CheckResult = { ok: boolean; ref: string; message: string };

const SYSTEM = "只回一个字。";
const INPUT = "ping";
const MAX_TOKENS = 1_024;
/** 这几类失败对方没有处理请求，不计费。 */
const NOT_BILLED = new Set(["auth_failed", "rate_limited", "overloaded", "billing", "invalid_request"]);

export async function checkClaudeConnection(context: Context, ref: string): Promise<CheckResult> {
  const route = CLAUDE_ROUTES["foundation.claude-check"].api;
  const reservation = await context.budget.reserve({
    service: "claude",
    amountMicro: claudeMaxCostMicro(route.model, estimateTokens(SYSTEM + INPUT), MAX_TOKENS),
    operation: "claude-check",
    purpose: "user",
  });
  const started = context.now().toISOString();
  const record = (status: "success" | "failed" | "skipped", reason: string, costMicro: number | null) =>
    context.db.tx((t) =>
      t.insert("runs", {
        kind: "external_roundtrip",
        job: "claude-check",
        status,
        reason,
        ref,
        cost_micro: costMicro,
        started_at: started,
        finished_at: context.now().toISOString(),
        fixture_run: context.run,
      }),
    );
  if (!reservation.ok) {
    await record("skipped", `预算不足，没有发起：${reservation.message}`, null);
    return { ok: false, ref, message: `没有发起：${reservation.message}` };
  }

  let errorKind: string;
  try {
    const result = await context.adapters.claude.send({
      route: "foundation.claude-check",
      model: route.model,
      effort: route.effort,
      system: SYSTEM,
      input: INPUT,
      maxTokens: MAX_TOKENS,
    });
    const cost = result.usage ? claudeCostMicro(route.model, result.usage) : null;
    // 拒答和截断说明请求到了对方、拿到了应答，连接是通的。
    const reached = result.ok || result.errorKind === "refusal" || result.errorKind === "max_tokens";
    if (!result.ok && NOT_BILLED.has(result.errorKind)) await context.budget.release(reservation.id);
    else await context.budget.settle(reservation.id, cost);
    if (reached) {
      await record("success", "Claude 连接正常", cost);
      return { ok: true, ref, message: context.adapters.mode === "mock" ? "连接正常（模拟）" : "连接正常" };
    }
    errorKind = result.errorKind;
  } catch (error) {
    await context.budget.release(reservation.id);
    errorKind = error instanceof Error ? error.constructor.name : "未知";
  }
  await record("failed", `Claude 连接失败：${errorKind}`, null);
  return { ok: false, ref, message: `连接失败：${errorKind}` };
}
