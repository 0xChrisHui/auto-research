// POST /api/debug/manual/run-job（计划 3.5，CR-001）：/debug 的"跑一次"。要人工入口的会话；
// 和夹具 run-jobs、运行器用同一个函数、同一把锁；同一个调用标识重试返回原结果。
import { z } from "zod";
import { maintainerForRoute } from "@/lib/auth/guard";
import { originRefused, sameOrigin } from "@/lib/auth/origin";
import { adminDb } from "@/lib/db/admin";
import { manualOpen } from "@/lib/fixtures/gate";
import { databaseNotice, readBody } from "@/lib/http";
import { findJob } from "@/lib/registry";
import { runJob } from "@/lib/runner/run-job";

export const maxDuration = 300;

const Body = z.strictObject({ job: z.string().min(1).max(200), invocationId: z.uuid() });

export const POST = databaseNotice(async (request: Request): Promise<Response> => {
  if (!(await manualOpen())) return new Response(null, { status: 404 });
  const me = await maintainerForRoute();
  if (me instanceof Response) return me;
  if (me.session !== "manual" || me.run === null) return Response.json({ error: "manual_session_required" }, { status: 403 });
  if (!sameOrigin(request)) return originRefused();
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  const definition = findJob(body.job);
  if (definition?.manual !== "allowed") return Response.json({ error: "job_not_manual" }, { status: 403 });

  const result = await runJob(definition, {
    db: adminDb(),
    run: me.run,
    forceMock: true,
    host: definition.host,
    invocationId: body.invocationId,
  });
  if (result.outcome === "busy") return Response.json({ error: "正在跑", message: "正在跑" }, { status: 409 });
  return Response.json(result);
});
