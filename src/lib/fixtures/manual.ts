// 人工验收运行的登记、入场码和回收（计划 3.5，CR-001）。入场码只存哈希、30 分钟有效、只能用一次。
// 跨运行的列出和按哈希找入场码只经迁移里的两条窄策略（app.fixture_list_kind、app.ticket_lookup），写入仍按运行编号限域。
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { Db, Tx } from "../db/types.ts";
import { cleanupRun, type TableCleaner } from "./cleanup.ts";
import { ensureRun } from "./runs.ts";

export const TICKET_TTL_MS = 30 * 60_000;
export const MAX_F2_RUNS = 3;
/** 超过这么久没清的运行，下次签发时顺带回收。 */
const RECLAIM_AFTER_MS = { e2e: 24 * 60 * 60_000, f2: 7 * 24 * 60 * 60_000 } as const;
const RECLAIM_LIMIT = 3;

export type TicketPurpose = keyof typeof RECLAIM_AFTER_MS;

export class ManualRunError extends Error {
  readonly status: 404 | 409 | 429;
  constructor(status: 404 | 409 | 429, message: string) {
    super(message);
    this.status = status;
  }
}

export type ManualRun = { run: string; kind: TicketPurpose; status: string; issuedAt: string };

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

const setting = (t: Tx, name: string, value: string) => t.query("select set_config($1, $2, true)", [name, value]);

/** 跨运行列出某一类里还没清掉的运行（只读）。 */
async function listKind(t: Tx, kind: TicketPurpose): Promise<ManualRun[]> {
  await setting(t, "app.fixture_list_kind", kind);
  const rows = await t.query<{ run: string; kind: TicketPurpose; status: string; issued_at: string }>(
    "select run, kind, status, issued_at from fixture_runs where kind = $1 and status <> 'cleaned' order by issued_at",
    [kind],
  );
  return rows.map((row) => ({ run: row.run, kind: row.kind, status: row.status, issuedAt: row.issued_at }));
}

export async function listManualRuns(db: Db): Promise<ManualRun[]> {
  const f2 = await db.tx(null, (t) => listKind(t, "f2"));
  const e2e = await db.tx(null, (t) => listKind(t, "e2e"));
  return [...f2, ...e2e];
}

/** 清掉过期的运行，每次最多几个；清不动的（还有任务在跑）留给下一次。 */
export async function reclaimExpired(db: Db, now: Date, cleaners: readonly TableCleaner[] = []): Promise<string[]> {
  const expired = (await listManualRuns(db)).filter((run) => now.getTime() - new Date(run.issuedAt).getTime() > RECLAIM_AFTER_MS[run.kind]);
  const cleaned: string[] = [];
  for (const { run } of expired.slice(0, RECLAIM_LIMIT)) {
    try {
      await cleanupRun(run, cleaners, db);
      cleaned.push(run);
    } catch (error) {
      console.error("reclaim failed", error instanceof Error ? error.constructor.name : "unknown");
    }
  }
  return cleaned;
}

export type IssueInput = { purpose: TicketPurpose; run?: string; ciRun?: string; commit?: string };
export type Ticket = { run: string; url: string; expiresAt: string };

export async function issueTicket(db: Db, input: IssueInput, options: { now?: Date; cleaners?: readonly TableCleaner[] } = {}): Promise<Ticket> {
  const now = options.now ?? new Date();
  await reclaimExpired(db, now, options.cleaners);
  const run = input.run ?? `manual-${randomBytes(8).toString("hex")}`;
  const code = randomBytes(24).toString("base64url");
  const expiresAt = new Date(now.getTime() + TICKET_TTL_MS).toISOString();
  await db.tx(run, async (t) => {
    // 并发签发排队算名额，不会超额。
    await t.query("select pg_advisory_xact_lock(hashtextextended('manual-tickets', 0))");
    if (input.run) {
      const existing = await t.one<{ status: string }>("select status from fixture_runs where run = $1", [run]);
      if (!existing) throw new ManualRunError(404, "没有这个运行");
      if (existing.status !== "active") throw new ManualRunError(409, "这个运行正在清理或已经清理");
    } else {
      if (input.purpose === "f2" && (await listKind(t, "f2")).length >= MAX_F2_RUNS) {
        throw new ManualRunError(429, "人工验收运行太多，先运行 pnpm manual-ticket cleanup --expired");
      }
      await ensureRun(t, run, input.purpose);
      await t.exec("update fixture_runs set ci_run = $2, commit_sha = $3, issued_at = $4, updated_at = now() where run = $1", [
        run,
        input.ciRun ?? null,
        input.commit ?? null,
        now.toISOString(),
      ]);
    }
    await t.insert("manual_tickets", { run, ticket_hash: hash(code), expires_at: expiresAt, fixture_run: run });
  });
  return { run, url: `/login?ticket=${code}`, expiresAt };
}

/** 一条原子更新作废入场码：两个浏览器同时提交，只有一个拿到运行编号。无效、过期、用过或运行已在清理返回 null。 */
export async function consumeTicket(db: Db, code: string, now: Date = new Date()): Promise<{ run: string } | null> {
  const digest = hash(code);
  return db.tx(null, async (t) => {
    await setting(t, "app.ticket_lookup", digest);
    const row = await t.one<{ run: string }>(
      "update manual_tickets set used_at = $2 where ticket_hash = $1 and used_at is null and expires_at > $2 returning run",
      [digest, now.toISOString()],
    );
    if (!row) return null;
    await setting(t, "app.fixture_run", row.run);
    const status = await t.one<{ status: string }>("select status from fixture_runs where run = $1", [row.run]);
    return status?.status === "active" ? { run: row.run } : null;
  });
}
