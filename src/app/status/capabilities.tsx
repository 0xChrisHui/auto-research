// 能力开关：每项能力一行，停用原因和要人点的按钮跟在行里；Claude 订阅通道单独一行（CR-002）。
import type { ReactNode } from "react";
import type { CapabilityRow, HeldTask, Notice, StatusView, SubscriptionView } from "@/features/foundation/status";
import type { CapabilityState } from "@/lib/contracts/registry";
import { formatDuration, formatUtc } from "@/lib/format";
import type { GateName } from "@/lib/gates/capability";
import { ActionButton } from "./action-button";

const STATE_TEXT: Record<CapabilityState, string> = {
  ok: "已开启",
  mock: "模拟",
  unconfigured: "未开启",
  disabled: "已关闭",
  paused: "已暂停",
};

const GATE_BUTTON: Record<GateName, string> = {
  voyage_training_off: "标记 Voyage 训练已关闭",
  x_smoke_passed: "标记 X 已通过小额实测",
};

const STALE_MS = 30 * 60_000;

const CHANNEL_STOPPED: Record<string, string> = {
  auth_failed: "订阅凭证失效",
  version_mismatch: "命令行版本和登记的不一致，已停用",
  config: "调用桥配置不对，已停用",
  cwd_config: "调用桥的工作目录里有项目设置，已停用",
  env_forbidden: "环境里带了 API key，已停用",
};

function Notices({ notices }: { notices: Notice[] }) {
  return notices.map((entry) => (
    <div key={entry.service} className="flex flex-wrap items-center gap-2 text-warning">
      <span>
        {entry.label}：{entry.reason}
      </span>
      {entry.restorable && <ActionButton path="/status/services/resume" body={{ service: entry.service }} label="恢复" />}
    </div>
  ));
}

function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li aria-label={title} className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm">
      {children}
    </li>
  );
}

function Capability({ row }: { row: CapabilityRow }) {
  const main = (row.state === "ok" || row.state === "disabled" || row.state === "paused") && row.detail ? row.detail : STATE_TEXT[row.state];
  const extra = row.state === "mock" || row.state === "unconfigured" ? row.detail : undefined;
  return (
    <Row title={row.title}>
      <p>
        <span>
          {row.title}：{main}
        </span>
        {extra && <span className="ml-2 text-muted-foreground">{extra}</span>}
      </p>
      <Notices notices={row.notices} />
      {row.gate && (
        <div>
          <ActionButton path="/status/gates" body={{ gate: row.gate }} label={GATE_BUTTON[row.gate]} />
        </div>
      )}
      {row.name === "claude" && (
        <div>
          <ActionButton path="/status/claude-check" label="检查 Claude 连接" />
        </div>
      )}
    </Row>
  );
}

function backendText(view: SubscriptionView): string {
  if (view.backend === "api") return view.mode === "mock" ? "API（模拟）" : "API";
  return view.mode === "mock" ? "订阅（模拟）" : "订阅";
}

function Subscription({ view, held, now }: { view: SubscriptionView; held: HeldTask[]; now: string }) {
  const row = view.row;
  const at = new Date(now).getTime();
  const limited = row?.state === "usage_limit" && row.recoversAt !== null && new Date(row.recoversAt).getTime() > at;
  const stopped = row ? CHANNEL_STOPPED[row.state] : undefined;
  return (
    <Row title="Claude 订阅通道">
      <p className="font-medium">Claude 订阅通道</p>
      <p>当前后端：{backendText(view)}</p>
      {limited && <p className="text-warning">已到订阅上限，恢复时间 {formatUtc(row.recoversAt)}（UTC）</p>}
      {stopped && <p className="text-destructive">{stopped}</p>}
      {row ? (
        <ul className="flex flex-col gap-1 text-muted-foreground">
          <li>
            今天已用 {row.usedToday} / {row.dailyCap}
          </li>
          <li>排队 {row.queued}</li>
          {row.oldestQueuedAt && <li>最老任务已等 {formatDuration(at - new Date(row.oldestQueuedAt).getTime())}</li>}
          <li>凭证签发日期 {row.tokenIssuedOn ?? "—"}</li>
          <li>最近一次成功 {formatUtc(row.lastSuccessAt)}</li>
          {at - new Date(row.updatedAt).getTime() > STALE_MS && <li>状态未更新（超过 30 分钟）</li>}
        </ul>
      ) : (
        <p className="text-muted-foreground">采集器还没写过状态。</p>
      )}
      <p>挂起的整理任务 {view.held}</p>
      {held.length > 0 && (
        <ul className="flex flex-col gap-2">
          {held.map((task) => (
            <li key={task.id} className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">
                {task.route} {task.itemId?.slice(0, 8)} {task.reason}
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <ActionButton path="/status/tasks" body={{ id: task.id, action: "requeue" }} label="重排" />
                <ActionButton path="/status/tasks" body={{ id: task.id, action: "abandon" }} label="放弃" />
              </span>
            </li>
          ))}
        </ul>
      )}
      {stopped && (
        <div className="flex flex-col gap-1">
          {view.resume?.status === "pending" ? (
            <p className="text-muted-foreground">已提交恢复请求，等采集器下一轮核对。</p>
          ) : (
            view.resume?.status === "rejected" && <p className="text-muted-foreground">上次核对没过：{view.resume.reason}</p>
          )}
          <div>
            <ActionButton path="/status/claude-sub/resume" label="恢复订阅通道" />
          </div>
        </div>
      )}
    </Row>
  );
}

export function CapabilitySection({ view }: { view: StatusView }) {
  return (
    <section aria-labelledby="capability-title" className="flex flex-col gap-2">
      <h2 id="capability-title" className="font-heading text-lg font-semibold">
        能力开关
      </h2>
      <ul className="flex flex-col gap-2">
        {view.capabilities.map((row) => (
          <Capability key={row.name} row={row} />
        ))}
        <Subscription view={view.subscription} held={view.held} now={view.now} />
        {view.others.length > 0 && (
          <Row title="其他服务">
            <Notices notices={view.others} />
          </Row>
        )}
      </ul>
    </section>
  );
}
