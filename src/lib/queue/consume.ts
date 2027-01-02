// 投喂队列的消费（计划 3.1 第 8 项）：逐条领取（带租约），处理完写状态。时间用任务上下文的时钟。
import type { Row, Tx } from "../db/types.ts";
import { AddressNotAllowed } from "../net/address.ts";
import type { FetchKind, QueueContext } from "./enqueue.ts";

export type FetchRequest = Row<"fetch_requests">;

const CLAIM_MS = 5 * 60_000;

export type Handled = { status: "done" | "rejected" | "link_only" | "failed"; reason?: string; itemId?: string | null };

export async function claimFetchRequest(t: Tx, kinds: readonly FetchKind[], owner: string, now: Date): Promise<FetchRequest | null> {
  return t.one<FetchRequest>(
    "update fetch_requests set claimed_by = $2, claimed_until = $4, attempts = attempts + 1 where id = (" +
      "select id from fetch_requests where kind = any($1::text[]) and status = 'queued' and (claimed_until is null or claimed_until <= $3) " +
      "order by seq limit 1 for update skip locked) returning *",
    [kinds, owner, now.toISOString(), new Date(now.getTime() + CLAIM_MS).toISOString()],
  );
}

/** 只有还拿着这条租约的人能写结果；返回 false 表示租约已经被别人领走。 */
export async function finishFetchRequest(t: Tx, id: string, owner: string, handled: Handled, now: Date): Promise<boolean> {
  const updated = await t.exec(
    "update fetch_requests set status = $3, reason = $4, item_id = $5, processed_at = $6, claimed_by = null, claimed_until = null " +
      "where id = $1 and claimed_by = $2 and status = 'queued'",
    [id, owner, handled.status, handled.reason ?? null, handled.itemId ?? null, now.toISOString()],
  );
  return updated === 1;
}

class LeaseLost extends Error {}

export type Consumed = { done: number; rejected: number; failed: number };

/**
 * 处理排队中的投喂直到队列空或到时限。handle 在写结果的同一个事务里做业务写入：
 * 租约被别人领走时整个事务回滚，不会写出两份。
 */
export async function consumeFetchRequests(
  context: QueueContext & { now(): Date },
  kinds: readonly FetchKind[],
  owner: string,
  handle: (t: Tx, request: FetchRequest) => Promise<Handled>,
  deadline: Date,
): Promise<Consumed> {
  const consumed: Consumed = { done: 0, rejected: 0, failed: 0 };
  while (Date.now() < deadline.getTime()) {
    const request = await context.db.tx((t) => claimFetchRequest(t, kinds, owner, context.now()));
    if (!request) break;
    try {
      const status = await context.db.tx(async (t) => {
        const handled = await handle(t, request);
        if (!(await finishFetchRequest(t, request.id, owner, handled, context.now()))) throw new LeaseLost();
        return handled.status;
      });
      if (status === "rejected") consumed.rejected += 1;
      else if (status === "failed") consumed.failed += 1;
      else consumed.done += 1;
    } catch (error) {
      if (error instanceof LeaseLost) continue;
      const rejected = error instanceof AddressNotAllowed;
      // 只记我们自己写的原因；别的错误原文可能带数据。
      const handled: Handled = { status: rejected ? "rejected" : "failed", reason: rejected ? error.message : "处理出错" };
      await context.db.tx((t) => finishFetchRequest(t, request.id, owner, handled, context.now()));
      if (rejected) consumed.rejected += 1;
      else consumed.failed += 1;
    }
  }
  return consumed;
}
