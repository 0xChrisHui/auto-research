// 预算闸（计划 1.8、W-07）：付费调用先按最坏金额预留，调完按实际结算；计费周期（份额）和自然月（工作区、
// 服务上限）两条线任一到线就挡。实际超过预留的，这个服务本周期暂停。订阅通道按次记，不占金额份额。
import type { ServiceRefusal } from "../adapters/common.ts";
import type { NotifyInput } from "../alerts/notify.ts";
import type { Tx } from "../db/types.ts";
import type { EnvLike } from "../runtime/environment.ts";
import { CLAUDE_SHARE_MICRO, CLAUDE_WORKSPACE_CAP, SERVICE_LABEL, SERVICE_MONTHLY_CAPS } from "./prices.ts";

/** user：你发起的；triage：API 通道承担的初筛。份额过九成后只放这两类（计划 1.14）。 */
export type Purpose = "user" | "triage" | "background" | "experiment";

export const claudeTierAllows = (ratio: number, purpose: Purpose): boolean => ratio < 0.9 || purpose === "user" || purpose === "triage";

const REFUSAL: Record<ServiceRefusal, { reason: string; body: string }> = {
  auth: { reason: "密钥失效，已停用", body: "换好密钥后，在“运行状态”页点“恢复”。" },
  workspace: { reason: "密钥不属于本环境的工作区，已停用", body: "核对工作区 ID，换成那个工作区的密钥后，在“运行状态”页点“恢复”。" },
  month: { reason: "额度用完，本周期暂停", body: "下个周期自动恢复，期间不再调用这个服务。" },
  cycle: { reason: "额度用完，本周期暂停", body: "下个周期额度到账后自动恢复。" },
  gone: { reason: "接口已变，已停用", body: "按新接口改好代码后，在“运行状态”页点“恢复”。" },
  precondition: { reason: "账号条件不满足，已停用", body: "按服务商网页上的提示处理（开计费或手机验证）后，在“运行状态”页点“恢复”。" },
  unbilled: { reason: "缺计费信息，本周期暂停", body: "这次按预留金额记账。到服务商控制台核对花费后，在“运行状态”页点“恢复”。" },
};

export type ReserveInput = {
  service: string;
  amountMicro: number;
  operation: string;
  /** 同一个键只预留一次（重试、续跑）。 */
  key?: string;
  /** 用户发起的调用在 90% 以上还能用。 */
  purpose?: Purpose;
};

export type RefusalReason = "paused" | "share" | "workspace" | "cap" | "tier";

export type Reservation =
  | { ok: true; id: string; amountMicro: number }
  | { ok: false; reason: RefusalReason; message: string };

export type Line = { usedMicro: number; limitMicro: number };

export type BudgetUsage = {
  period: string;
  month: string;
  share: Line;
  workspace: Line;
  /** 两条线里先到的那个比例（0～1+）。 */
  ratio: number;
};

export type Budget = {
  reserve(input: ReserveInput): Promise<Reservation>;
  /** actualMicro 为 null：用量缺失或不合法，按预留记账，备注缺省"用量异常"。 */
  settle(id: string, actualMicro: number | null, note?: string): Promise<void>;
  /** 和业务结果放在同一个事务里结算（W-11）；返回的函数在提交后调用，发阈值提醒。 */
  settleIn(t: Tx, id: string, actualMicro: number | null, note?: string): Promise<() => Promise<void>>;
  release(id: string): Promise<void>;
  subscriptionCall(operation: string): Promise<string>;
  settleSubscription(id: string, costMicro: number | null): Promise<void>;
  /** 对方拒绝再调用（密钥失效、额度用完）：停掉这个服务，提醒一次。 */
  halt(service: string, refusal: ServiceRefusal): Promise<void>;
  usage(): Promise<BudgetUsage>;
};

export type BudgetDeps = {
  tx: <T>(work: (tx: Tx) => Promise<T>) => Promise<T>;
  run: string | null;
  env: EnvLike;
  now: () => Date;
  shareMicro?: number;
  reserveEstimate?: Record<string, number>;
  notify: (input: NotifyInput) => Promise<unknown>;
};

