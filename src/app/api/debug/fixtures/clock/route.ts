// POST /api/debug/fixtures/clock（计划 3.5）：只对本运行编号的任务和请求拨钟。存的是偏移量，时间照常往前走。
import { z } from "zod";
import { validRun } from "@/lib/auth/config";
import { serverDb } from "@/lib/db/server";
import { fixtureGate } from "@/lib/fixtures/gate";
import { fixtureError, readBody } from "@/lib/fixtures/http";
import { ensureRun, writeSetting } from "@/lib/fixtures/runs";

const Body = z.strictObject({ run: z.string().refine(validRun, "运行编号不合规"), now: z.iso.datetime() });

export async function POST(request: Request): Promise<Response> {
  const refused = await fixtureGate(request);
  if (refused) return refused;
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  const offsetMs = Date.parse(body.now) - Date.now();
  try {
    await serverDb().tx(body.run, async (tx) => {
      await ensureRun(tx, body.run);
      await writeSetting(tx, body.run, "clock", { offsetMs });
    });
    return Response.json({ run: body.run, now: body.now });
  } catch (error) {
    return fixtureError(error);
  }
}
