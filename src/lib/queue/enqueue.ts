// 投喂队列和索引请求的唯一入口（计划 3.1 第 8 项、3.4"操作键"）：页面、/api/v1/ingest、notes 都经这里写。
// 同一键已存在时返回原条目，不新建。投喂的链接在入队时先查地址格式（计划 1.15），访问时再查解析结果。
import { createHash } from "node:crypto";
import type { Tx } from "../db/types.ts";
import { checkUrlShape } from "../net/address.ts";
import { canonicalUrl } from "./canonical-url.ts";

export type QueueContext = { run: string | null; db: { tx<T>(work: (tx: Tx) => Promise<T>): Promise<T> } };

export type FetchKind = "text" | "link" | "file" | "sample";

export type FetchInput = {
  kind: FetchKind;
  url?: string | null;
  text?: string | null;
  uploadId?: string | null;
  title?: string | null;
  sourceName?: string | null;
  private?: boolean;
  topicId?: string | null;
};

/** 投喂内容本身不合格（缺字段、上传没完成）。地址不允许另抛 AddressNotAllowed。 */
export class IntakeRejected extends Error {}

export type Enqueued = { id: string; created: boolean; status: string };

const hash = (value: string): string => createHash("sha256").update(value).digest("hex");

function check(input: FetchInput): { url: string | null; text: string | null; uploadId: string | null } {
  const url = input.url?.trim() || null;
  const text = input.text?.trim() || null;
  const uploadId = input.uploadId || null;
  if (input.kind === "link" && !url) throw new IntakeRejected("缺链接");
  if (input.kind === "text" && !text) throw new IntakeRejected("缺文字");
  if (input.kind === "file" && !uploadId) throw new IntakeRejected("缺上传编号");
  if (input.kind === "sample" && !url && !uploadId) throw new IntakeRejected("缺链接或上传编号");
  if (url) checkUrlShape(url);
  return { url, text, uploadId };
}

function dedupeKey(kind: FetchKind, parts: { url: string | null; text: string | null; uploadId: string | null }): string {
  const value =
    kind === "link" ? `link:${hash(canonicalUrl(parts.url!))}`
    : kind === "text" ? `text:${hash(parts.text!)}`
    : kind === "file" ? `file:${parts.uploadId}`
    : parts.uploadId ? `sample:file:${parts.uploadId}`
    : `sample:link:${hash(canonicalUrl(parts.url!))}`;
  return `fetch:${value}`;
}

export async function enqueueFetchRequest(context: QueueContext, input: FetchInput): Promise<Enqueued> {
  const parts = check(input);
  const key = dedupeKey(input.kind, parts);
  return context.db.tx(async (t) => {
    if (parts.uploadId) {
      const upload = await t.one<{ status: string }>("select status from uploads where id::text = $1", [parts.uploadId]);
      if (upload?.status !== "complete") throw new IntakeRejected("上传还没完成");
    }
    const row = await t.insert(
      "fetch_requests",
      {
        kind: input.kind,
        url: parts.url,
        text: parts.text,
        upload_id: parts.uploadId,
        title: input.title?.trim() || null,
        source_name: input.sourceName?.trim() || null,
        private: input.private ?? false,
        topic_id: input.topicId ?? null,
        dedupe_key: key,
        fixture_run: context.run,
      },
      "on conflict do nothing",
    );
    if (row) return { id: row.id, created: true, status: row.status };
    const existing = await t.one<{ id: string; status: string }>("select id, status from fetch_requests where dedupe_key = $1", [key]);
    return { id: existing!.id, created: false, status: existing!.status };
  });
}

export type IndexInput = { sourceKind: string; sourceId: string; version: number; text: string; private?: boolean };

export async function enqueueIndex(context: QueueContext, input: IndexInput): Promise<{ id: string; created: boolean }> {
  return context.db.tx(async (t) => {
    const row = await t.insert(
      "index_requests",
      {
        source_kind: input.sourceKind,
        source_id: input.sourceId,
        version: input.version,
        text: input.text,
        private: input.private ?? false,
        fixture_run: context.run,
      },
      "on conflict do nothing",
    );
    if (row) return { id: row.id, created: true };
    const existing = await t.one<{ id: string }>("select id from index_requests where source_kind = $1 and source_id = $2 and version = $3", [
      input.sourceKind,
      input.sourceId,
      input.version,
    ]);
    return { id: existing!.id, created: false };
  });
}
