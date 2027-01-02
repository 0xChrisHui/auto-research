// 地基任务 foundation.adapter-smoke（计划 3.1 第 2 项、第 7 节“真实核对”；订阅通道是 CC 的 E3 一场）。
// 对测试账号发最小的真实请求，只核对凭据、正常响应的形状和计费回执；429、额度用完这类情形只用合成样例。
// 只在 ADAPTER_MODE=sandbox 下运行；一个服务一次最多 3 次请求、合计不超过 $0.50；同一服务两次至少隔 1 小时。
// claude 要跑两次：第一次单条往返加提交 2 条的小批次，第二次收批次结果（CL-09、CL-10）。
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { brave } from "@/lib/adapters/brave";
import { ClaudeRejected } from "@/lib/adapters/claude/types";
import type { AdapterDeps } from "@/lib/adapters/common";
import { exa } from "@/lib/adapters/exa";
import { gemini } from "@/lib/adapters/gemini";
import { jina } from "@/lib/adapters/jina";
import { meta } from "@/lib/adapters/meta";
import { openAlexSmokeQuery } from "@/lib/adapters/openalex";
import { resend } from "@/lib/adapters/resend";
import { EMBED_MODEL, RERANK_MODEL, voyage } from "@/lib/adapters/voyage";
import { xai } from "@/lib/adapters/xai";
import { claudeCostMicro, claudeMaxCostMicro, estimateTokens, FLAT_RESERVE, metaCostMicro, voyageCostMicro } from "@/lib/budget/prices";
import { CLAUDE_MODELS, CLAUDE_ROUTES } from "@/lib/contracts/claude-routes";
import type { JobContext } from "@/lib/contracts/context";
import type { JobResult } from "@/lib/contracts/registry";
import { JobFailure } from "@/lib/runner/run-job";

export const SMOKE_SERVICES = ["claude", "claude-sub", "voyage", "exa", "brave", "jina", "xai", "gemini", "resend", "meta", "openalex"] as const;
export type SmokeService = (typeof SMOKE_SERVICES)[number];

export const SMOKE_GAP_MS = 60 * 60 * 1000;
export const SMOKE_CAP_MICRO = 500_000;
export const SMOKE_MAX_REQUESTS = 3;

const Payload = z.strictObject({
  service: z.enum(SMOKE_SERVICES),
  /** gemini 要读的公开短视频地址。 */
  url: z.url().optional(),
});

/** 一步一个请求：先按 reserveMicro 预留，call 返回实际花费（null 表示回执里没有，按预留记）。 */
type Step = { name: string; reserveMicro: number; call: () => Promise<number | null> };

const SYSTEM = "只回一个字。";
const INPUT = "ping";
const MAX_TOKENS = 1_024;
const PAGE = "https://example.com/";

