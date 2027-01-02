// 批量整理入口 runClaudeTasks（计划 1.17、3.4、W-11）：按路由表选通道和模型；任务有稳定的键和租约；
// 结果和业务写入、账本结算在同一事务里提交；切换通道时等在途的先结束。
import { createHash, randomUUID } from "node:crypto";
import { BridgeUnavailable, type RunResponse } from "../adapters/claude/subscription.ts";
import type { ClaudeRequest, JsonSchema } from "../adapters/claude/types.ts";
import { claudeCostMicro, claudeMaxCostMicro, estimateTokens, tooLongForHaiku } from "../budget/prices.ts";
import { CLAUDE_ROUTES, type ClaudeBackend } from "../contracts/claude-routes.ts";
import type { Tx } from "../db/types.ts";
import { apiRequest, collectBatches, defaultPurpose, recoverBatches, submitBatch } from "./batches.ts";
import { channelOpen, pauseChannel, processResumeRequests, readChannel, refreshChannel, type ChannelState } from "./channel.ts";
import { DEFAULT_MAX_TOKENS, DEFAULT_SYSTEM, type TaskContext, type TaskInput, type TaskOptions } from "./context.ts";
import { groupByBytes, matchesSchema } from "./output.ts";
import {
  claim,
  eligible,
  markDone,
  markRejected,
  markUnknown,
  putBack,
  stillOwned,
  TASK_COLUMNS,
  type TaskRow,
  type TaskStatus,
  UNAVAILABLE_KINDS,
} from "./task-state.ts";

export type TaskResult = { itemId: string; ok: boolean; output?: unknown; errorKind?: string; status: TaskStatus };

export type RunClaudeTasks = TaskOptions & { itemIds: string[] };

const BRIDGE_TIMEOUT_MS = 600_000;

async function itemInput(t: Tx, itemId: string): Promise<TaskInput | null> {
  const item = await t.one<{ title: string; body: string | null; content_hash: string | null }>(
    "select title, body, content_hash from items where id::text = $1",
    [itemId],
  );
  if (!item) return null;
  const input = `标题：${item.title}\n\n${item.body ?? ""}`;
  return { input, version: item.content_hash ?? createHash("sha256").update(input).digest("hex") };
}

async function loadInputs(ctx: TaskContext, options: TaskOptions, itemIds: string[]): Promise<Map<string, TaskInput>> {
  const load = options.loadInput ?? itemInput;
  return ctx.db.tx(async (t) => {
    const found = new Map<string, TaskInput>();
    for (const id of itemIds) {
      const input = await load(t, id);
      if (input) found.set(id, input);
    }
    return found;
  });
}

const taskKey = (ctx: TaskContext, route: string, itemId: string, version: string) =>
  `ctask:${ctx.run ?? "live"}:${route}:${itemId}:${version.slice(0, 16)}`;

/** 同一个键已有任务就不新建（未结束的等它，完成的直接读回结果）。 */
async function ensureTasks(ctx: TaskContext, options: TaskOptions, inputs: Map<string, TaskInput>): Promise<TaskRow[]> {
  return ctx.db.tx(async (t) => {
    const tasks: TaskRow[] = [];
    for (const [itemId, input] of inputs) {
      const key = taskKey(ctx, options.kind, itemId, input.version);
      await t.insert(
        "claude_tasks",
        {
          task_key: key,
          route: options.kind,
          item_id: itemId,
          status: "queued",
          input_version: input.version,
          created_at: ctx.now().toISOString(),
          fixture_run: ctx.run,
        },
        "on conflict do nothing",
      );
      const row = await t.one<TaskRow>(`select ${TASK_COLUMNS} from claude_tasks where task_key = $1`, [key]);
      if (row) tasks.push(row);
    }
    return tasks;
  });
}

const byIds = (ctx: TaskContext, ids: string[]) =>
  ctx.db.tx((t) => t.query<TaskRow>(`select ${TASK_COLUMNS} from claude_tasks where id = any($1::uuid[])`, [ids]));

/** 租约过期还在"在途"（进程中断）的按结果不明处理。 */
async function reclaimStale(ctx: TaskContext, tasks: TaskRow[]): Promise<void> {
  const stale = tasks.filter(
    (task) => task.status === "running" && task.batch_ref === null && task.claimed_until !== null && new Date(task.claimed_until) <= ctx.now(),
  );
  if (stale.length === 0) return;
  await ctx.db.tx(async (t) => {
    for (const task of stale) await markUnknown(t, task.id, ctx.now());
  });
}

function batchedSchema(schema: JsonSchema): JsonSchema {
  const item = schema as { properties?: Record<string, unknown>; required?: string[] };
  return {
    type: "object",
    properties: {
      items: {
        type: "array",
        items: {
          ...schema,
          properties: { id: { type: "string" }, ...item.properties },
          required: ["id", ...(item.required ?? [])],
        },
      },
    },
    required: ["items"],
  };
}

