// 本机任务上报状态（计划 3.1 第 8 项 local-report）：记进运行记录，需要人处理的发提醒。
import { z } from "zod";
import type { Context } from "../contracts/context.ts";

export const LocalReport = z.strictObject({
  kind: z.enum(["site", "job"]),
  name: z.string().min(1).max(100),
  state: z.enum(["ok", "relogin_required", "paused", "failed"]),
  reason: z.string().max(300).optional(),
});

export type LocalReport = z.infer<typeof LocalReport>;

const TEXT: Record<LocalReport["state"], string> = { ok: "正常", relogin_required: "需要重新登录", paused: "已暂停", failed: "失败" };

export async function reportLocalStatus(context: Context, report: LocalReport): Promise<void> {
  const now = context.now().toISOString();
  await context.db.tx((t) =>
    t.insert("runs", {
      kind: "local_report",
      job: `local:${report.name}`,
      status: report.state === "ok" ? "success" : "failed",
      reason: `${TEXT[report.state]}${report.reason ? `：${report.reason}` : ""}`,
      started_at: now,
      finished_at: now,
      fixture_run: context.run,
    }),
  );
  if (report.state === "ok") return;
  const day = now.slice(0, 10);
  await context.notify({
    kind: report.state === "relogin_required" ? "relogin" : "failure",
    key: `local:${report.kind}:${report.name}:${report.state}:${day}`,
    title: `${TEXT[report.state]}：${report.name}`,
    body: report.reason ?? "本机任务上报。处理好之后在状态页点恢复。",
  });
}
