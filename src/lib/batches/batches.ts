// API 批次封装（W-11、计划 3.4"操作键"）：提交前写意图；拿到批次号补上；丢了号按时间窗和条数找回，
// 恰好一个认领、零个重提、多个挂起；结果写入、账本结算、状态推进在同一个事务里。
import { createHash, randomUUID } from "node:crypto";
import { ClaudeRejected, type ClaudeRequest } from "../adapters/claude/types.ts";
import { claudeCostMicro, claudeMaxCostMicro, estimateTokens, tooLongForHaiku } from "../budget/prices.ts";
import { CLAUDE_ROUTES, type ClaudeRouteName } from "../contracts/claude-routes.ts";
import { DEFAULT_MAX_TOKENS, DEFAULT_SYSTEM, type TaskContext, type TaskInput, type TaskOptions } from "./context.ts";
import { matchesSchema } from "./output.ts";
import { claim, markDone, markRejected, markUnknown, putBack, TASK_COLUMNS, UNAVAILABLE_KINDS, type TaskRow } from "./task-state.ts";

const WINDOW_MS = 10 * 60_000;
const BATCH_LEASE_MS = 30 * 24 * 60 * 60_000;
const BATCH_SIZE = 100;
/** 结果只保留 29 天（CL-09）：过了还没收到就当丢失，整批重排。 */
export const BATCH_RESULT_DAYS = 29;

export const batchExpired = (submittedAt: string, now: Date): boolean =>
  now.getTime() - new Date(submittedAt).getTime() > BATCH_RESULT_DAYS * 24 * 60 * 60_000;

/** 初筛走 API 时，份额过九成仍放行（计划 1.14）。 */
export const defaultPurpose = (kind: ClaudeRouteName) => (kind === "assess.triage" ? "triage" : "background");

/** 按整批上限能放下几条（CL-10：余额不够整批时只提交小批）。 */
export function fittingCount(costs: readonly number[], remainingMicro: number): number {
  let total = 0;
  let fit = 0;
  for (const cost of costs) {
    total += cost;
    if (total > remainingMicro) break;
    fit += 1;
  }
  return fit;
}

type BatchRow = {
  id: string;
  route: string;
  status: string;
  item_count: number;
  batch_id: string | null;
  ledger_id: string | null;
  model: string | null;
  intent_at: string;
  submitted_at: string | null;
};

const BATCH_COLUMNS = "id, route, status, item_count, batch_id, ledger_id, model, intent_at, submitted_at";

export function apiRequest(options: TaskOptions, task: Pick<TaskRow, "item_id">, input: TaskInput): ClaudeRequest {
  const route = CLAUDE_ROUTES[options.kind];
  return {
    route: options.kind,
    model: route.api.model,
    effort: route.api.effort,
    system: options.system ?? DEFAULT_SYSTEM,
    input: input.input,
    schema: options.schema,
    maxTokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
    itemIds: [task.item_id],
  };
}

const maxCost = (request: ClaudeRequest, batch: boolean) =>
  claudeMaxCostMicro(request.model, estimateTokens(request.system + request.input), request.maxTokens, { batch });

const operationKey = (route: string, tasks: TaskRow[]) =>
  `batch:${route}:${createHash("sha256").update(tasks.map((task) => task.task_key).sort().join("\n")).digest("hex").slice(0, 32)}`;

/** 返回 false：对方明确拒绝，批次作废、任务放回队列。结果不明的错误照常抛出，意图留着下一轮找回。 */
async function sendBatch(ctx: TaskContext, batch: string, requests: { customId: string; request: ClaudeRequest }[]): Promise<boolean> {
  let created: { id: string; createdAt: string };
  try {
    created = await ctx.adapters.claude.createBatch(requests);
  } catch (error) {
    if (!(error instanceof ClaudeRejected)) throw error;
    const followUp = await ctx.db.tx(async (t) => {
      await putBack(t, requests.map((entry) => entry.customId), ctx.now(), null, error.errorKind);
      const row = await t.one<{ ledger_id: string | null }>(
        "update batches set status = 'failed', error = $2, updated_at = now() where id = $1 returning ledger_id",
        [batch, error.message],
      );
      return row?.ledger_id ? ctx.budget.settleIn(t, row.ledger_id, 0) : null;
    });
    await followUp?.();
    ctx.note("Claude 暂时不可用，排队");
    return false;
  }
  await ctx.db.tx((t) =>
    t.exec("update batches set status = 'submitted', batch_id = $2, submitted_at = $3, error = null, updated_at = $3 where id = $1", [
      batch,
      created.id,
      ctx.now().toISOString(),
    ]),
  );
  return true;
}