const pad = (value: number) => String(value).padStart(2, "0");
const monthKey = (date: Date) => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`;

const cycleDay = (env: EnvLike): number => {
  const day = Number(env.BUDGET_CYCLE_DAY ?? "1");
  return Number.isInteger(day) && day >= 1 && day <= 28 ? day : 1;
};

/** 计费周期键是周期起点所在的月份。 */
export function periodKey(date: Date, env: EnvLike): string {
  const day = cycleDay(env);
  return date.getUTCDate() >= day ? monthKey(date) : monthKey(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1)));
}

function periodEnd(date: Date, env: EnvLike): Date {
  const day = cycleDay(env);
  const month = date.getUTCDate() >= day ? date.getUTCMonth() + 1 : date.getUTCMonth();
  return new Date(Date.UTC(date.getUTCFullYear(), month, day));
}

const monthEnd = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));

export const deployEnv = (env: EnvLike): "prod" | "test" =>
  env.VERCEL_ENV === "production" || env.AR_ENV === "production" ? "prod" : "test";

const USED = "select coalesce(sum(coalesce(settled_micro, reserved_micro)), 0)::bigint as used from budget_ledger where state <> 'released' and kind = 'api' and service = $1";

/** 服务月上限是硬停：算上这次预留超过就挡（MM-08 等）。 */
export const overCap = (usedMicro: number, amountMicro: number, capMicro: number): boolean => usedMicro + amountMicro > capMicro;

export function createBudget(deps: BudgetDeps): Budget {
  const shareLimit = () => deps.shareMicro ?? CLAUDE_SHARE_MICRO;
  const workspaceLimit = () => CLAUDE_WORKSPACE_CAP[deployEnv(deps.env)];

  async function used(t: Tx, service: string, column: "period" | "month", value: string): Promise<number> {
    return (await t.one<{ used: number }>(`${USED} and ${column} = $2`, [service, value]))?.used ?? 0;
  }

  async function claudeLines(t: Tx): Promise<BudgetUsage> {
    const now = deps.now();
    const period = periodKey(now, deps.env);
    const month = monthKey(now);
    const share = { usedMicro: await used(t, "claude", "period", period), limitMicro: shareLimit() };
    const workspace = { usedMicro: await used(t, "claude", "month", month), limitMicro: workspaceLimit() };
    const ratio = Math.max(share.usedMicro / Math.max(1, share.limitMicro), workspace.usedMicro / Math.max(1, workspace.limitMicro));
    return { period, month, share, workspace, ratio };
  }

  /** until 为 null：一直停到人点恢复。 */
  async function pause(t: Tx, service: string, reason: string, until: Date | null): Promise<void> {
    const stamp = until?.toISOString() ?? null;
    const updated = await t.exec("update service_states set state = 'paused', reason = $2, paused_until = $3, updated_at = now() where service = $1", [
      service,
      reason,
      stamp,
    ]);
    if (updated === 0) {
      await t.insert("service_states", { service, state: "paused", reason, paused_until: stamp, fixture_run: deps.run });
    }
  }

  const label = (service: string) => SERVICE_LABEL[service] ?? service;

  /** 用到 70%、80%、100% 各提醒一次（去重键带周期）。 */
  async function thresholds(service: string, ratio: number, scope: string): Promise<void> {
    const name = service === "claude" ? "" : `（${label(service)}）`;
    if (ratio >= 0.7 && service === "claude") {
      await deps.notify({
        kind: "budget",
        key: `budget:70:${scope}`,
        title: "Claude 份额过了七成",
        body: "API 通道承担批量整理时，新进队的深读减半。",
      });
    }
    if (ratio >= 0.8) {
      await deps.notify({
        kind: "budget",
        key: `budget:80:${service}:${scope}`,
        title: `预算已用 80%${name}`,
        body: "接近本周期上限，超过后停相应的调用，已存的资料照常能看。",
      });
    }
    if (ratio >= 1) {
      await deps.notify({
        kind: "budget",
        key: `budget:100:${service}:${scope}`,
        title: `预算已用完${name}`,
        body: "本周期不再发起这类调用，下个周期自动恢复。",
      });
    }
  }

  async function settleRow(t: Tx, id: string, actualMicro: number | null, note?: string): Promise<() => Promise<void>> {
    const row = await t.one<{ service: string; reserved_micro: number; state: string }>(
      "select service, reserved_micro, state from budget_ledger where id = $1 for update",
      [id],
    );
    if (!row || row.state === "settled") return async () => {};
    const actual = actualMicro === null ? row.reserved_micro : Math.ceil(actualMicro);
    await t.exec("update budget_ledger set state = 'settled', settled_micro = $2, note = $3, settled_at = $4 where id = $1", [
      id,
      actual,
      note ?? (actualMicro === null ? "用量异常" : null),
      deps.now().toISOString(),
    ]);
    const overrun = actual > row.reserved_micro;
    if (overrun) {
      await pause(t, row.service, "实际花费超过预留", row.service === "claude" ? periodEnd(deps.now(), deps.env) : monthEnd(deps.now()));
    }
    const lines = row.service === "claude" ? await claudeLines(t) : null;
    const month = monthKey(deps.now());
    const cap = SERVICE_MONTHLY_CAPS[row.service] ?? 0;
    const ratio = lines ? lines.ratio : cap > 0 ? (await used(t, row.service, "month", month)) / cap : 0;
    const scope = lines ? lines.period : month;
    return async () => {
      if (overrun) {
        await deps.notify({
          kind: "budget",
          key: `budget:overrun:${row.service}:${scope}`,
          title: `${label(row.service)}实际花费超过预留`,
          body: "照实记账，这个服务本周期暂停新调用，下个周期自动恢复。",
        });
      }
      await thresholds(row.service, ratio, scope);
    };
  }

  return {
    async halt(service, refusal) {
      const now = deps.now();
      const until = refusal === "cycle" ? periodEnd(now, deps.env) : refusal === "month" || refusal === "unbilled" ? monthEnd(now) : null;
      const { reason, body } = REFUSAL[refusal];
      await deps.tx((t) => pause(t, service, reason, until));
      await deps.notify({
        kind: "failure",
        key: `halt:${service}:${until?.toISOString().slice(0, 10) ?? `${refusal}:${now.toISOString().slice(0, 10)}`}`,
        title: `${label(service)}：${reason}`,
        body: `${body}采集照常。`,
      });
    },

    async reserve(input) {
      const amount = Math.ceil(deps.reserveEstimate?.[input.service] ?? input.amountMicro);
      const outcome = await deps.tx(async (t): Promise<Reservation & { capHit?: boolean }> => {
        // 同一运行里的预留串行算，多个任务同时跑也不会一起冲过上限。
        await t.query("select pg_advisory_xact_lock(hashtextextended('budget:' || coalesce($1, ''), 0))", [deps.run]);
        const now = deps.now();
        if (input.key) {
          const existing = await t.one<{ id: string; reserved_micro: number }>(
            "select id, reserved_micro from budget_ledger where idempotency_key = $1 and state <> 'released'",
            [input.key],
          );
          if (existing) return { ok: true, id: existing.id, amountMicro: existing.reserved_micro };
        }
        const state = await t.one<{ paused_until: string | null }>(
          "select paused_until from service_states where service = $1 and state = 'paused'",
          [input.service],
        );
        if (state && (state.paused_until === null || new Date(state.paused_until) > now)) {
          return { ok: false, reason: "paused", message: `${label(input.service)}本周期暂停` };
        }
        const period = periodKey(now, deps.env);
        const month = monthKey(now);
        if (input.service === "claude") {
          const lines = await claudeLines(t);
          if (!claudeTierAllows(lines.ratio, input.purpose ?? "background")) {
            return { ok: false, reason: "tier", message: "份额过了九成，只留你的提问和初筛" };
          }
          if (lines.share.usedMicro + amount > lines.share.limitMicro) return { ok: false, reason: "share", message: "超过本周期份额" };
          if (lines.workspace.usedMicro + amount > lines.workspace.limitMicro) {
            return { ok: false, reason: "workspace", message: "超过本月工作区上限" };
          }
        } else {
          const cap = SERVICE_MONTHLY_CAPS[input.service] ?? 0;
          if (overCap(await used(t, input.service, "month", month), amount, cap)) {
            await pause(t, input.service, "本月花费到封顶", monthEnd(now));
            return { ok: false, reason: "cap", message: `${label(input.service)}本月花费到封顶`, capHit: true };
          }
        }
        const row = await t.insert("budget_ledger", {
          service: input.service,
          kind: "api",
          period,
          month,
          reserved_micro: amount,
          state: "reserved",
          operation: input.operation,
          env: deployEnv(deps.env),
          idempotency_key: input.key ?? null,
          created_at: now.toISOString(),
          fixture_run: deps.run,
        });
        return { ok: true, id: row!.id, amountMicro: amount };
      });
      if (!outcome.ok && outcome.reason === "cap") {
        await deps.notify({
          kind: "budget",
          key: `budget:cap:${input.service}:${monthKey(deps.now())}`,
          title: `${label(input.service)} 本月花费到封顶`,
          body: "这个服务本月停用，下个月自动恢复；别的来源照常。",
        });
      }
      return outcome;
    },

    async settle(id, actualMicro, note) {
      const followUp = await deps.tx((t) => settleRow(t, id, actualMicro, note));
      await followUp();
    },

    settleIn: settleRow,

    async release(id) {
      await deps.tx((t) => t.exec("update budget_ledger set state = 'released' where id = $1 and state = 'reserved'", [id]));
    },

    async subscriptionCall(operation) {
      return deps.tx(async (t) => {
        const now = deps.now();
        const row = await t.insert("budget_ledger", {
          service: "claude-subscription",
          kind: "subscription",
          period: periodKey(now, deps.env),
          month: monthKey(now),
          state: "reserved",
          operation,
          env: deployEnv(deps.env),
          created_at: now.toISOString(),
          fixture_run: deps.run,
        });
        return row!.id;
      });
    },

    async settleSubscription(id, costMicro) {
      await deps.tx((t) =>
        t.exec("update budget_ledger set state = 'settled', settled_micro = $2, note = $3, settled_at = $4 where id = $1", [
          id,
          costMicro,
          costMicro === null ? "用量异常" : null,
          deps.now().toISOString(),
        ]),
      );
    },

    usage: () => deps.tx(claudeLines),
  };
}
