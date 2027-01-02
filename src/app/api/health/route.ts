// 健康探针（附录 B.2）。?deep=1 只在开了深查的预览上响应，其余一律 404。
import { serverDb } from "@/lib/db/server";
import { deepBody, probeDatabase } from "@/lib/health";
import { healthDeepOpen } from "@/lib/runtime/environment";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  if (new URL(request.url).searchParams.get("deep") !== "1") return Response.json({ status: "ok" });
  if (!healthDeepOpen()) return new Response(null, { status: 404 });
  const db = serverDb();
  const status = await probeDatabase(db);
  return Response.json(deepBody(status, process.env, db.slotBinding()), { status: status === "ok" ? 200 : 503 });
}