/** 返回 false：预算不够或对方拒绝，任务放回队列。 */
export async function submitBatch(
  ctx: TaskContext,
  options: TaskOptions,
  tasks: TaskRow[],
  inputs: Map<string, TaskInput>,
): Promise<boolean> {
  const route = CLAUDE_ROUTES[options.kind];
  for (let start = 0; start < tasks.length; start += BATCH_SIZE) {
    let chunk = tasks.slice(start, start + BATCH_SIZE).filter((task) => {
      const tooLong = tooLongForHaiku(route.api.model, inputs.get(task.item_id)!.input);
      if (tooLong) ctx.note("正文过长，未发送");
      return !tooLong;
    });
    if (chunk.length === 0) continue;
    const usage = await ctx.budget.usage();
    const remaining = Math.min(usage.share.limitMicro - usage.share.usedMicro, usage.workspace.limitMicro - usage.workspace.usedMicro);
    const fit = fittingCount(
      chunk.map((task) => maxCost(apiRequest(options, task, inputs.get(task.item_id)!), true)),
      remaining,
    );
    // 一条都放不下时照常走预留，让它记下拒绝原因。
    if (fit > 0 && fit < chunk.length) {
      chunk = chunk.slice(0, fit);
      ctx.note("余额不够整批，只提交一部分");
    }
    const opKey = operationKey(options.kind, chunk);
    const now = ctx.now();
    const batchId = randomUUID();
    const inserted = await ctx.db.tx((t) =>
      t.insert(
        "batches",
        {
          id: batchId,
          route: options.kind,
          operation_key: opKey,
          status: "intent",
          item_count: chunk.length,
          item_ids: chunk.map((task) => task.item_id),
          model: route.api.model,
          intent_at: now.toISOString(),
          created_at: now.toISOString(),
          fixture_run: ctx.run,
        },
        "on conflict do nothing",
      ),
    );
    // 同一组资料已经有在途的批次。
    if (!inserted) continue;
    const claimed = await ctx.db.tx((t) =>
      claim(t, chunk.map((task) => task.id), { channel: "api", owner: batchId, now, leaseMs: BATCH_LEASE_MS, batchRef: batchId }),
    );
    const requests = claimed.map((task) => ({ customId: task.id, request: apiRequest(options, task, inputs.get(task.item_id)!) }));
    const reservation = await ctx.budget.reserve({
      service: "claude",
      amountMicro: requests.reduce((sum, entry) => sum + maxCost(entry.request, true), 0),
      operation: `batch:${options.kind}`,
      key: `batch:${batchId}`,
      purpose: options.purpose ?? defaultPurpose(options.kind),
    });
    if (!reservation.ok) {
      await ctx.db.tx(async (t) => {
        await putBack(t, claimed.map((task) => task.id), ctx.now(), null, "billing");
        await t.exec("update batches set status = 'failed', error = $2, updated_at = now() where id = $1", [batchId, reservation.message]);
      });
      ctx.note(`预算不足，未提交批次：${reservation.message}`);
      return false;
    }
    await ctx.db.tx((t) => t.exec("update batches set ledger_id = $2 where id = $1", [batchId, reservation.id]));
    if (options.simulate) {
      // 探针：对方收到了，本地没记下批次号（"twice" 模拟对方收了两份）。
      await ctx.adapters.claude.createBatch(requests);
      if (options.simulate === "lose-batch-id-twice") await ctx.adapters.claude.createBatch(requests);
      ctx.note("模拟批次号丢失");
      continue;
    }
    if (!(await sendBatch(ctx, batchId, requests))) return false;
    ctx.note("已提交批次");
  }
  return true;
}

