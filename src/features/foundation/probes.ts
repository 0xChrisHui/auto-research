// 探针任务：用最小的业务动作证明预算闸、批次、订阅通道、版本记录、提醒这些共享件可用（计划 3.6）。
// 只在夹具运行里跑；claude-sub-probe --synthetic 是 G2 的正式探针，只发一条合成正文、不碰业务表。
import { z } from "zod";
import { runClaudeTasks } from "@/lib/batches/tasks";
import { CLAUDE_ROUTES } from "@/lib/contracts/claude-routes";
import type { JobContext } from "@/lib/contracts/context";
import type { JobResult } from "@/lib/contracts/registry";
import type { Tx } from "@/lib/db/types";
import { reportLocalStatus } from "@/lib/reports/local";
import { decideRelease } from "@/lib/release/decide";
import { JobFailure } from "@/lib/runner/run-job";

function payload<T extends z.ZodType>(context: JobContext, schema: T): z.infer<T> {
  const parsed = schema.safeParse(context.payload ?? {});
  if (!parsed.success) throw new JobFailure("探针参数不对");
  return parsed.data;
}

function fixtureOnly(context: JobContext): void {
  if (context.run === null) throw new JobFailure("探针只在夹具运行里跑");
}

const ItemIds = z.strictObject({
  itemIds: z.array(z.uuid()).min(1),
  simulate: z.enum(["lose-batch-id", "lose-batch-id-twice"]).optional(),
});

export const triageSchema = {
  type: "object",
  properties: { relevant: { type: "boolean" }, relevance: { type: "number" }, quality: { type: "number" } },
  required: ["relevant"],
};

const markTriaged = async (t: Tx, { itemId }: { itemId: string }) => {
  await t.exec("update items set state = 'triaged', updated_at = now() where id::text = $1 and state = 'new'", [itemId]);
};

export async function budgetProbe(context: JobContext): Promise<JobResult> {
  fixtureOnly(context);
  const input = payload(context, z.strictObject({ reserveMicroUsd: z.number().int().positive(), actualMicroUsd: z.number().int().nonnegative().optional() }));
  const reservation = await context.budget.reserve({ service: "claude", amountMicro: input.reserveMicroUsd, operation: "budget-probe" });
  if (!reservation.ok) {
    const reason = reservation.reason === "paused" ? "服务本周期暂停，已跳过" : "预算不足，已跳过";
    return { outcome: "done", skipped: true, reason };
  }
  const route = CLAUDE_ROUTES["foundation.claude-check"].api;
  await context.adapters.claude.send({
    route: "foundation.claude-check",
    model: route.model,
    effort: route.effort,
    system: "只回一个字。",
    input: "ping",
    maxTokens: 16,
  });
  await context.budget.settle(reservation.id, input.actualMicroUsd ?? input.reserveMicroUsd);
  return { outcome: "done", reason: "已结算" };
}

export async function batchProbe(context: JobContext): Promise<JobResult> {
  fixtureOnly(context);
  const input = payload(context, ItemIds);
  const results = await runClaudeTasks(context, {
    kind: "assess.triage",
    itemIds: input.itemIds,
    schema: triageSchema,
    backend: "api",
    simulate: input.simulate,
    commit: markTriaged,
  });
  const done = results.filter((result) => result.ok).length;
  return { outcome: "done", reason: `已完成 ${done} / ${results.length}` };
}

export async function claudeSubProbe(context: JobContext): Promise<JobResult> {
  if ((context.payload as { synthetic?: unknown } | null)?.synthetic === true) return syntheticProbe(context);
  fixtureOnly(context);
  const input = payload(context, ItemIds);
  const results = await runClaudeTasks(context, {
    kind: "assess.triage",
    itemIds: input.itemIds,
    schema: triageSchema,
    commit: markTriaged,
  });
  const done = results.filter((result) => result.ok).length;
  return { outcome: done > 0 ? "done" : "nothing-to-do", reason: `已完成 ${done} / ${results.length}` };
}

async function syntheticProbe(context: JobContext): Promise<JobResult> {
  const route = CLAUDE_ROUTES["assess.triage"].subscription!;
  const response = await context.adapters.bridge.run(
    {
      taskId: `probe:synthetic:${context.now().toISOString().slice(0, 10)}`,
      attempt: 1,
      route: "assess.triage",
      model: route.model,
      effort: route.effort,
      systemPrompt: "只按给定结构作答。",
      input: "这是一条合成正文，用于核对订阅通道。",
      schema: triageSchema,
      timeoutMs: 300_000,
    },
    { route: "assess.triage", model: route.model, effort: route.effort, system: "", input: "", schema: triageSchema, maxTokens: 100 },
  );
  if (!response.ok) throw new JobFailure(`订阅通道探针失败：${response.errorKind ?? "other"}`);
  return { outcome: "done", reason: "订阅通道可用" };
}

export async function releaseProbe(context: JobContext): Promise<JobResult> {
  fixtureOnly(context);
  const input = payload(context, z.strictObject({ commit: z.string().regex(/^[0-9a-f]{40}$/), migrationOk: z.boolean(), smokeOk: z.boolean() }));
  const current = await context.db.tx((t) =>
    t.one<{ commit_sha: string }>("select commit_sha from releases where status = 'switched' order by seq desc limit 1"),
  );
  const decision = decideRelease({ ...input, current: current?.commit_sha ?? null });
  await context.db.tx((t) =>
    t.insert("releases", {
      commit_sha: input.commit,
      status: decision.status,
      migration_ok: input.migrationOk,
      smoke_ok: input.smokeOk,
      previous_sha: decision.previous,
      reason: decision.reason,
      switched_at: decision.status === "switched" ? context.now().toISOString() : null,
      fixture_run: context.run,
    }),
  );
  if (decision.status === "kept_migration" || decision.status === "kept_smoke") {
    await context.notify({
      kind: "failure",
      key: `release:${input.commit}:${decision.status}`,
      title: decision.status === "kept_migration" ? "迁移没成功，保持旧版本" : "冒烟没过，保持旧版本",
      body: `提交 ${input.commit.slice(0, 7)}：${decision.reason}。`,
    });
  }
  return { outcome: "done", reason: decision.reason };
}

export async function notifyProbe(context: JobContext): Promise<JobResult> {
  fixtureOnly(context);
  const input = payload(context, z.strictObject({ key: z.string().min(1), title: z.string().min(1), to: z.string().optional() }));
  const result = await context.notify({ kind: "failure", key: input.key, title: input.title, body: "示例提醒内容。", to: input.to });
  return { outcome: "done", reason: result.mailStatus };
}

export async function localReportProbe(context: JobContext): Promise<JobResult> {
  fixtureOnly(context);
  await reportLocalStatus(context, { kind: "site", name: "示例站点", state: "relogin_required" });
  return { outcome: "done" };
}

export async function localProbe(): Promise<JobResult> {
  return { outcome: "done", reason: "本机任务可用" };
}
