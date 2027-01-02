// 运行编号的登记（fixture_runs）和按运行的设置（fixture_settings）。都在本运行的事务里做。
import type { Tx } from "../db/types.ts";

export class RunClosedError extends Error {
  constructor(run: string) {
    super(`运行编号 ${run} 正在清理或已经清理`);
  }
}

export type RunKind = "auto" | "e2e" | "f2";

/** 第一次见到这个编号就登记；清理中、已清理的不再接收新数据。 */
export async function ensureRun(tx: Tx, run: string, kind: RunKind = "auto"): Promise<void> {
  await tx.exec("insert into fixture_runs (run, kind, fixture_run) values ($1, $2, $1) on conflict (run) do nothing", [
    run,
    kind,
  ]);
  const row = await tx.one<{ status: string }>("select status from fixture_runs where run = $1", [run]);
  if (row && row.status !== "active") throw new RunClosedError(run);
}

export type Settings = Record<string, unknown>;

export async function readSettings(tx: Tx): Promise<Settings> {
  const rows = await tx.query<{ key: string; value: unknown }>("select key, value from fixture_settings");
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

export async function writeSetting(tx: Tx, run: string, key: string, value: unknown): Promise<void> {
  await tx.exec(
    "insert into fixture_settings (fixture_run, key, value) values ($1, $2, $3) " +
      "on conflict (fixture_run, key) do update set value = excluded.value, updated_at = now()",
    [run, key, JSON.stringify(value)],
  );
}

/** 后写的同名条目覆盖先写的（模拟脚本、估价、能力状态）。 */
export async function mergeSetting(tx: Tx, run: string, key: string, patch: Record<string, unknown>): Promise<void> {
  const current = await tx.one<{ value: Record<string, unknown> }>(
    "select value from fixture_settings where key = $1 for update",
    [key],
  );
  await writeSetting(tx, run, key, { ...(current?.value ?? {}), ...patch });
}