/** 有意图、没批次号的：按时间窗和条数到对方那里找。 */
export async function recoverBatches(
  ctx: TaskContext,
  options: TaskOptions,
  loadInputs: (tasks: TaskRow[]) => Promise<Map<string, TaskInput>>,
): Promise<void> {
  const intents = await ctx.db.tx((t) =>
    t.query<BatchRow>(`select ${BATCH_COLUMNS} from batches where route = $1 and status = 'intent' and batch_id is null`, [options.kind]),
  );
  if (intents.length === 0) return;
  const remote = await ctx.adapters.claude.listBatches();
  const known = new Set(
    (await ctx.db.tx((t) => t.query<{ batch_id: string }>("select batch_id from batches where batch_id is not null"))).map((row) => row.batch_id),
  );
  for (const intent of intents) {
    const at = new Date(intent.intent_at).getTime();
    const candidates = remote.filter(
      (entry) => entry.total === intent.item_count && Math.abs(new Date(entry.createdAt).getTime() - at) <= WINDOW_MS && !known.has(entry.id),
    );
    if (candidates.length === 1) {
      const found = candidates[0]!;
      known.add(found.id);
      await ctx.db.tx((t) =>
        t.exec("update batches set status = 'submitted', batch_id = $2, submitted_at = $3, updated_at = now() where id = $1", [
          intent.id,
          found.id,
          found.createdAt,
        ]),
      );
    } else if (candidates.length === 0) {
      const tasks = await ctx.db.tx((t) =>
        t.query<TaskRow>(`select ${TASK_COLUMNS} from claude_tasks where batch_ref = $1 and status = 'running'`, [intent.id]),
      );
      if (tasks.length === 0) continue;
      const inputs = await loadInputs(tasks);
      const requests = tasks.map((task) => ({ customId: task.id, request: apiRequest(options, task, inputs.get(task.item_id)!) }));
      if (await sendBatch(ctx, intent.id, requests)) ctx.note("批次已重提");
    } else {
      await ctx.db.tx(async (t) => {
        await t.exec("update batches set status = 'held', error = '找到多个可能的批次', updated_at = now() where id = $1", [intent.id]);
        await t.exec(
          "update claude_tasks set status = 'held', claimed_by = null, claimed_until = null, updated_at = now() where batch_ref = $1 and status = 'running'",
          [intent.id],
        );
      });
      await ctx.notify({
        kind: "failure",
        key: `batch-held:${intent.id}`,
        title: "整理批次挂起：对不上批次号",
        body: "对方那里有多个可能的批次，不自动重提。在控制台核对后处理。",
      });
      ctx.note("批次挂起");
    }
  }
}

/** 超过结果保留期：整批重排，花费不明按预留记。 */
async function abandonBatch(ctx: TaskContext, batch: BatchRow): Promise<void> {
  const followUp = await ctx.db.tx(async (t) => {
    const tasks = await t.query<{ id: string }>("select id from claude_tasks where batch_ref = $1 and status = 'running'", [batch.id]);
    await putBack(t, tasks.map((task) => task.id), ctx.now(), null, "timeout");
    await t.exec("update batches set status = 'failed', error = '超过 29 天没收到结果，整批重排', updated_at = now() where id = $1", [batch.id]);
    return batch.ledger_id ? ctx.budget.settleIn(t, batch.ledger_id, null) : null;
  });
  await followUp?.();
  ctx.note("批次超过 29 天，整批重排");
}

/** 收已经跑完的批次。 */
export async function collectBatches(ctx: TaskContext, options: TaskOptions): Promise<void> {
  const pending = await ctx.db.tx((t) =>
    t.query<BatchRow>(`select ${BATCH_COLUMNS} from batches where route = $1 and status = 'submitted' order by seq`, [options.kind]),
  );
  for (const batch of pending) {
    const summary = await ctx.adapters.claude.retrieveBatch(batch.batch_id!);
    if (!summary.ended) {
      if (batch.submitted_at && batchExpired(batch.submitted_at, ctx.now())) await abandonBatch(ctx, batch);
      continue;
    }
    const results = await ctx.adapters.claude.batchResults(batch.batch_id!);
    const followUp = await ctx.db.tx(async (t) => {
      const locked = await t.one<{ status: string }>("select status from batches where id = $1 for update", [batch.id]);
      if (locked?.status !== "submitted") return null;
      const tasks = await t.query<TaskRow>(
        `select ${TASK_COLUMNS} from claude_tasks where batch_ref = $1 and status = 'running' for update`,
        [batch.id],
      );
      const byId = new Map(tasks.map((task) => [task.id, task]));
      let cost = 0;
      let anomaly = false;
      for (const { customId, result } of results) {
        if (result.usage) cost += claudeCostMicro(batch.model ?? CLAUDE_ROUTES[options.kind].api.model, result.usage, { batch: true });
        else if (result.ok) anomaly = true;
        const task = byId.get(customId);
        if (!task) continue;
        byId.delete(customId);
        if (result.ok && !matchesSchema(options.schema, result.output)) {
          await markRejected(t, task.id, "invalid_output", ctx.now());
        } else if (result.ok) {
          await options.commit?.(t, { itemId: task.item_id, output: result.output });
          await markDone(t, task.id, result.output, ctx.now());
        } else if (result.errorKind === "timeout") await markUnknown(t, task.id, ctx.now());
        else if (UNAVAILABLE_KINDS.includes(result.errorKind)) await putBack(t, [task.id], ctx.now(), null, result.errorKind);
        else await markRejected(t, task.id, result.errorKind, ctx.now());
      }
      // 结果里没有的条目按结果不明处理。
      for (const task of byId.values()) await markUnknown(t, task.id, ctx.now());
      await t.exec("update batches set status = 'collected', collected_at = $2, updated_at = $2 where id = $1", [
        batch.id,
        ctx.now().toISOString(),
      ]);
      return batch.ledger_id ? ctx.budget.settleIn(t, batch.ledger_id, anomaly ? null : cost) : null;
    });
    await followUp?.();
  }
}
