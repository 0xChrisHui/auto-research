// GET /api/uploads/<id>/meta（计划 1.12）：大小、类型、sha256。
import { maintainerForRoute } from "@/lib/auth/guard";
import { serverDb } from "@/lib/db/server";
import { isUuid } from "@/lib/http";
import { uploadMeta } from "@/lib/uploads/store";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const me = await maintainerForRoute();
  if (me instanceof Response) return me;
  const { id } = await params;
  const meta = isUuid(id) ? await serverDb().tx(me.run, (tx) => uploadMeta(tx, id)) : null;
  return meta ? Response.json(meta) : Response.json({ error: "not_found" }, { status: 404 });
}
