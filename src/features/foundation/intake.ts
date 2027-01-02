// 一条投喂写成一条资料和出处（地基样板任务和占位任务用；正式的去重和抽取由 collect 交付）。
import type { Tx } from "@/lib/db/types";
import type { FetchRequest, Handled } from "@/lib/queue/consume";

const firstLine = (text: string): string => (text.split("\n")[0] ?? "").slice(0, 60);

export async function itemFromRequest(t: Tx, run: string | null, request: FetchRequest, sourceName: string): Promise<Handled> {
  const upload = request.upload_id
    ? await t.one<{ filename: string; content_type: string; status: string }>(
        "select filename, content_type, status from uploads where id = $1",
        [request.upload_id],
      )
    : null;
  if (request.upload_id && upload?.status !== "complete") return { status: "rejected", reason: "上传不存在或没传完" };
  const source = request.source_name ?? sourceName;
  const row = await t.insert("items", {
    url: request.url,
    title: request.title ?? upload?.filename ?? request.url ?? firstLine(request.text ?? ""),
    body: request.text,
    upload_id: request.upload_id,
    media: upload ? (upload.content_type.startsWith("image/") ? "image" : "file") : "article",
    visibility: request.private ? "private" : "public",
    source_name: source,
    fixture_run: run,
  });
  const itemId = row!.id;
  await t.insert("item_origins", {
    item_id: itemId,
    adapter: "feed",
    source_name: source,
    method: `feed:${request.kind}`,
    url: request.url,
    topic_id: request.topic_id,
    fixture_run: run,
  });
  if (request.topic_id) {
    await t.exec("insert into item_topics (item_id, topic_id, fixture_run) select $1, id, $3 from topics where id = $2 on conflict do nothing", [
      itemId,
      request.topic_id,
      run,
    ]);
  }
  return { status: "done", itemId };
}
