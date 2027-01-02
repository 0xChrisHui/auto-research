// GET /api/uploads/<id>（计划 1.12）：流式返回原文件，不受响应体上限限制。
import { maintainerForRoute } from "@/lib/auth/guard";
import { serverDb } from "@/lib/db/server";
import { isUuid } from "@/lib/http";
import { loadPart, uploadMeta, uploadStream } from "@/lib/uploads/store";

/** 这些类型可以直接在页面里打开；别的一律当附件下载。 */
const INLINE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf", "text/plain"]);

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const me = await maintainerForRoute();
  if (me instanceof Response) return me;
  const { id } = await params;
  const meta = isUuid(id) ? await serverDb().tx(me.run, (tx) => uploadMeta(tx, id)) : null;
  if (!meta || meta.status !== "complete") return Response.json({ error: "not_found" }, { status: 404 });
  const inline = INLINE.has(meta.type);
  return new Response(uploadStream((n) => serverDb().tx(me.run, (tx) => loadPart(tx, id, n))), {
    headers: {
      "content-type": inline ? meta.type : "application/octet-stream",
      "content-length": String(meta.size),
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(meta.filename)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
