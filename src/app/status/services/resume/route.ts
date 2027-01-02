// POST /status/services/resume：维护者处理好之后恢复一个停用的服务或站点（计划 1.9）。
import { z } from "zod";
import { maintainerForRoute } from "@/lib/auth/guard";
import { originRefused, sameOrigin } from "@/lib/auth/origin";
import { serverDb } from "@/lib/db/server";
import { databaseNotice, readBody } from "@/lib/http";

const Body = z.strictObject({ service: z.string().min(1).max(120) });

export const POST = databaseNotice(async (request: Request): Promise<Response> => {
  const me = await maintainerForRoute();
  if (me instanceof Response) return me;
  if (!sameOrigin(request)) return originRefused();
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  const updated = await serverDb().tx(me.run, (t) =>
    t.exec("update service_states set state = 'ok', reason = null, paused_until = null, updated_at = now() where service = $1 and state = 'paused'", [
      body.service,
    ]),
  );
  return Response.json({ message: updated > 0 ? "已恢复" : "没有需要恢复的" });
});
