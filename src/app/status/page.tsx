// 运行状态（计划 3.1 第 2 项）：采集计划、能力开关和恢复按钮、最近提醒、版本切换记录。
import type { Metadata } from "next";
import { loadStatus, type AlertView, type ReleaseView } from "@/features/foundation/status";
import { requireMaintainerPage } from "@/lib/auth/guard";
import { formatUtc } from "@/lib/format";
import { CapabilitySection } from "./capabilities";
import { PlanSection } from "./plan";

export const metadata: Metadata = { title: "状态" };
export const dynamic = "force-dynamic";

const MAIL_TEXT: Record<string, string> = {
  pending: "邮件待发",
  sent: "邮件已发",
  failed: "邮件没发出去",
  uncertain: "不确定是否已发出",
  skipped: "未发邮件",
};

const RELEASE_TEXT: Record<string, string> = {
  switched: "已切换",
  kept_migration: "保持旧版本（迁移没成功）",
  kept_smoke: "保持旧版本（冒烟没过）",
  already_current: "已是当前版本",
  rolled_back: "已回退",
};

function Alerts({ alerts }: { alerts: AlertView[] }) {
  return (
    <section aria-labelledby="alerts-title" className="flex flex-col gap-2">
      <h2 id="alerts-title" className="font-heading text-lg font-semibold">
        最近提醒
      </h2>
      {alerts.length === 0 && <p className="text-sm text-muted-foreground">还没有提醒。</p>}
      <ul className="flex flex-col gap-2">
        {alerts.map((alert) => (
          <li key={alert.id} className="rounded-md border border-border p-3 text-sm">
            <p className="font-medium">{alert.title}</p>
            <p className="text-muted-foreground">{alert.body}</p>
            <p className="text-muted-foreground">
              {formatUtc(alert.createdAt)} · {alert.mailReason ?? MAIL_TEXT[alert.mailStatus] ?? alert.mailStatus}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Releases({ releases }: { releases: ReleaseView[] }) {
  return (
    <section aria-labelledby="releases-title" className="flex flex-col gap-2">
      <h2 id="releases-title" className="font-heading text-lg font-semibold">
        版本切换记录
      </h2>
      {releases.length === 0 && <p className="text-sm text-muted-foreground">还没有记录。</p>}
      <ul className="flex flex-col gap-1 text-sm">
        {releases.map((release) => (
          <li key={release.id}>
            {formatUtc(release.at)} · {release.commit.slice(0, 7)} · {RELEASE_TEXT[release.status] ?? release.status}
            {release.reason && <span className="text-muted-foreground"> · {release.reason}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function StatusPage() {
  const me = await requireMaintainerPage();
  const view = await loadStatus(me.run);
  return (
    <>
      <h1 className="font-heading text-2xl font-semibold">状态</h1>
      <PlanSection topics={view.topics} />
      <CapabilitySection view={view} />
      <Alerts alerts={view.alerts} />
      <Releases releases={view.releases} />
    </>
  );
}
