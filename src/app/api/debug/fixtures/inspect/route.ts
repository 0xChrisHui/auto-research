// GET /api/debug/fixtures/inspect?run=&what=（计划 3.5）。what=identity、registry、manual-runs 不带 run。
import { validRun } from "@/lib/auth/config";
import { serverDb } from "@/lib/db/server";
import { fixtureGate } from "@/lib/fixtures/gate";
import { fixtureError } from "@/lib/fixtures/http";
import { databaseIdentity, inspectMockRecords, inspectTable, isInspectable } from "@/lib/fixtures/inspect";
import { listManualRuns } from "@/lib/fixtures/manual";
import { registryView } from "@/lib/registry";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const refused = await fixtureGate(request);
  if (refused) return refused;
  const params = new URL(request.url).searchParams;
  const what = params.get("what") ?? "";
  try {
    if (what === "identity") return Response.json(await databaseIdentity());
    if (what === "registry") return Response.json(registryView());
    if (what === "manual-runs") {
      const rows = await listManualRuns(serverDb());
      return Response.json({ count: rows.length, rows });
    }
    const run = params.get("run");
    if (!validRun(run)) return Response.json({ error: "bad_request", detail: "缺运行编号" }, { status: 400 });
    if (what === "adapter-calls" || what === "outbox") {
      const kind = what === "outbox" ? "outbox" : "call";
      return Response.json(await serverDb().tx(run, (tx) => inspectMockRecords(tx, kind)));
    }
    if (!isInspectable(what)) return Response.json({ error: "bad_request", detail: "what 不认识" }, { status: 400 });
    return Response.json(await serverDb().tx(run, (tx) => inspectTable(tx, what)));
  } catch (error) {
    return fixtureError(error);
  }
}
