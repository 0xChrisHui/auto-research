import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireMaintainerPage } from "@/lib/auth/guard";
import { serverDb } from "@/lib/db/server";
import { manualOpen } from "@/lib/fixtures/gate";
import { formatUtc } from "@/lib/format";
import { registry } from "@/lib/registry";
import type { ManualMode } from "@/lib/contracts/registry";
import { debugOpen, deployKind } from "@/lib/runtime/environment";
import { Jobs } from "./jobs";

export const metadata: Metadata = { title: "调试" };
export const dynamic = "force-dynamic";

const STATUS_TEXT: Record<string, string> = {
  running: "正在跑",
  success: "成功",
  failed: "失败",
  nothing_to_do: "没事可做",
  skipped: "跳过",
};

type RunRow = { id: string; job: string | null; kind: string; status: string; reason: string | null; started_at: string };

const BLOCKED: Record<Exclude<ManualMode, "allowed">, string> = {
  "local-only": "只在你电脑上跑",
  "sandbox-only": "要真实测试服务，这里不能点",
  disabled: "由采集器定时跑，这里不能点",
};

export default async function DebugPage() {
  // 生产和认不出的环境上这个页面不存在。
  if (!debugOpen(process.env)) notFound();
  const me = await requireMaintainerPage({ anonymous: "unauthorized" });
  const runs = await serverDb().tx(me.run, (tx) =>
    tx.query<RunRow>("select id, job, kind, status, reason, started_at from runs order by seq desc limit 50"),
  );
  const environment = deployKind(process.env) === "preview" ? "preview" : "本机";
  const marker = process.env.PREVIEW_SCOPE_MARKER?.trim() || "无";
  // 后台任务区只给人工入口的会话（计划 3.5）。
  const jobs =
    me.session === "manual" && (await manualOpen())
      ? registry().jobs.map((job) => {
          const mode = job.manual ?? "disabled";
          // 不定时的禁点任务是给自动测试用的探针。
          const reason = mode === "disabled" && !job.everyMinutes ? "只给自动测试用，这里不能点" : mode === "allowed" ? null : BLOCKED[mode];
          return { name: job.name, invocationId: randomUUID(), blocked: reason };
        })
      : null;

  return (
    <>
      <h1 className="font-heading text-2xl font-semibold">调试</h1>
      <div className="flex flex-col gap-1 text-sm">
        <p>环境：{environment}</p>
        <p>标记变量：{marker}</p>
      </div>
      {jobs && (
        <section aria-labelledby="jobs-title" className="flex flex-col gap-2">
          <h2 id="jobs-title" className="font-heading text-lg font-semibold">
            后台任务
          </h2>
          <Jobs jobs={jobs} />
        </section>
      )}
      <section aria-labelledby="runs-title" className="flex flex-col gap-2">
        <h2 id="runs-title" className="font-heading text-lg font-semibold">
          运行记录
        </h2>
        <Table aria-label="运行记录">
          <TableHeader>
            <TableRow>
              <TableHead>编号</TableHead>
              <TableHead>时间</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>原因</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.map((run) => (
              <TableRow key={run.id}>
                <TableCell>
                  {run.id.slice(0, 8)}
                  <span className="block text-xs text-muted-foreground">{run.job ?? run.kind}</span>
                </TableCell>
                <TableCell>{formatUtc(run.started_at)}</TableCell>
                <TableCell>{STATUS_TEXT[run.status] ?? run.status}</TableCell>
                <TableCell>{run.reason ?? ""}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {runs.length === 0 && <p className="text-sm text-muted-foreground">还没有运行记录。</p>}
      </section>
    </>
  );
}