const outputsById = (output: unknown): Map<string, unknown> => {
  const items = (output as { items?: unknown })?.items;
  const list = Array.isArray(items) ? (items as Record<string, unknown>[]) : [];
  return new Map(
    list.filter((entry) => typeof entry?.id === "string").map(({ id, ...rest }) => [id as string, rest]),
  );
};

type Outcome = "continue" | "stop";

async function viaSubscription(
  ctx: TaskContext,
  options: TaskOptions,
  tasks: TaskRow[],
  inputs: Map<string, TaskInput>,
): Promise<void> {
  const route = CLAUDE_ROUTES[options.kind];
  if (!route.subscription) return;
  const row = await ctx.db.tx(readChannel);
  if (!channelOpen(row, ctx.now())) {
    ctx.note(`订阅通道停用（${row!.state}），排队`);
    await ctx.db.tx((t) => t.exec("update claude_tasks set error_kind = $2 where id = any($1::uuid[])", [tasks.map((x) => x.id), row!.state]));
    return;
  }
  if (row && row.state !== "ok") {
    await ctx.db.tx((t) => t.exec("update claude_sub_status set state = 'ok', recovers_at = null, reason = null where id = $1", [row.id]));
  }

  const batched = route.subscription.maxItemsPerCall > 1;
  const { groups, tooLong } = groupByBytes(tasks, route.subscription.maxItemsPerCall, (task) => inputs.get(task.item_id)!.input);
  if (tooLong.length > 0) ctx.note("正文过长，未发送");
  for (const group of groups) {
    const outcome = await subscriptionCall(ctx, options, group, inputs, batched);
    if (outcome === "stop") return;
  }
}

async function subscriptionCall(
  ctx: TaskContext,
  options: TaskOptions,
  group: TaskRow[],
  inputs: Map<string, TaskInput>,
  batched: boolean,
): Promise<Outcome> {
  const route = CLAUDE_ROUTES[options.kind].subscription!;
  const owner = randomUUID();
  const claimed = await ctx.db.tx((t) => claim(t, group.map((task) => task.id), { channel: "subscription", owner, now: ctx.now() }));
  if (claimed.length === 0) return "continue";
  const ids = claimed.map((task) => task.id);
  const texts = claimed.map((task) => ({ id: task.item_id, text: inputs.get(task.item_id)!.input }));
  const input = batched ? texts.map((entry) => `<资料 id="${entry.id}">\n${entry.text}\n</资料>`).join("\n\n") : texts[0]!.text;
  const context: ClaudeRequest = {
    route: options.kind,
    model: route.model,
    effort: route.effort,
    system: options.system ?? DEFAULT_SYSTEM,
    input,
    schema: batched ? batchedSchema(options.schema) : options.schema,
    maxTokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
    itemIds: claimed.map((task) => task.item_id),
    batched,
  };
  const ledger = await ctx.budget.subscriptionCall(`ctask:${options.kind}`);
  const taskId = claimed.length === 1
    ? claimed[0]!.task_key
    : `ctaskb:${createHash("sha256").update(claimed.map((task) => task.task_key).sort().join("\n")).digest("hex").slice(0, 40)}`;

  let response: RunResponse;
  try {
    response = await ctx.adapters.bridge.run(
      {
        taskId: taskId.slice(0, 240),
        attempt: Math.max(...claimed.map((task) => task.attempts)),
        route: options.kind,
        model: route.model,
        effort: route.effort,
        systemPrompt: context.system,
        input,
        schema: context.schema!,
        timeoutMs: BRIDGE_TIMEOUT_MS,
      },
      context,
    );
  } catch (error) {
    if (!(error instanceof BridgeUnavailable)) throw error;
    await ctx.budget.release(ledger);
    await ctx.db.tx((t) => putBack(t, ids, ctx.now(), null, "bridge_unavailable"));
    ctx.note("调用桥连不上，排队");
    return "stop";
  }

  if (response.ok) {
    const outputs = batched ? outputsById(response.structuredOutput) : new Map([[claimed[0]!.item_id, response.structuredOutput]]);
    let late = 0;
    await ctx.db.tx(async (t) => {
      for (const task of claimed) {
        if (!(await stillOwned(t, task.id, owner, ctx.now()))) {
          late += 1;
          await markUnknown(t, task.id, ctx.now());
          continue;
        }
        const output = outputs.get(task.item_id);
        if (!matchesSchema(options.schema, output)) {
          await markRejected(t, task.id, "invalid_output", ctx.now());
          continue;
        }
        await options.commit?.(t, { itemId: task.item_id, output });
        await markDone(t, task.id, output, ctx.now());
      }
      await t.exec("update budget_ledger set state = 'settled', settled_micro = $2, note = $3, settled_at = $4 where id = $1", [
        ledger,
        response.costMicroUsdEstimate ?? null,
        response.usage ? null : "用量异常",
        ctx.now().toISOString(),
      ]);
      await refreshChannel(t, ctx.run, ctx.now(), { state: "ok", recovers_at: null, last_success_at: ctx.now().toISOString() });
    });
    if (late > 0) ctx.note("迟到结果已丢弃");
    return "continue";
  }

  const kind = response.errorKind ?? "other";
  // 这几种没有启动命令行，不占次数。
  const started = !["busy", "window_closed", "daily_cap", "auth_failed", "usage_limit"].includes(kind);
  if (started) await ctx.budget.settleSubscription(ledger, response.costMicroUsdEstimate ?? null);
  else await ctx.budget.release(ledger);

  if (kind === "busy" || kind === "window_closed" || kind === "daily_cap") {
    await ctx.db.tx((t) => putBack(t, ids, ctx.now(), response.nextEligibleAt ?? null, kind));
    ctx.note(kind === "daily_cap" ? "今天的订阅次数已用完" : kind === "window_closed" ? "不在夜间窗口" : "调用桥忙");
    return "stop";
  }
  if (kind === "usage_limit" || kind === "auth_failed" || response.channelDisabled) {
    await ctx.db.tx((t) => putBack(t, ids, ctx.now(), response.nextEligibleAt ?? null, kind));
    const state: ChannelState = response.channelDisabled ?? (kind === "usage_limit" ? "usage_limit" : "auth_failed");
    await pauseChannel(ctx, state, response.nextEligibleAt ? new Date(response.nextEligibleAt) : null);
    ctx.note(state === "usage_limit" ? "订阅额度到上限，排队" : "订阅通道停用，排队");
    return "stop";
  }
  let failed = 0;
  await ctx.db.tx(async (t) => {
    for (const task of claimed) {
      if (kind === "timeout") {
        if ((await markUnknown(t, task.id, ctx.now())) === "held") ctx.note("结果不明三次，任务挂起");
        else ctx.note("结果不明，下轮再试");
      } else if ((await markRejected(t, task.id, kind, ctx.now())) === "failed") failed += 1;
    }
  });
  if (failed > 0) ctx.note("整理失败");
  // 命令行自己报的错（含模型不可用）连着两次失败才提醒一次（计划 1.17、CC-13）。
  if (failed > 0 && kind === "other") {
    await ctx.notify({
      kind: "failure",
      key: `claude-failed:${options.kind}:${ctx.now().toISOString().slice(0, 10)}`,
      title: "订阅整理失败",
      body: "命令行两次都没跑成。到“运行状态”页看原因。",
    });
  }
  return "continue";
}

