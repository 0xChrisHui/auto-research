import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabase, type TestDatabase } from "../testing/database.ts";
import { completeUpload, createUpload, MAX_UPLOAD_BYTES, PART_BYTES, putPart, reapUploads, uploadMeta } from "./store.ts";

// 分片上传（计划 1.12、W-12）的限制和异常。

let db: TestDatabase;
beforeAll(async () => {
  db = await testDatabase();
});
afterAll(() => db.close());

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const web = <R>(run: string, work: Parameters<TestDatabase["web"]["tx"]>[1]) => db.web.tx(run, work) as Promise<R>;

async function open(run: string, size: number, owner = "me") {
  const result = await db.web.tx(run, (t) => createUpload(t, run, { filename: "a.png", contentType: "image/png", size, owner }));
  if (!result.ok) throw new Error(result.error);
  return result;
}
const put = (run: string, id: string, n: number, data: Buffer) => db.web.tx(run, (t) => putPart(t, run, id, n, data));
const complete = (run: string, id: string, data: Buffer) => db.web.tx(run, (t) => completeUpload(t, run, id, sha(data), new Date()));

describe("分片上传", () => {
  it("超过 20 MiB 拒绝；分片超大、越界、累计超过声明都不写入", async () => {
    const refused = await db.web.tx("u1", (t) => createUpload(t, "u1", { filename: "c", contentType: "image/png", size: MAX_UPLOAD_BYTES + 1, owner: "me" }));
    expect(refused).toMatchObject({ ok: false, status: 413 });
    const upload = await open("u1", PART_BYTES + 10);
    expect(await put("u1", upload.id, 0, Buffer.alloc(PART_BYTES + 1))).toMatchObject({ ok: false, status: 413 });
    expect(await put("u1", upload.id, 2, Buffer.alloc(1))).toMatchObject({ ok: false, status: 422 });
    expect(await put("u1", upload.id, 1, Buffer.alloc(11))).toMatchObject({ ok: true });
    expect(await put("u1", upload.id, 0, Buffer.alloc(PART_BYTES))).toMatchObject({ ok: false, status: 413 });
    expect(await web<number>("u1", async (t) => (await t.query("select n from upload_parts")).length)).toBe(1);
  });

  it("同片同内容重传 200、内容不同 409；缺片和校验不一致 422；重复完成返回同一结果", async () => {
    const data = Buffer.from("hello world, this is a small upload");
    const upload = await open("u2", data.length);
    expect(await complete("u2", upload.id, data)).toMatchObject({ ok: false, status: 422, error: "缺分片 0" });
    expect(await put("u2", upload.id, 0, data)).toEqual({ ok: true });
    expect(await put("u2", upload.id, 0, data)).toEqual({ ok: true });
    expect(await put("u2", upload.id, 0, Buffer.from(data.toString().toUpperCase()))).toMatchObject({ status: 409 });
    expect(await complete("u2", upload.id, Buffer.from("别的内容"))).toMatchObject({ status: 422, error: "校验不一致" });
    expect(await db.web.tx("u2", (t) => t.query("select status, reason from runs"))).toEqual([{ status: "failed", reason: "上传校验不一致" }]);
    const first = await complete("u2", upload.id, data);
    expect(first).toMatchObject({ ok: true, upload: { size: data.length, sha256: sha(data), status: "complete" } });
    expect(await complete("u2", upload.id, data)).toEqual(first);
    // 完成以后同内容重传仍是 200。
    expect(await put("u2", upload.id, 0, data)).toEqual({ ok: true });
  });

  it("每个账号最多 5 个没完成的上传；别的运行看不到", async () => {
    for (let i = 0; i < 5; i += 1) await open("u3", 10, "busy");
    const sixth = await db.web.tx("u3", (t) => createUpload(t, "u3", { filename: "f", contentType: "image/png", size: 10, owner: "busy" }));
    expect(sixth).toMatchObject({ ok: false, status: 429 });
    const [row] = await db.admin<{ id: string }>("select id from business_test.uploads where owner = 'busy' limit 1");
    expect(await db.web.tx("u4", (t) => uploadMeta(t, row!.id))).toBeNull();
  });

  it("清理任务只回收超过 24 小时还没完成的", async () => {
    const data = Buffer.from("done");
    const done = await open("u5", data.length);
    await put("u5", done.id, 0, data);
    await complete("u5", done.id, data);
    const stale = await open("u5", 10);
    const fresh = await open("u5", 10);
    await db.admin("update business_test.uploads set created_at = now() - interval '25 hours' where id = any($1::uuid[])", [[done.id, stale.id]]);
    expect(await db.worker.tx("u5", reapUploads)).toBe(1);
    const left = await db.worker.tx("u5", (t) => t.query<{ id: string }>("select id from uploads"));
    expect(left.map((entry) => entry.id).sort()).toEqual([done.id, fresh.id].sort());
  });
});
