// POST /api/debug/fixtures/run-jobs（计划 3.5）：在进程内用 Mock 适配器跑登记的任务，只处理本运行编号的数据。
import { z } from "zod";
import { validRun } from "@/lib/auth/config";
import { adminDb } from "@/lib/db/admin";
import { serverDb } from "@/lib/db/server";
import { fixtureGate } from "@/lib/fixtures/gate";
import { fixtureError, readBody } from "@/lib/fixtures/http";
import { ensureRun } from "@/lib/fixtures/runs";
import { findJob } from "@/lib/registry";
import { runJob } from "@/lib/runner/run-job";

export const maxDuration = 300;

const Body = z.strictObject({
  run: z.string().refine(validRun, "运行编号不合规"),
  jobs: z.array(z.string()).min(1).max(20),
  payload: z.unknown().optional(),
});

export async function POST(request: Request): Promise<Response> {
  const refused = await fixtureGate(request);
  if (refused) return refused;
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  const definitions = body.jobs.map((name) => findJob(name));
  const unknown = body.jobs.filter((_, index) => !definitions[index]);
  if (unknown.length > 0) return Response.json({ error: "unknown_job", detail: unknown.join(",") }, { status: 400 });
  try {
    await serverDb().tx(body.run, (tx) => ensureRun(tx, body.run));
    const results = [];
    for (const job of definitions) {
      results.push(await runJob(job!, { db: adminDb(), run: body.run, forceMock: true, host: job!.host, payload: body.payload }));
    }
    return Response.json({ results: results.map(({ job, outcome, reason }) => ({ job, outcome, reason })) });
  } catch (error) {
    return fixtureError(error);
  }
}
