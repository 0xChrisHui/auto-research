// POST /api/uploads/<id>/complete（计划 1.12）：按片号拼接核对整体 sha256；重复完成返回第一次的结果。
import { z } from "zod";
import { maintainerForRoute } from "@/lib/auth/guard";
import { crossSite, originRefused } from "@/lib/auth/origin";
import { serverDb } from "@/lib/db/server";
import { databaseNotice, isUuid, readBody } from "@/lib/http";
import { completeUpload } from "@/lib/uploads/store";

const Body = z.strictObject({ sha256: z.string().regex(/^[0-9a-fA-F]{64}$/).optional() });

export const POST = databaseNotice(async (request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> => {
  const me = await maintainerForRoute();
  if (me instanceof Response) return me;
  if (crossSite(request)) return originRefused();
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "没有这个上传" }, { status: 404 });
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  const result = await serverDb().tx(me.run, (tx) => completeUpload(tx, me.run, id, body.sha256, new Date()));
  return result.ok ? Response.json(result.upload) : Response.json({ error: result.error }, { status: result.status });
});
