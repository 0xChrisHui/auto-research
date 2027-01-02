// POST /api/debug/fixtures/cleanup（S-02）：按运行编号删，可以重复调用。
import { z } from "zod";
import { validRun } from "@/lib/auth/config";
import { cleanupRun } from "@/lib/fixtures/cleanup";
import { fixtureGate } from "@/lib/fixtures/gate";
import { fixtureError, readBody } from "@/lib/fixtures/http";
import { boardCleaners } from "@/lib/registry/fixtures";

export const maxDuration = 300;

const Body = z.strictObject({ run: z.string().refine(validRun, "运行编号不合规") });

export async function POST(request: Request): Promise<Response> {
  const refused = await fixtureGate(request);
  if (refused) return refused;
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  try {
    return Response.json(await cleanupRun(body.run, boardCleaners()));
  } catch (error) {
    return fixtureError(error);
  }
}
