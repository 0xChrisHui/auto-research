// POST /api/debug/fixtures/seed（计划 3.5）。
import { fixtureGate } from "@/lib/fixtures/gate";
import { fixtureError, readBody } from "@/lib/fixtures/http";
import { seed, SeedRequest } from "@/lib/fixtures/seed";
import { boardSeeders } from "@/lib/registry/fixtures";

export async function POST(request: Request): Promise<Response> {
  const refused = await fixtureGate(request);
  if (refused) return refused;
  const body = await readBody(request, SeedRequest);
  if (body instanceof Response) return body;
  try {
    return Response.json(await seed(body, boardSeeders()));
  } catch (error) {
    return fixtureError(error);
  }
}
