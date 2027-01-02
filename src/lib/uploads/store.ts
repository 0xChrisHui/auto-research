// 分片上传（计划 1.12、W-12）：先登记文件名、类型、总字节数，分片按片号写进库，完成时按片号拼接核对整体 sha256。
// 这里的函数都在调用方开好的事务里做（事务已经绑定运行编号）。
import { createHash } from "node:crypto";
import type { Tx } from "../db/types.ts";

export const PART_BYTES = 3 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const MAX_OPEN_UPLOADS = 5;

type UploadRow = {
  id: string;
  filename: string;
  content_type: string;
  size: number;
  sha256: string | null;
  part_size: number;
  status: string;
};

export type UploadMeta = { id: string; filename: string; type: string; size: number; sha256: string | null; status: string };

/** 失败带状态码和给人看的原因；调用方照此回应。 */
export type UploadFailure = { ok: false; status: 404 | 409 | 413 | 422 | 429; error: string };

const fail = (status: UploadFailure["status"], error: string): UploadFailure => ({ ok: false, status, error });

const sha256Hex = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");

export const partCount = (size: number, partSize: number = PART_BYTES): number => Math.ceil(size / partSize);

const COLUMNS = "id, filename, content_type, size, sha256, part_size, status";

const find = (t: Tx, id: string, lock = false) =>
  t.one<UploadRow>(`select ${COLUMNS} from uploads where id = $1${lock ? " for update" : ""}`, [id]);

const meta = (row: UploadRow): UploadMeta => ({
  id: row.id,
  filename: row.filename,
  type: row.content_type,
  size: row.size,
  sha256: row.sha256,
  status: row.status,
});

export async function uploadMeta(t: Tx, id: string): Promise<UploadMeta | null> {
  const row = await find(t, id);
  return row ? meta(row) : null;
}

export async function createUpload(
  t: Tx,
  run: string | null,
  input: { filename: string; contentType: string; size: number; sha256?: string; owner: string },
): Promise<UploadFailure | { ok: true; id: string; partSize: number; parts: number }> {
  if (input.size > MAX_UPLOAD_BYTES) return fail(413, "文件超过 20 MB");
  // 同一账号的建上传串行算，并发请求也不会超过上限。
  await t.query("select pg_advisory_xact_lock(hashtextextended('upload-owner:' || $1, 0))", [input.owner]);
  // 超过 24 小时的未完成上传等清理任务回收，不再占名额。
  const open = await t.one<{ count: number }>(
    "select count(*)::int as count from uploads where owner = $1 and status = 'open' and created_at > now() - interval '24 hours'",
    [input.owner],
  );
  if ((open?.count ?? 0) >= MAX_OPEN_UPLOADS) return fail(429, `没传完的文件太多（最多 ${MAX_OPEN_UPLOADS} 个）`);
  const row = await t.insert("uploads", {
    filename: input.filename,
    content_type: input.contentType,
    size: input.size,
    sha256: input.sha256?.toLowerCase() ?? null,
    part_size: PART_BYTES,
    owner: input.owner,
    fixture_run: run,
  });
  return { ok: true, id: row!.id, partSize: PART_BYTES, parts: partCount(input.size) };
}

export async function putPart(
  t: Tx,
  run: string | null,
  id: string,
  n: number,
  data: Buffer,
  declaredSha256?: string | null,
): Promise<UploadFailure | { ok: true }> {
  if (data.length > PART_BYTES) return fail(413, "分片超过 3 MB");
  if (data.length === 0) return fail(422, "分片是空的");
  const upload = await find(t, id, true);
  if (!upload) return fail(404, "没有这个上传");
  if (!Number.isInteger(n) || n < 0 || n >= partCount(upload.size, upload.part_size)) return fail(422, "片号超出分片数");
  const digest = sha256Hex(data);
  if (declaredSha256 && declaredSha256.toLowerCase() !== digest) return fail(422, "校验不一致");
  const existing = await t.one<{ sha256: string }>("select sha256 from upload_parts where upload_id = $1 and n = $2", [id, n]);
  if (existing) return existing.sha256 === digest ? { ok: true } : fail(409, "这一片已经传过，内容不同");
  if (upload.status !== "open") return fail(409, "这个上传已经结束");
  const others = await t.one<{ total: number }>("select coalesce(sum(size), 0)::int as total from upload_parts where upload_id = $1", [id]);
  if ((others?.total ?? 0) + data.length > upload.size) return fail(413, "分片合计超过声明的大小");
  // bytea 列生成的类型写的是 string，驱动实际收发 Buffer。
  await t.insert("upload_parts", { upload_id: id, n, data: data as unknown as string, size: data.length, sha256: digest, fixture_run: run });
  return { ok: true };
}

export async function completeUpload(
  t: Tx,
  run: string | null,
  id: string,
  declaredSha256: string | undefined,
  now: Date,
): Promise<UploadFailure | { ok: true; upload: UploadMeta }> {
  const upload = await find(t, id, true);
  if (!upload) return fail(404, "没有这个上传");
  // 重复完成：返回第一次的结果，不重复建记录。
  if (upload.status === "complete") return { ok: true, upload: meta(upload) };
  const parts = await t.query<{ n: number }>("select n from upload_parts where upload_id = $1 order by n", [id]);
  const have = new Set(parts.map((part) => part.n));
  for (let n = 0; n < partCount(upload.size, upload.part_size); n += 1) {
    if (!have.has(n)) return fail(422, `缺分片 ${n}`);
  }
  // 一片一片地算，不把整个文件一起读进内存。
  const hash = createHash("sha256");
  let total = 0;
  for (const part of parts) {
    const row = await t.one<{ data: Buffer }>("select data from upload_parts where upload_id = $1 and n = $2", [id, part.n]);
    hash.update(row!.data);
    total += row!.data.length;
  }
  const actual = hash.digest("hex");
  const expected = declaredSha256?.toLowerCase() ?? upload.sha256;
  const matches = total === upload.size && expected !== null && actual === expected && (upload.sha256 === null || upload.sha256 === actual);
  if (!matches) {
    await t.exec("update uploads set reason = '校验不一致' where id = $1", [id]);
    await t.insert("runs", {
      kind: "upload",
      job: "upload",
      status: "failed",
      reason: "上传校验不一致",
      ref: id,
      started_at: now.toISOString(),
      finished_at: now.toISOString(),
      fixture_run: run,
    });
    return fail(422, "校验不一致");
  }
  await t.exec("update uploads set status = 'complete', sha256 = $2, reason = null, completed_at = $3 where id = $1", [
    id,
    actual,
    now.toISOString(),
  ]);
  return { ok: true, upload: meta({ ...upload, status: "complete", sha256: actual }) };
}

/** 读回：按片号一片一片地流出去，load 每次开一个自己的事务。 */
export function uploadStream(load: (n: number) => Promise<Buffer | null>): ReadableStream<Uint8Array> {
  let next = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const data = await load(next);
      if (!data) {
        controller.close();
        return;
      }
      next += 1;
      controller.enqueue(new Uint8Array(data));
    },
  });
}

export const loadPart = async (t: Tx, id: string, n: number): Promise<Buffer | null> =>
  (await t.one<{ data: Buffer }>("select data from upload_parts where upload_id = $1 and n = $2", [id, n]))?.data ?? null;

/** 24 小时还没完成的上传回收掉（分片跟着级联删除）。数据库的行级策略同样只许删这些。 */
export const reapUploads = (t: Tx): Promise<number> =>
  t.exec("delete from uploads where status <> 'complete' and created_at <= now() - interval '24 hours'");