/** notes 里是接入清单要在运行记录里看到的回执值（请求号、用量、限速头），接在原因后面。 */
function steps(context: JobContext, payload: z.infer<typeof Payload>, notes: string[]): Step[] | string {
  // 每个请求只发一次（不自动重试），请求次数好数。
  const deps: AdapterDeps = {
    mode: context.adapters.mode,
    env: context.env,
    transport: context.adapters.transport,
    store: context.adapters.store,
    onRefused: (service, refusal) => context.budget.halt(service, refusal),
    maxTries: 1,
  };
  switch (payload.service) {
    case "claude": {
      const route = CLAUDE_ROUTES["foundation.claude-check"].api;
      return [
        {
          name: "messages",
          reserveMicro: claudeMaxCostMicro(route.model, estimateTokens(SYSTEM + INPUT), MAX_TOKENS),
          call: async () => {
            const result = await context.adapters.claude.send({
              route: "foundation.claude-check",
              model: route.model,
              effort: route.effort,
              system: SYSTEM,
              input: INPUT,
              maxTokens: MAX_TOKENS,
            });
            if (!result.ok) throw new JobFailure(`claude：${result.errorKind}`);
            return result.usage ? claudeCostMicro(route.model, result.usage) : null;
          },
        },
      ];
    }
    case "voyage": {
      const client = voyage(deps);
      const cost = (model: string, tokens: number | null) => (tokens === null ? null : voyageCostMicro(model, tokens));
      return [
        { name: "embed", reserveMicro: voyageCostMicro(EMBED_MODEL, 1_000), call: async () => cost(EMBED_MODEL, (await client.embed([INPUT], "query")).totalTokens) },
        { name: "rerank", reserveMicro: voyageCostMicro(RERANK_MODEL, 1_000), call: async () => cost(RERANK_MODEL, (await client.rerank(INPUT, ["ping", "pong"])).totalTokens) },
      ];
    }
    case "exa":
      return [
        {
          name: "search",
          reserveMicro: FLAT_RESERVE.exa,
          call: async () => {
            const { costMicro } = await exa(deps).search({ query: "arxiv", numResults: 1 });
            notes.push(costMicro === null ? "回执里没有 costDollars" : `costDollars ${costMicro / 1_000_000}`);
            return costMicro;
          },
        },
      ];
    case "brave":
      return [
        {
          name: "web.search",
          reserveMicro: FLAT_RESERVE.brave,
          call: async () => {
            const { rateLimit } = await brave(deps).search({ query: "arxiv", count: 1 });
            notes.push(`限速头 ${Object.entries(rateLimit).map(([name, value]) => `${name}=${value ?? "无"}`).join(" ")}`);
            return FLAT_RESERVE.brave;
          },
        },
      ];
    case "jina":
      return [
        {
          name: "reader",
          reserveMicro: FLAT_RESERVE.jina,
          call: async () => {
            const { tokens } = await jina(deps).read(PAGE, 2_000);
            notes.push(`tokens ${tokens ?? "回执里没有"}`);
            return null;
          },
        },
      ];
    case "xai": {
      const yesterday = new Date(context.now().getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      return [
        {
          name: "x_search",
          reserveMicro: FLAT_RESERVE.xai,
          call: async () => {
            const read = await xai(deps).xSearch({ prompt: "用一句话说最新一条帖子讲什么。", handles: ["arxiv"], fromDate: yesterday });
            notes.push(`请求号 ${read.requestId ?? "回执里没有"}`);
            return read.costMicro;
          },
        },
      ];
    }
    case "gemini": {
      const url = payload.url;
      if (!url) return "gemini 要在 --payload 里给一个公开短视频的 url";
      const client = gemini(deps);
      return [
        {
          name: "countTokens",
          reserveMicro: FLAT_RESERVE.gemini,
          call: async () => {
            const tokens = await client.countTokens({ url });
            if (tokens === null) throw new JobFailure("gemini：没拿到 token 数");
            notes.push(`countTokens ${tokens}`);
            return 0;
          },
        },
        {
          name: "generateContent",
          reserveMicro: FLAT_RESERVE.gemini,
          call: async () => {
            const read = await client.describeVideo({ url, prompt: "用一句话说这个视频讲什么。" });
            if (read.text === null) throw new JobFailure(`gemini：没读成（${read.reason}）`);
            notes.push(`usageMetadata 合计 ${read.tokens ?? "无"}`);
            return 0;
          },
        },
      ];
    }
    case "resend": {
      const from = (context.env.ALERT_FROM ?? "").trim();
      if (!from) return "resend 要先设 ALERT_FROM（已验证域名的发件地址）";
      return [
        {
          name: "emails.send",
          reserveMicro: FLAT_RESERVE.resend,
          // 发到 Resend 的投递测试地址，不会到任何真人信箱。
          call: async () => {
            const idempotencyKey = `smoke-${randomUUID()}`;
            const { id } = await resend(deps).send({ from, to: "delivered@resend.dev", subject: "auto-research smoke", text: "smoke", idempotencyKey });
            notes.push(`邮件 ${id}，去重键 ${idempotencyKey}`);
            return 0;
          },
        },
      ];
    }
    case "meta":
      return [
        {
          name: "chat.completions",
          reserveMicro: metaCostMicro(estimateTokens(SYSTEM + INPUT), MAX_TOKENS),
          call: async () => {
            const reply = await meta(deps).chat({ system: SYSTEM, user: INPUT, maxTokens: MAX_TOKENS });
            return reply.inputTokens === null || reply.outputTokens === null ? null : metaCostMicro(reply.inputTokens, reply.outputTokens, reply.cachedTokens);
          },
        },
      ];
    case "openalex":
      return [{ name: "works.filter", reserveMicro: FLAT_RESERVE.openalex, call: () => openAlexSmokeQuery(deps) }];
    case "claude-sub":
      return [];
  }
}

type PendingBatch = { id: string; ledgerId: string; model: string; customIds: string[] };
type SmokeState = { at: Record<string, string>; batch?: PendingBatch };

/** 提交 2 条的小批次，按整批上限预留（CL-10）；结果下一次再收。返回接在结果里的一句话。 */
async function submitSmokeBatch(context: JobContext, state: SmokeState): Promise<string> {
  const route = CLAUDE_ROUTES["assess.triage"].api;
  const request = { route: "assess.triage", model: route.model, effort: route.effort, system: SYSTEM, input: INPUT, maxTokens: MAX_TOKENS } as const;
  const customIds = [`smoke-${randomUUID()}`, `smoke-${randomUUID()}`];
  const reservation = await context.budget.reserve({
    service: "claude",
    amountMicro: customIds.length * claudeMaxCostMicro(route.model, estimateTokens(SYSTEM + INPUT), MAX_TOKENS, { batch: true }),
    operation: "smoke:batch",
    purpose: "user",
  });
  if (!reservation.ok) return `小批次没有提交（${reservation.message}）`;
  try {
    const batch = await context.adapters.claude.createBatch(customIds.map((customId) => ({ customId, request })));
    await context.checkpoint.set({ ...state, batch: { id: batch.id, ledgerId: reservation.id, model: route.model, customIds } });
  } catch (error) {
    // 对方明确拒绝的退回预留；结果不明的按预留记账。
    if (!(error instanceof ClaudeRejected)) {
      await context.budget.settle(reservation.id, null, "冒烟失败");
      throw error;
    }
    await context.budget.release(reservation.id);
    if (error.stop) await context.budget.halt("claude", error.stop);
    throw new JobFailure(`claude 批次：${error.errorKind}`);
  }
  return "提交了 2 条的小批次，1 小时后再跑一次收结果";
}

async function collectSmokeBatch(context: JobContext, state: SmokeState, batch: PendingBatch): Promise<JobResult> {
  if (!(await context.adapters.claude.retrieveBatch(batch.id)).ended) {
    return { outcome: "nothing-to-do", skipped: true, reason: "claude：小批次还没结束，1 小时后再跑一次" };
  }
  const results = await context.adapters.claude.batchResults(batch.id);
  const cost = results.reduce((sum, { result }) => sum + (result.usage ? claudeCostMicro(batch.model, result.usage, { batch: true }) : 0), 0);
  await context.budget.settle(batch.ledgerId, cost);
  await context.checkpoint.set({ at: state.at });
  const matched = new Set(results.filter(({ customId, result }) => result.ok && batch.customIds.includes(customId)).map(({ customId }) => customId));
  if (matched.size !== batch.customIds.length) throw new JobFailure(`claude 批次：${batch.customIds.length} 条里只对回 ${matched.size} 条`);
  return { outcome: "done", reason: `claude：小批次 ${matched.size} 条按 custom_id 对回，记账 $${(cost / 1_000_000).toFixed(4)}` };
}

const SUB_SCHEMA = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false };
const SUB_OUTPUT = z.object({ ok: z.boolean() });
/** Sonnet 5.6 和 Opus 5.6 各一次带结构化输出的最小请求（CC-03、CC-09～CC-14）；第 3 次留给人工重试。 */
const SUB_CALLS = [
  { route: "assess.triage", model: CLAUDE_MODELS.sonnet, effort: "low" },
  { route: "assess.recheck", model: CLAUDE_MODELS.opus, effort: "high" },
] as const;

