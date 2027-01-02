// POST /api/debug/fixtures/manual-ticket（计划 3.5，CR-001）：给人工验收签一个一次性入场链接。
import { z } from "zod";
import { validRun } from "@/lib/auth/config";
import { serverDb } from "@/lib/db/server";
import { fixtureGate, manualOpen } from "@/lib/fixtures/gate";
import { fixtureError, readBody } from "@/lib/fixtures/http";
import { issueTicket, ManualRunError } from "@/lib/fixtures/manual";
import { RunClosedError } from "@/lib/fixtures/runs";
import { boardCleaners } from "@/lib/registry/fixtures";

// 签发时顺带回收过期运行，清理要等在途租约。
export const maxDuration = 300;

const Body = z.strictObject({
  purpose: z.enum(["e2e", "f2"]),
  run: z.string().refine(validRun, "运行编号不合规").optional(),
  ciRun: z.string().max(100).optional(),
});

export async function POST(request: Request): Promise<Response> {
  const refused = await fixtureGate(request);
  if (refused) return refused;
  if (!(await manualOpen())) return new Response(null, { status: 404 });
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  try {
    const ticket = await issueTicket(serverDb(), { ...body, commit: process.env.VERCEL_GIT_COMMIT_SHA }, { cleaners: boardCleaners() });
    return Response.json(ticket);
  } catch (error) {
    if (error instanceof ManualRunError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof RunClosedError) return Response.json({ error: "run_closed" }, { status: 409 });
    return fixtureError(error);
  }
}
