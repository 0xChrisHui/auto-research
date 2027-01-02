"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const never = () => () => {};

export type JobRow = { name: string; invocationId: string; blocked: string | null };

/** “后台任务”区（计划 3.5）：一个任务一行；能手动跑的点一次发一个请求，调用标识由服务端每次渲染时生成。 */
export function Jobs({ jobs }: { jobs: JobRow[] }) {
  const router = useRouter();
  const ready = useSyncExternalStore(never, () => true, () => false);
  const [busy, setBusy] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, string>>({});

  async function run(job: JobRow) {
    setBusy(job.name);
    setMessages((before) => ({ ...before, [job.name]: "" }));
    let text: string;
    try {
      const response = await fetch("/api/debug/manual/run-job", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ job: job.name, invocationId: job.invocationId }),
      });
      const data = (await response.json().catch(() => ({}))) as { message?: string; reason?: string; outcome?: string; error?: string };
      text = response.ok ? (data.reason ?? (data.outcome === "failed" ? "失败" : "完成")) : (data.message ?? data.error ?? `没成功（${response.status}）`);
      router.refresh();
    } catch {
      text = "没成功：网络出错";
    }
    setMessages((before) => ({ ...before, [job.name]: text }));
    setBusy(null);
  }

  return (
    <Table aria-label="后台任务列表">
      <TableHeader>
        <TableRow>
          <TableHead>任务</TableHead>
          <TableHead>操作</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {jobs.map((job) => (
          <TableRow key={job.name}>
            <TableCell>
              <span className="break-all">{job.name}</span>
            </TableCell>
            <TableCell>
              <div className="flex flex-col items-start gap-1">
                <Button type="button" variant="outline" size="sm" disabled={!ready || busy !== null || job.blocked !== null} onClick={() => run(job)}>
                  跑一次
                </Button>
                {job.blocked && <span className="text-sm text-muted-foreground">{job.blocked}</span>}
                <span role="status" className="text-sm text-muted-foreground">
                  {busy === job.name ? "正在跑" : messages[job.name]}
                </span>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
