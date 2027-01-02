// 占位投喂任务（计划 3.1 第 8 项、W-04）：collect 交付前把文字、链接、文件投喂写成资料（不去重），只给开发回馈。
import { randomUUID } from "node:crypto";
import type { JobContext } from "@/lib/contracts/context";
import type { JobResult } from "@/lib/contracts/registry";
import { consumeFetchRequests } from "@/lib/queue/consume";
import type { FetchKind } from "@/lib/queue/enqueue";
import { itemFromRequest } from "./intake";

export const PLACEHOLDER_INGEST = "foundation.placeholder-ingest";

export async function runPlaceholderIngest(context: JobContext): Promise<JobResult> {
  // 只处理还归本任务的种类：collect 登记消费者以后这里就让出来。动态导入避开登记表的循环引用。
  const { registry } = await import("@/lib/registry");
  const kinds = registry()
    .queues.filter((queue) => queue.consumer === PLACEHOLDER_INGEST)
    .map((queue) => queue.name.replace("fetch_requests:", "") as FetchKind);
  if (kinds.length === 0) return { outcome: "nothing-to-do", reason: "投喂已经由别的任务处理" };
  const consumed = await consumeFetchRequests(
    context,
    kinds,
    context.invocationId ?? randomUUID(),
    (t, request) => itemFromRequest(t, context.run, request, "投喂"),
    context.deadline,
  );
  if (consumed.rejected + consumed.failed > 0) context.note(`有 ${consumed.rejected + consumed.failed} 条投喂没处理成`);
  return consumed.done > 0 ? { outcome: "done", reason: `处理 ${consumed.done} 条投喂` } : { outcome: "nothing-to-do", reason: "没有排队的投喂" };
}
