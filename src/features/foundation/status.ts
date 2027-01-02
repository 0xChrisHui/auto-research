// “运行状态”页要的数据（计划 3.1 第 2 项）：采集计划、能力开关、订阅通道、挂起任务、提醒、版本记录。只读。
import { SERVICE_LABEL } from "@/lib/budget/prices";
import type { CapabilityState } from "@/lib/contracts/registry";
import { serverDb } from "@/lib/db/server";
import { registry } from "@/lib/registry";
import { createContext } from "@/lib/runtime/context";
import { effectiveStrategy, type EffectiveStrategy } from "@/lib/strategy/effective";
import type { GateName } from "@/lib/gates/capability";

export type TopicPlan = { id: string; name: string; status: string; plan: EffectiveStrategy | null };

export type Notice = { service: string; label: string; reason: string; restorable: boolean };

export type CapabilityRow = { name: string; title: string; state: CapabilityState; detail?: string; notices: Notice[]; gate: GateName | null };

export type SubscriptionView = {
  backend: "api" | "subscription";
  mode: string;
  row: {
    state: string;
    usedToday: number;
    dailyCap: number;
    queued: number;
    oldestQueuedAt: string | null;
    tokenIssuedOn: string | null;
    lastSuccessAt: string | null;
    recoversAt: string | null;
    updatedAt: string;
  } | null;
  held: number;
  resume: { status: string; reason: string | null } | null;
};

export type HeldTask = { id: string; route: string; itemId: string | null; reason: string | null };

export type AlertView = { id: string; title: string; body: string; mailStatus: string; mailReason: string | null; createdAt: string };

export type ReleaseView = { id: string; commit: string; status: string; reason: string | null; at: string | null };

export type StatusView = {
  now: string;
  topics: TopicPlan[];
  capabilities: CapabilityRow[];
  others: Notice[];
  subscription: SubscriptionView;
  held: HeldTask[];
  alerts: AlertView[];
  releases: ReleaseView[];
};

/** 服务暂停归到哪一项能力；没归到的单列。 */
const SERVICE_CAPABILITY: Record<string, string> = {
  claude: "claude",
  voyage: "vector",
  exa: "search",
  brave: "search",
  jina: "extract",
  gemini: "video",
  xai: "x",
  resend: "mail",
};

const GATE_OF: Record<string, GateName> = { vector: "voyage_training_off", x: "x_smoke_passed" };

const notice = (row: { service: string; reason: string | null; paused_until: string | null }): Notice => {
  const site = row.service.startsWith("site:") ? row.service.slice(5) : null;
  const reason = row.reason ?? "已停用";
  return {
    service: row.service,
    label: site ?? SERVICE_LABEL[row.service] ?? row.service,
    reason,
    // 没写结束时间的、缺计费信息的，要人点“恢复”；按周期停的到时自动恢复。
    restorable: row.paused_until === null || reason.startsWith("缺计费信息"),
  };
};