async function subscriptionSmoke(context: JobContext): Promise<JobResult> {
  if (context.claudeBackend !== "subscription") throw new JobFailure("claude-sub 要带 CLAUDE_BACKEND=subscription 运行");
  // 读回（不占调用次数）：命令行版本、固定参数和认证方式。
  const verified = await context.adapters.bridge.ask({ op: "verify" });
  if (verified.op !== "verify" || !verified.ok) throw new JobFailure(`调用桥核对没过：${verified.op === "verify" ? verified.reason : verified.op}`);
  for (const call of SUB_CALLS) {
    const entry = await context.budget.subscriptionCall(`smoke:${call.route}`);
    const request = {
      taskId: `smoke-${randomUUID()}`,
      attempt: 1,
      route: call.route,
      model: call.model,
      effort: call.effort,
      systemPrompt: "按给定结构回答。",
      input: "回 ok=true。",
      schema: SUB_SCHEMA,
      timeoutMs: 180_000,
    };
    const reply = await context.adapters.bridge.run(request, { ...request, system: request.systemPrompt, maxTokens: MAX_TOKENS });
    await context.budget.settleSubscription(entry, reply.costMicroUsdEstimate ?? null);
    if (!reply.ok) throw new JobFailure(`订阅调用没成功（${call.model}）：${reply.errorKind ?? "other"}`);
    if (!SUB_OUTPUT.safeParse(reply.structuredOutput).success) throw new JobFailure(`订阅调用的结构化输出不合格（${call.model}）`);
  }
  return { outcome: "done", reason: `claude-sub：${SUB_CALLS.length} 次订阅调用正常` };
}