async function viaApiSync(
  ctx: TaskContext,
  options: TaskOptions,
  tasks: TaskRow[],
  inputs: Map<string, TaskInput>,
): Promise<void> {
  for (const task of tasks) {
    const owner = randomUUID();
    const [claimed] = await ctx.db.tx((t) => claim(t, [task.id], { channel: "api", owner, now: ctx.now() }));
    if (!claimed) continue;
    const request = apiRequest(options, claimed, inputs.get(claimed.item_id)!);
    if (tooLongForHaiku(request.model, request.input)) {
      await ctx.db.tx((t) => putBack(t, [claimed.id], ctx.now(), null, "too_long"));
      ctx.note("正文过长，未发送");
      continue;
    }
    const reservation = await ctx.budget.reserve({
      service: "claude",
      amountMicro: claudeMaxCostMicro(request.model, estimateTokens(request.system + request.input), request.maxTokens),
      operation: `sync:${options.kind}`,
      key: `ctask:${claimed.id}:${claimed.attempts}`,
      purpose: options.purpose ?? defaultPurpose(options.kind),
    });
    if (!reservation.ok) {
      await ctx.db.tx((t) => putBack(t, [claimed.id], ctx.now(), null, "billing"));
      ctx.note(`预算不足，已跳过：${reservation.message}`);
      return;
    }
    const result = await ctx.adapters.claude.send(request);
    // 超时和认不出的结果可能已经计费：按预留结；被挡回来的记 0。
    const maybeBilled = result.ok || result.errorKind === "timeout" || result.errorKind === "other";
    const cost = result.usage ? claudeCostMicro(request.model, result.usage) : maybeBilled ? null : 0;
    // 单次调用的 5xx 也是暂时不可用（计划 1.9），排队。
    if (!result.ok && [...UNAVAILABLE_KINDS, "errored"].includes(result.errorKind)) {
      await ctx.budget.settle(reservation.id, cost);
      const later = result.retryAfterSeconds ? new Date(ctx.now().getTime() + result.retryAfterSeconds * 1000).toISOString() : null;
      await ctx.db.tx((t) => putBack(t, [claimed.id], ctx.now(), later, result.errorKind));
      ctx.note("Claude 暂时不可用，排队");
      return;
    }
    const followUp = await ctx.db.tx(async (t) => {
      if (!(await stillOwned(t, claimed.id, owner, ctx.now()))) {
        await markUnknown(t, claimed.id, ctx.now());
        ctx.note("迟到结果已丢弃");
      } else if (result.ok && !matchesSchema(options.schema, result.output)) {
        await markRejected(t, claimed.id, "invalid_output", ctx.now());
      } else if (result.ok) {
        await options.commit?.(t, { itemId: claimed.item_id, output: result.output });
        await markDone(t, claimed.id, result.output, ctx.now());
      } else if (result.errorKind === "timeout") await markUnknown(t, claimed.id, ctx.now());
      else await markRejected(t, claimed.id, result.errorKind, ctx.now());
      return ctx.budget.settleIn(t, reservation.id, cost);
    });
    await followUp();
  }
}