export async function loadStatus(run: string | null): Promise<StatusView> {
  const context = await createContext({ run, db: serverDb() });
  const now = context.now();
  const data = await context.db.tx(async (t) => ({
    topics: await t.query<{ id: string; name: string; status: string; bounds: unknown }>(
      "select id, name, status, bounds from topics where status in ('pending', 'active', 'paused') order by created_at, name",
    ),
    runtime: await t.query<{ topic_id: string; version: number; content: unknown }>("select topic_id, version, content from strategy_runtime where active"),
    blocklist: await t.query<{ topic_id: string | null; kind: string; value: string }>("select topic_id, kind, value from blocklist where removed_at is null"),
    paused: await t.query<{ service: string; reason: string | null; paused_until: string | null }>(
      "select service, reason, paused_until from service_states where state = 'paused' and (paused_until is null or paused_until > $1) order by service",
      [now.toISOString()],
    ),
    channelDetail: await t.one<{
      state: string;
      used_today: number;
      daily_cap: number;
      queued: number;
      oldest_queued_at: string | null;
      token_issued_on: string | null;
      last_success_at: string | null;
      recovers_at: string | null;
      updated_at: string;
    }>(
      "select state, used_today, daily_cap, queued, oldest_queued_at, token_issued_on, last_success_at, recovers_at, updated_at " +
        "from claude_sub_status order by updated_at desc limit 1",
    ),
    resume: await t.one<{ status: string; result_reason: string | null }>(
      "select status, result_reason from claude_sub_resume_requests order by seq desc limit 1",
    ),
    held: await t.query<{ id: string; route: string; item_id: string | null; reason: string | null }>(
      "select id, route, item_id, reason from claude_tasks where status = 'held' order by seq limit 50",
    ),
    heldCount: (await t.one<{ count: number }>("select count(*)::int as count from claude_tasks where status = 'held'"))?.count ?? 0,
    alerts: await t.query<{ id: string; title: string; body: string; mail_status: string; mail_reason: string | null; created_at: string }>(
      "select id, title, body, mail_status, mail_reason, created_at from alerts order by seq desc limit 50",
    ),
    releases: await t.query<{ id: string; commit_sha: string; status: string; reason: string | null; switched_at: string | null }>(
      "select id, commit_sha, status, reason, switched_at from releases order by seq desc limit 5",
    ),
  }));

  const active = new Map(data.runtime.map((row) => [row.topic_id, row]));
  const topics = data.topics.map((topic) => ({
    id: topic.id,
    name: topic.name,
    status: topic.status,
    plan: effectiveStrategy({
      topicId: topic.id,
      bounds: topic.bounds,
      runtime: active.get(topic.id) ?? null,
      blocklist: data.blocklist.filter((entry) => entry.topic_id === null || entry.topic_id === topic.id),
    }),
  }));

  const notices = data.paused.map(notice);
  // 夹具可以覆盖本次运行的能力状态（例如“向量检索未配置”）。
  const overrides = (context.settings.capabilities ?? {}) as Record<string, CapabilityState | undefined>;
  const capabilities = await Promise.all(
    registry().capabilities.map(async (capability): Promise<CapabilityRow> => {
      const override = overrides[capability.name];
      const status = override ? { state: override } : await capability.status(context);
      const gate = GATE_OF[capability.name];
      return {
        name: capability.name,
        title: capability.title,
        state: status.state,
        detail: "detail" in status ? status.detail : undefined,
        notices: notices.filter((entry) => SERVICE_CAPABILITY[entry.service] === capability.name),
        gate: gate && !(await context.gates.isOpen(gate)) ? gate : null,
      };
    }),
  );
  const shown = new Set(capabilities.map((entry) => entry.name));
  const others = notices.filter((entry) => !shown.has(SERVICE_CAPABILITY[entry.service] ?? ""));

  const detail = data.channelDetail;
  return {
    now: now.toISOString(),
    topics,
    capabilities,
    others,
    subscription: {
      backend: context.claudeBackend,
      mode: context.adapters.mode,
      row: detail
        ? {
            state: detail.state,
            usedToday: detail.used_today,
            dailyCap: detail.daily_cap,
            queued: detail.queued,
            oldestQueuedAt: detail.oldest_queued_at,
            tokenIssuedOn: detail.token_issued_on,
            lastSuccessAt: detail.last_success_at,
            recoversAt: detail.recovers_at,
            updatedAt: detail.updated_at,
          }
        : null,
      held: data.heldCount,
      resume: data.resume ? { status: data.resume.status, reason: data.resume.result_reason } : null,
    },
    held: data.held.map((task) => ({ id: task.id, route: task.route, itemId: task.item_id, reason: task.reason })),
    alerts: data.alerts.map((alert) => ({
      id: alert.id,
      title: alert.title,
      body: alert.body,
      mailStatus: alert.mail_status,
      mailReason: alert.mail_reason,
      createdAt: alert.created_at,
    })),
    releases: data.releases.map((release) => ({
      id: release.id,
      commit: release.commit_sha,
      status: release.status,
      reason: release.reason,
      at: release.switched_at,
    })),
  };
}
