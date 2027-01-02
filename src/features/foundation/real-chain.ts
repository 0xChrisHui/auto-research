// 最小真实链路端点的服务端逻辑（附录 B.2、计划“最小真实链路”）：按编号直接查业务表和任务记录表，
// 以及把应用自己的来源判断结果回显出来。不返回连接串、表名和错误原文。
import { crossSite } from "@/lib/auth/origin";
import type { Db } from "@/lib/db/types";
import type { EnvLike } from "@/lib/runtime/environment";
import { isUuid } from "@/lib/http";

export const LOOKUP_KINDS = ["callback", "upload", "failure", "external"] as const;
export type LookupKind = (typeof LOOKUP_KINDS)[number];

export type Lookup = { found: boolean; count: number; status: string | null; reason: string | null; bytes: number | null };

const NOTHING: Lookup = { found: false, count: 0, status: null, reason: null, bytes: null };

/** 只在开了开关的预览上响应；别的环境一律当接口不存在。 */
export const realChainEnabled = (env: EnvLike): boolean => env.VERCEL_ENV === "preview" && env.REAL_CHAIN_ENABLED === "1";

type RunRow = { status: string; reason: string | null };

const fromRuns = (rows: RunRow[]): Lookup =>
  rows.length === 0 ? NOTHING : { found: true, count: rows.length, status: rows[0]!.status, reason: rows[0]!.reason, bytes: null };

/** 链路写的是真实数据（没有夹具运行编号），所以只在 run 为空的范围里查。 */
export function lookupRecord(db: Db, kind: LookupKind, id: string): Promise<Lookup> {
  return db.tx(null, async (t) => {
    // 第一期没有外部回调。
    if (kind === "callback") return NOTHING;
    if (kind === "upload") {
      if (!isUuid(id)) return NOTHING;
      // bytes 按分片实际存下的大小算，不信上传时声明的大小。
      const row = await t.one<{ status: string; reason: string | null; bytes: number }>(
        `select u.status, u.reason, (select coalesce(sum(octet_length(p.data)), 0)::int from upload_parts p where p.upload_id = u.id) as bytes
         from uploads u where u.id = $1`,
        [id],
      );
      return row ? { found: true, count: 1, status: row.status, reason: row.reason, bytes: row.bytes } : NOTHING;
    }
    const text =
      kind === "failure"
        ? "select status, reason from runs where ref = $1 and status = 'failed' order by started_at desc limit 5"
        : "select status, reason from runs where ref = $1 and kind = 'external_roundtrip' order by started_at desc limit 5";
    return fromRuns(await t.query<RunRow>(text, [id]));
  });
}

/** 应用对这次请求算出的主机和来源判断；本项目没有中转，会话 cookie 不带 Domain。 */
export function echoRequest(request: Request) {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  return {
    host,
    origin: request.headers.get("origin"),
    trusted: !crossSite(request),
    callbackOrigin: `https://${host}`,
    cookieDomain: null,
  };
}
