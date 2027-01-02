// POST /status/gates：维护者打开一个能力闸门（计划 1.10）。只能打开。
import { z } from "zod";
import { maintainerForRoute } from "@/lib/auth/guard";
import { originRefused, sameOrigin } from "@/lib/auth/origin";
import { serverDb } from "@/lib/db/server";
import { GATES, createGates } from "@/lib/gates/capability";
import { databaseNotice, readBody } from "@/lib/http";

const Body = z.strictObject({ gate: z.enum(GATES) });

export const POST = databaseNotice(async (request: Request): Promise<Response> => {
  const me = await maintainerForRoute();
  if (me instanceof Response) return me;
  if (!sameOrigin(request)) return originRefused();
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  await createGates({ tx: (work) => serverDb().tx(me.run, work), run: me.run, now: () => new Date() }).open(body.gate, me.userId);
  return Response.json({ message: "已打开" });
});
