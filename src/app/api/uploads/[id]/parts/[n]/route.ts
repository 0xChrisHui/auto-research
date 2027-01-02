// PUT /api/uploads/<id>/parts/<n>（计划 1.12）：一片最多 3 MiB；同内容重传返回 200，内容不同 409。
import { maintainerForRoute } from "@/lib/auth/guard";
import { crossSite, originRefused } from "@/lib/auth/origin";
import { serverDb } from "@/lib/db/server";
import { databaseNotice, isUuid } from "@/lib/http";
import { PART_BYTES, putPart } from "@/lib/uploads/store";

export const PUT = databaseNotice(async (request: Request, { params }: { params: Promise<{ id: string; n: string }> }): Promise<Response> => {
  const me = await maintainerForRoute();
  if (me instanceof Response) return me;
  if (crossSite(request)) return originRefused();
  const { id, n } = await params;
  if (!isUuid(id) || !/^\d{1,4}$/.test(n)) return Response.json({ error: "没有这个上传" }, { status: 404 });
  // 先看声明的长度，超大的请求体不读进来。
  if (Number(request.headers.get("content-length") ?? 0) > PART_BYTES) return Response.json({ error: "分片超过 3 MB" }, { status: 413 });
  const data = Buffer.from(await request.arrayBuffer());
  const result = await serverDb().tx(me.run, (tx) => putPart(tx, me.run, id, Number(n), data, request.headers.get("x-part-sha256")));
  return result.ok ? Response.json({ ok: true }) : Response.json({ error: result.error }, { status: result.status });
});
