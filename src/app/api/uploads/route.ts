// POST /api/uploads（计划 1.12）：报文件名、类型、总字节数（可带整体 sha256），返回上传编号和分片大小。
import { z } from "zod";
import { maintainerForRoute } from "@/lib/auth/guard";
import { crossSite, originRefused } from "@/lib/auth/origin";
import { serverDb } from "@/lib/db/server";
import { databaseNotice, readBody } from "@/lib/http";
import { createUpload } from "@/lib/uploads/store";

const Body = z.strictObject({
  filename: z.string().trim().min(1).max(200),
  contentType: z.string().max(100).regex(/^[\w.+-]+\/[\w.+-]+$/),
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
});

export const POST = databaseNotice(async (request: Request): Promise<Response> => {
  const me = await maintainerForRoute();
  if (me instanceof Response) return me;
  if (crossSite(request)) return originRefused();
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  const result = await serverDb().tx(me.run, (tx) => createUpload(tx, me.run, { ...body, owner: me.userId }));
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ id: result.id, partSize: result.partSize, parts: result.parts });
});
