// 清理一个运行编号（S-02）：先标"清理中"，等在途租约放掉，按外键顺序删，复查归零，留一行"已清理"。
import "server-only";
import { serverDb } from "../db/server.ts";
import { CLEANUP_ORDER } from "../db/tables.ts";
import type { Db, Tx } from "../db/types.ts";

const LEASE_WAIT_MS = 280_000;
const POLL_MS = 2_000;

/** 板块自己的表经注册表的 fixtures 登记删除函数，在核心表之前按登记顺序删。 */
export type TableCleaner = { table: string; remove: (tx: Tx) => Promise<number> };

export class CleanupBusyError extends Error {
  constructor() {
    super("这个运行还有任务在跑，稍后再清理");
  }
}

export type CleanupResult = { run: string; status: "cleaned"; deleted: Record<string, number> };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForLeases(db: Db, run: string): Promise<void> {
  const deadline = Date.now() + LEASE_WAIT_MS;
  for (;;) {
    const busy = await db.tx(run, (tx) => tx.one("select 1 from job_state where lease_until > now() limit 1"));
    if (!busy) return;
    if (Date.now() > deadline) throw new CleanupBusyError();
    await pause(POLL_MS);
  }
}

export async function cleanupRun(run: string, boardCleaners: readonly TableCleaner[] = [], db: Db = serverDb()): Promise<CleanupResult> {
  const known = await db.tx(run, async (tx) => {
    const row = await tx.one<{ status: string }>("select status from fixture_runs where run = $1 for update", [run]);
    if (row) await tx.exec("update fixture_runs set status = 'cleaning', updated_at = now() where run = $1", [run]);
    return row !== null;
  });
  if (!known) return { run, status: "cleaned", deleted: {} };
  await waitForLeases(db, run);
  const deleted: Record<string, number> = {};
  await db.tx(run, async (tx) => {
    for (const cleaner of boardCleaners) {
      const count = await cleaner.remove(tx);
      if (count > 0) deleted[cleaner.table] = count;
    }
    for (const table of CLEANUP_ORDER) {
      const count = await tx.exec(`delete from ${table}`);
      if (count > 0) deleted[table] = count;
    }
    // 复查：本运行的业务行应当是 0（行级策略只让看到本运行的行）。
    for (const table of CLEANUP_ORDER) {
      const left = await tx.one(`select 1 from ${table} limit 1`);
      if (left) throw new Error(`清理后 ${table} 还有行`);
    }
    await tx.exec("update fixture_runs set status = 'cleaned', cleaned_at = now(), updated_at = now() where run = $1", [run]);
  });
  return { run, status: "cleaned", deleted };
}
