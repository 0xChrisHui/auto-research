// 订阅通道状态（claude_sub_status，每个运行一行；计划 1.17"状态和恢复怎么连起来"）。
import type { NotifyInput } from "../alerts/notify.ts";
import type { Bridge } from "../adapters/claude/subscription.ts";
import type { Tx } from "../db/types.ts";

export type ChannelState = "ok" | "usage_limit" | "auth_failed" | "version_mismatch" | "config" | "cwd_config" | "env_forbidden";

export const DEFAULT_DAILY_CAP = 150;

export type ChannelRow = {
  id: string;
  state: ChannelState;
  recovers_at: string | null;
  updated_at: string;
  daily_cap: number;
};

export type ChannelContext = {
  run: string | null;
  now(): Date;
  db: { tx<T>(work: (tx: Tx) => Promise<T>): Promise<T> };
  adapters: { bridge: Bridge };
  notify(input: NotifyInput): Promise<unknown>;
};

export const readChannel = (t: Tx) =>
  t.one<ChannelRow>("select id, state, recovers_at, updated_at, daily_cap from claude_sub_status order by updated_at desc limit 1");

export async function writeChannel(t: Tx, run: string | null, fields: Record<string, unknown>): Promise<void> {
  const row = await readChannel(t);
  const entries = Object.entries(fields);
  if (row) {
    await t.exec(
      `update claude_sub_status set ${entries.map(([column], index) => `${column} = $${index + 2}`).join(", ")} where id = $1`,
      [row.id, ...entries.map(([, value]) => value)],
    );
  } else {
    await t.insert("claude_sub_status", { daily_cap: DEFAULT_DAILY_CAP, ...fields, fixture_run: run });
  }
}

/** 到上限的通道过了恢复时间自动放开；认证失败等要人恢复。 */
export function channelOpen(row: Pick<ChannelRow, "state" | "recovers_at"> | null, now: Date): boolean {
  if (!row || row.state === "ok") return true;
  return row.state === "usage_limit" && row.recovers_at !== null && new Date(row.recovers_at) <= now;
}

/** 处理网页写下的恢复请求：桥重新核对认证和版本，通过才放开。 */
export async function processResumeRequests(ctx: ChannelContext): Promise<void> {
  const pending = await ctx.db.tx((t) =>
    t.query<{ id: string }>("select id from claude_sub_resume_requests where status = 'pending' order by seq"),
  );
  if (pending.length === 0) return;
  let ok = false;
  let reason: string | null = null;
  try {
    const response = await ctx.adapters.bridge.ask({ op: "verify" });
    ok = response.op === "verify" && response.ok;
    reason = response.op === "verify" ? response.reason : "bridge_error";
  } catch {
    reason = "bridge_unreachable";
  }
  await ctx.db.tx(async (t) => {
    for (const request of pending) {
      await t.exec("update claude_sub_resume_requests set status = $2, result_reason = $3, processed_at = $4 where id = $1", [
        request.id,
        ok ? "verified" : "rejected",
        reason,
        ctx.now().toISOString(),
      ]);
    }
    if (ok) await writeChannel(t, ctx.run, { state: "ok", recovers_at: null, reason: null, updated_at: ctx.now().toISOString() });
  });
}

/** 今天已用次数、排队数、最老任务等待时间，随每轮写进状态行。 */
export async function refreshChannel(t: Tx, run: string | null, now: Date, extra: Record<string, unknown> = {}): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  const stats = await t.one<{ used: number; queued: number; oldest: string | null }>(
    "select (select count(*) from budget_ledger where kind = 'subscription' and state <> 'released' and created_at >= $1)::int as used, " +
      "(select count(*) from claude_tasks where status in ('queued', 'retry', 'unknown'))::int as queued, " +
      "(select min(created_at) from claude_tasks where status in ('queued', 'retry', 'unknown')) as oldest",
    [`${day}T00:00:00Z`],
  );
  await writeChannel(t, run, {
    used_today: stats?.used ?? 0,
    queued: stats?.queued ?? 0,
    oldest_queued_at: stats?.oldest ?? null,
    updated_at: now.toISOString(),
    ...extra,
  });
}

export async function pauseChannel(ctx: ChannelContext, state: ChannelState, recoversAt: Date | null): Promise<void> {
  await ctx.db.tx((t) =>
    writeChannel(t, ctx.run, { state, recovers_at: recoversAt?.toISOString() ?? null, reason: state, updated_at: ctx.now().toISOString() }),
  );
  const day = ctx.now().toISOString().slice(0, 10);
  if (state === "usage_limit") {
    await ctx.notify({
      kind: "failure",
      key: `claude-sub:limit:${recoversAt?.toISOString() ?? day}`,
      title: "Claude 订阅额度到上限",
      body: "资料照常采集，整理排队，恢复时间之后的夜间窗口继续。",
    });
  } else {
    await ctx.notify({
      kind: "failure",
      key: `claude-sub:${state}:${day}`,
      title: state === "auth_failed" ? "Claude 订阅凭证失效" : "Claude 订阅通道停用",
      body: "处理好之后在状态页点“恢复订阅通道”。",
    });
  }
}
