// 地基的登记（计划 3.1 第 8 项、3.4）。
import { processResumeRequests, refreshChannel } from "@/lib/batches/channel";
import type { JobContext } from "@/lib/contracts/context";
import type { JobDefinition, JobResult, ModuleRegistration } from "@/lib/contracts/registry";
import { reapUploads } from "@/lib/uploads/store";
import { runAdapterSmoke } from "./adapter-smoke";
import { api, mcpTools } from "./api";
import { capabilities } from "./capabilities";
import { PLACEHOLDER_INGEST, runPlaceholderIngest } from "./placeholder-ingest";
import { batchProbe, budgetProbe, claudeSubProbe, localProbe, localReportProbe, notifyProbe, releaseProbe } from "./probes";
import { runSampleIngest, sampleAdapter } from "./sample";

/** 采集器每轮：处理恢复请求，向调用桥要状态写进库（网页不连服务器）。 */
async function syncSubscription(context: JobContext): Promise<JobResult> {
  if (context.claudeBackend !== "subscription") return { outcome: "nothing-to-do", reason: "批量整理走 API" };
  await processResumeRequests(context);
  const status = await context.adapters.bridge.ask({ op: "status" }).catch(() => null);
  const extra =
    status?.op === "status"
      ? {
          daily_cap: status.dailyCap,
          token_issued_on: status.tokenIssuedOn,
          cli_version: status.cliVersion,
          last_success_at: status.lastSuccessAt,
        }
      : {};
  await context.db.tx((t) => refreshChannel(t, context.run, context.now(), status?.op === "status" ? extra : {}));
  return { outcome: "done", reason: status?.op === "status" ? "已更新状态" : "调用桥没有应答" };
}

/** 回收超过 24 小时没传完的上传（计划 1.12）。 */
async function reapStaleUploads(context: JobContext): Promise<JobResult> {
  const removed = await context.db.tx(reapUploads);
  return removed > 0 ? { outcome: "done", reason: `回收 ${removed} 个未完成的上传` } : { outcome: "nothing-to-do", reason: "没有过期的上传" };
}

const probe = (name: string, run: JobDefinition["run"], options: Partial<JobDefinition> = {}): JobDefinition => ({
  name,
  host: "server",
  manual: "disabled",
  run,
  ...options,
});

export const registration: ModuleRegistration = {
  jobs: [
    { name: "foundation.sample-ingest", host: "server", manual: "allowed", run: runSampleIngest },
    { name: "foundation.claude-sub-sync", host: "server", everyMinutes: 15, manual: "disabled", run: syncSubscription },
    { name: "foundation.upload-reaper", host: "server", everyMinutes: 60, manual: "disabled", run: reapStaleUploads },
    { name: PLACEHOLDER_INGEST, host: "server", manual: "allowed", placeholder: true, run: runPlaceholderIngest },
    // 第 7 节的人工冒烟：只点名运行。
    { name: "foundation.adapter-smoke", host: "server", manual: "sandbox-only", timeoutMs: 600_000, run: runAdapterSmoke },
    probe("foundation.budget-probe", budgetProbe, { exclusive: false }),
    probe("foundation.batch-probe", batchProbe),
    probe("foundation.claude-sub-probe", claudeSubProbe),
    probe("foundation.release-probe", releaseProbe),
    probe("foundation.notify-probe", notifyProbe),
    probe("foundation.local-report-probe", localReportProbe),
    { name: "foundation.local-probe", host: "local", manual: "local-only", run: localProbe },
  ],
  sourceAdapters: [sampleAdapter],
  api,
  mcpTools,
  capabilities,
  queues: [
    { name: "fetch_requests:sample", consumer: "foundation.sample-ingest" },
    { name: "fetch_requests:text", consumer: PLACEHOLDER_INGEST, placeholder: true },
    { name: "fetch_requests:link", consumer: PLACEHOLDER_INGEST, placeholder: true },
    { name: "fetch_requests:file", consumer: PLACEHOLDER_INGEST, placeholder: true },
  ],
};
