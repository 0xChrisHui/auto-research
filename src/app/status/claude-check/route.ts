// POST /status/claude-check：维护者点“检查 Claude 连接”。real-chain 适配器可以带自己的引用编号；
// 它是脚本请求，不带 Origin，所以和上传接口一样只拒绝跨站的 Origin。
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { checkClaudeConnection } from "@/features/foundation/claude-check";
import { maintainerForRoute } from "@/lib/auth/guard";
import { crossSite, originRefused } from "@/lib/auth/origin";
import { serverDb } from "@/lib/db/server";
import { databaseNotice, readBody } from "@/lib/http";
import { createContext } from "@/lib/runtime/context";

export const maxDuration = 300;

const Body = z.strictObject({ ref: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/i).optional() });

export const POST = databaseNotice(async (request: Request): Promise<Response> => {
  const me = await maintainerForRoute();
  if (me instanceof Response) return me;
  if (crossSite(request)) return originRefused();
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  const context = await createContext({ run: me.run, db: serverDb() });
  return Response.json(await checkClaudeConnection(context, body.ref ?? `cc-${randomUUID()}`));
});
