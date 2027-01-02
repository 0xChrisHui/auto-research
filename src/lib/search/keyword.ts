// 关键词检索（地基占位和 /debug/sample 用）：标题、链接、正文做子串匹配。正式检索由 library 交付。
import type { Tx } from "../db/types.ts";

export type SearchHit = {
  itemId: string;
  title: string;
  url: string;
  credibility: string;
  topics: string[];
  snippet: string;
  kind: "item" | "note";
};

type Row = {
  id: string;
  title: string;
  url: string | null;
  upload_id: string | null;
  credibility: string | null;
  summary: string | null;
  body: string | null;
  topics: string[];
};

const SELECT =
  "select i.id, i.title, i.url, i.upload_id, i.credibility, i.summary, i.body, " +
  "coalesce((select json_agg(t.name order by t.name) from item_topics it join topics t on t.id = it.topic_id where it.item_id = i.id), '[]') as topics " +
  "from items i where i.state not in ('hidden', 'blocked')";

const hit = (row: Row): SearchHit => ({
  itemId: row.id,
  title: row.title,
  // 上传的文件没有外链，给读回地址。
  url: row.url ?? (row.upload_id ? `/api/uploads/${row.upload_id}` : ""),
  credibility: row.credibility ?? "F6",
  topics: row.topics,
  snippet: (row.summary ?? row.body ?? "").slice(0, 160),
  kind: "item",
});

export async function keywordSearch(t: Tx, query: string, options: { topicId?: string; limit?: number } = {}): Promise<SearchHit[]> {
  const pattern = `%${query.trim().replace(/[\\%_]/g, "\\$&")}%`;
  const rows = await t.query<Row>(
    `${SELECT} and (i.title ilike $1 or i.url ilike $1 or i.body ilike $1) ` +
      "and ($2::uuid is null or exists (select 1 from item_topics x where x.item_id = i.id and x.topic_id = $2)) " +
      "order by i.created_at desc, i.id limit $3",
    [pattern, options.topicId ?? null, options.limit ?? 20],
  );
  return rows.map(hit);
}

export async function latestItem(t: Tx): Promise<SearchHit | null> {
  const row = await t.one<Row>(`${SELECT} order by i.created_at desc, i.id limit 1`);
  return row ? hit(row) : null;
}
