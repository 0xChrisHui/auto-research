// /debug/sample 的投喂（样板链路）：写一条 sample 种类的投喂。地址不允许时不入队、不外呼。
import { z } from "zod";
import { maintainerForRoute } from "@/lib/auth/guard";
import { originRefused, sameOrigin } from "@/lib/auth/origin";
import { scoped } from "@/lib/db/scope";
import { serverDb } from "@/lib/db/server";
import { databaseNotice, readBody } from "@/lib/http";
import { AddressNotAllowed } from "@/lib/net/address";
import { enqueueFetchRequest, IntakeRejected } from "@/lib/queue/enqueue";
import { debugOpen } from "@/lib/runtime/environment";

const Body = z.union([z.strictObject({ url: z.string().min(1).max(4_000) }), z.strictObject({ uploadId: z.uuid() })]);

export const POST = databaseNotice(async (request: Request): Promise<Response> => {
  if (!debugOpen(process.env)) return new Response(null, { status: 404 });
  const me = await maintainerForRoute();
  if (me instanceof Response) return me;
  if (!sameOrigin(request)) return originRefused();
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  try {
    const result = await enqueueFetchRequest(scoped(serverDb(), me.run), { kind: "sample", ...body });
    return Response.json({ id: result.id, created: result.created }, { status: 202 });
  } catch (error) {
    if (error instanceof AddressNotAllowed) {
      return Response.json({ error: error.category === "协议" ? "只支持 http 和 https" : error.message }, { status: 422 });
    }
    if (error instanceof IntakeRejected) return Response.json({ error: error.message }, { status: 422 });
    throw error;
  }
});
