// claude_tasks 的状态转换（计划 1.17 的表）。每个函数都在调用方的事务里做。
import type { Tx } from "../db/types.ts";

export type TaskStatus = "queued" | "running" | "done" | "retry" | "unknown" | "held" | "failed";

export type TaskRow = {
  id: string;
  task_key: string;
  route: string;
  item_id: string;
  channel: "subscription" | "api" | null;
  status: TaskStatus;
  attempts: number;
  unknown_attempts: number;
  invalid_attempts: number;
  claimed_by: string | null;
  claimed_until: string | null;
  next_eligible_at: string | null;
  result: unknown;
  error_kind: string | null;
  batch_ref: string | null;
};

export const TASK_COLUMNS =
  "id, task_key, route, item_id, channel, status, attempts, unknown_attempts, invalid_attempts, claimed_by, claimed_until, next_eligible_at, result, error_kind, batch_ref";

export const LEASE_MS = 30 * 60_000;
/** 结果不明第 3 次挂起；结构不对第 2 次记"整理失败"。 */
const MAX_UNKNOWN = 3;
const MAX_INVALID = 2;
/** 对方或账号这会儿用不了：放回队列，不算一次尝试。 */
export const UNAVAILABLE_KINDS = ["rate_limited", "overloaded", "billing", "auth_failed"];

const stamp = (now: Date) => now.toISOString();

export const eligible = (task: TaskRow, now: Date): boolean =>
  (task.status === "queued" || task.status === "retry" || task.status === "unknown") &&
  (task.next_eligible_at === null || new Date(task.next_eligible_at) <= now);

export async function claim(
  t: Tx,
  ids: string[],
  fields: { channel: "subscription" | "api"; owner: string; now: Date; leaseMs?: number; batchRef?: string },
): Promise<TaskRow[]> {
  return t.query<TaskRow>(
    `update claude_tasks set status = 'running', channel = $2, claimed_by = $3, claimed_until = $4, batch_ref = $5, attempts = attempts + 1, updated_at = $6 ` +
      `where id = any($1::uuid[]) and status in ('queued', 'retry', 'unknown') returning ${TASK_COLUMNS}`,
    [
      ids,
      fields.channel,
      fields.owner,
      stamp(new Date(fields.now.getTime() + (fields.leaseMs ?? LEASE_MS))),
      fields.batchRef ?? null,
      stamp(fields.now),
    ],
  );
}

/** 租约还在自己手里才算数（迟到的结果一律不提交）。 */
export async function stillOwned(t: Tx, id: string, owner: string, now: Date): Promise<boolean> {
  const row = await t.one<{ ok: boolean }>(
    "select (claimed_by = $2 and claimed_until > $3 and status = 'running') as ok from claude_tasks where id = $1 for update",
    [id, owner, stamp(now)],
  );
  return row?.ok === true;
}

export async function markDone(t: Tx, id: string, output: unknown, now: Date): Promise<void> {
  await t.exec(
    "update claude_tasks set status = 'done', result = $2, error_kind = null, reason = null, claimed_by = null, claimed_until = null, finished_at = $3, updated_at = $3 where id = $1",
    [id, JSON.stringify(output), stamp(now)],
  );
}

/** 不算一次尝试：通道忙、不在窗口、到上限、认证失败、连不上。 */
export async function putBack(t: Tx, ids: string[], now: Date, nextEligibleAt: string | null, errorKind: string): Promise<void> {
  await t.exec(
    "update claude_tasks set status = 'queued', attempts = greatest(attempts - 1, 0), claimed_by = null, claimed_until = null, batch_ref = null, " +
      "next_eligible_at = $2, error_kind = $3, updated_at = $4 where id = any($1::uuid[])",
    [ids, nextEligibleAt, errorKind, stamp(now)],
  );
}

export async function markUnknown(t: Tx, id: string, now: Date): Promise<TaskStatus> {
  const row = await t.one<{ status: TaskStatus }>(
    "update claude_tasks set unknown_attempts = unknown_attempts + 1, " +
      `status = case when unknown_attempts + 1 >= ${MAX_UNKNOWN} then 'held' else 'unknown' end, ` +
      "error_kind = 'timeout', claimed_by = null, claimed_until = null, next_eligible_at = null, updated_at = $2 where id = $1 returning status",
    [id, stamp(now)],
  );
  return row?.status ?? "unknown";
}

export async function markRejected(t: Tx, id: string, errorKind: string, now: Date): Promise<TaskStatus> {
  // 对方认定请求本身不对的，原样重发只会再失败，直接记失败。
  const limit = errorKind === "invalid_request" ? 1 : MAX_INVALID;
  const row = await t.one<{ status: TaskStatus }>(
    "update claude_tasks set invalid_attempts = invalid_attempts + 1, " +
      `status = case when invalid_attempts + 1 >= ${limit} then 'failed' else 'retry' end, ` +
      `reason = case when invalid_attempts + 1 >= ${limit} then '整理失败' else '整理失败，下轮重排' end, ` +
      "error_kind = $2, claimed_by = null, claimed_until = null, batch_ref = null, next_eligible_at = null, updated_at = $3 where id = $1 returning status",
    [id, errorKind, stamp(now)],
  );
  return row?.status ?? "retry";
}
