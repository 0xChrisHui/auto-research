// POST /status/tasks：挂起的整理任务由维护者决定重排还是放弃（计划 1.9、1.17）。
import { z } from "zod";
import { maintainerForRoute } from "@/lib/auth/guard";
import { originRefused, sameOrigin } from "@/lib/auth/origin";
import { serverDb } from "@/lib/db/server";
import { databaseNotice, readBody } from "@/lib/http";

const Body = z.strictObject({ id: z.uuid(), action: z.enum(["requeue", "abandon"]) });

export const POST = databaseNotice(async (request: Request): Promise<Response> => {
  const me = await maintainerForRoute();
  if (me instanceof Response) return me;
  if (!sameOrigin(request)) return originRefused();
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  const fields =
    body.action === "requeue"
      ? "status = 'queued', attempts = 0, unknown_attempts = 0, invalid_attempts = 0, channel = null, claimed_by = null, claimed_until = null, " +
        "next_eligible_at = null, error_kind = null, reason = null, finished_at = null"
      : "status = 'failed', reason = '你选了放弃', finished_at = now()";
  const updated = await serverDb().tx(me.run, (t) =>
    t.exec(`update claude_tasks set ${fields}, updated_at = now() where id = $1 and status = 'held'`, [body.id]),
  );
  return Response.json({ message: updated > 0 ? (body.action === "requeue" ? "已重排" : "已放弃") : "这条任务已经处理过" });
});