/** 整理超过一天排不出去（Claude 暂时不可用、调用桥连不上），提醒一次（计划 1.9）。 */
async function alertIfStuck(ctx: TaskContext): Promise<void> {
  const since = new Date(ctx.now().getTime() - 24 * 60 * 60_000).toISOString();
  const stuck = await ctx.db.tx((t) =>
    t.one(
      "select 1 as one from claude_tasks where status = 'queued' and error_kind = any($1) and created_at <= $2 limit 1",
      [[...UNAVAILABLE_KINDS, "errored", "busy"], since],
    ),
  );
  if (!stuck) return;
  await ctx.notify({
    kind: "failure",
    key: `claude-stuck:${ctx.now().toISOString().slice(0, 10)}`,
    title: "整理超过一天没有成功",
    body: "资料照常采集、存原文，整理在排队。到“运行状态”页看原因。",
  });
}

export async function runClaudeTasks(ctx: TaskContext, options: RunClaudeTasks): Promise<TaskResult[]> {
  const route = CLAUDE_ROUTES[options.kind];
  const backend: ClaudeBackend = options.backend ?? (route.subscription ? ctx.claudeBackend : "api");
  if (backend === "subscription") await processResumeRequests(ctx);

  const itemIds = [...new Set(options.itemIds)];
  const inputs = await loadInputs(ctx, options, itemIds);
  let tasks = await ensureTasks(ctx, options, inputs);
  const ids = tasks.map((task) => task.id);

  if (route.api.mode === "batch") {
    await recoverBatches(ctx, options, async (rows) => loadInputs(ctx, options, rows.map((task) => task.item_id)));
    await collectBatches(ctx, options);
  }
  await reclaimStale(ctx, tasks);
  tasks = await byIds(ctx, ids);

  // 切换通道：旧通道还有在途或结果不明的，先等它结束，期间不给新通道领新任务。
  const inFlight = await ctx.db.tx((t) =>
    t.query<{ id: string }>(
      "select id from claude_tasks where route = $1 and channel is not null and channel <> $2 and status in ('running', 'unknown')",
      [options.kind, backend],
    ),
  );
  const ready = tasks.filter((task) => eligible(task, ctx.now()));
  if (inFlight.length > 0) {
    const old = ready.filter((task) => task.status === "unknown" && task.channel !== backend);
    const subscription = old.filter((task) => task.channel === "subscription");
    if (subscription.length > 0) await viaSubscription(ctx, options, subscription, inputs);
    const api = old.filter((task) => task.channel === "api");
    if (api.length > 0 && route.api.mode === "batch") await submitBatch(ctx, options, api, inputs);
    else if (api.length > 0) await viaApiSync(ctx, options, api, inputs);
    if (ready.length > old.length) ctx.note("等旧通道的任务结束后再换通道");
  } else if (ready.length > 0) {
    if (backend === "subscription") await viaSubscription(ctx, options, ready, inputs);
    else if (route.api.mode === "batch") await submitBatch(ctx, options, ready, inputs);
    else await viaApiSync(ctx, options, ready, inputs);
  }
  if (backend === "subscription") await ctx.db.tx((t) => refreshChannel(t, ctx.run, ctx.now()));
  await alertIfStuck(ctx);

  const final = new Map((await byIds(ctx, ids)).map((task) => [task.item_id, task]));
  return itemIds.map((itemId): TaskResult => {
    const task = final.get(itemId);
    if (!task) return { itemId, ok: false, errorKind: "other", status: "failed" };
    if (task.status === "done") return { itemId, ok: true, output: task.result, status: task.status };
    return { itemId, ok: false, errorKind: task.error_kind ?? (task.status === "running" ? "busy" : undefined), status: task.status };
  });
}