export async function runAdapterSmoke(context: JobContext): Promise<JobResult> {
  if (context.adapters.mode !== "sandbox") throw new JobFailure("冒烟只在 ADAPTER_MODE=sandbox 下运行");
  const parsed = Payload.safeParse(context.payload);
  if (!parsed.success) throw new JobFailure(`要指明服务：--service ${SMOKE_SERVICES.join("|")}`);
  const { service } = parsed.data;

  const notes: string[] = [];
  const plan = steps(context, parsed.data, notes);
  if (typeof plan === "string") throw new JobFailure(plan);

  const previous = (await context.checkpoint.get<SmokeState>()) ?? { at: {} };
  const now = context.now();
  const last = previous.at[service];
  if (last && now.getTime() - new Date(last).getTime() < SMOKE_GAP_MS) {
    return { outcome: "nothing-to-do", skipped: true, reason: `${service}：距上一次冒烟不到 1 小时` };
  }
  // 发起就记时间：失败的那次也算。
  const state: SmokeState = { ...previous, at: { ...previous.at, [service]: now.toISOString() } };
  await context.checkpoint.set(state);
  if (service === "claude-sub") return subscriptionSmoke(context);
  if (service === "claude" && state.batch) return collectSmokeBatch(context, state, state.batch);

  let spent = 0;
  let requests = 0;
  for (const step of plan.slice(0, SMOKE_MAX_REQUESTS)) {
    if (spent + step.reserveMicro > SMOKE_CAP_MICRO) break;
    const reservation = await context.budget.reserve({
      service: service,
      amountMicro: step.reserveMicro,
      operation: `smoke:${step.name}`,
      purpose: "user",
    });
    if (!reservation.ok) return { outcome: "nothing-to-do", skipped: true, reason: `${service}：没有发起（${reservation.message}）` };
    let cost: number | null;
    try {
      cost = await step.call();
    } catch (error) {
      // 结果不明的按预留记账。
      await context.budget.settle(reservation.id, null, "冒烟失败");
      throw error;
    }
    await context.budget.settle(reservation.id, cost);
    requests += 1;
    spent += cost ?? reservation.amountMicro;
  }
  if (service === "claude") notes.push(await submitSmokeBatch(context, state));
  return { outcome: "done", reason: [`${service}：${requests} 次请求正常，记账 $${(spent / 1_000_000).toFixed(4)}`, ...notes].join("；") };
}
