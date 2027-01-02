// GET /api/debug/fixtures/inspect（计划 3.5）：只读本运行编号的行数和字段；不带 run 只认 identity。
import "server-only";
import { serverDb } from "../db/server.ts";
import { isSeedTable } from "../db/tables.ts";
import type { EnvLike } from "../runtime/environment.ts";
import type { Tx } from "../db/types.ts";

// 不出库的列：哈希、原始字节、向量。
const HIDDEN = new Set(["token_hash", "ticket_hash", "data", "embedding", "tsv", "content"]);
const EXTRA_TABLES = ["fixture_runs", "mock_records", "fixture_settings", "manual_tickets"];

export type Inspection = { count: number; rows: Record<string, unknown>[] };

export function isInspectable(what: string): boolean {
  return isSeedTable(what) || EXTRA_TABLES.includes(what);
}

export function publicRow(table: string, row: Record<string, unknown>): Record<string, unknown> {
  const out = Object.fromEntries(Object.entries(row).filter(([column]) => !HIDDEN.has(column)));
  if (table === "chunks") out.has_embedding = row.embedding !== null && row.embedding !== undefined;
  return out;
}

export async function inspectTable(tx: Tx, table: string): Promise<Inspection> {
  const columns = await tx.query<{ column_name: string }>(
    "select column_name from information_schema.columns where table_schema = current_schema() and table_name = $1",
    [table],
  );
  const order = columns.some((c) => c.column_name === "seq") ? "seq, created_at" : "created_at";
  const rows = await tx.query<Record<string, unknown>>(`select * from ${table} order by ${order}`);
  return { count: rows.length, rows: rows.map((row) => publicRow(table, row)) };
}

export type DatabaseIdentity = { database: string; role: string; schema: string; sha: string | null };

export async function databaseIdentity(env: EnvLike = process.env): Promise<DatabaseIdentity> {
  const row = await serverDb().tx(null, (tx) =>
    tx.one<{ database: string; role: string; schema: string }>(
      "select current_database() as database, current_user as role, current_schema() as schema",
    ),
  );
  return { database: row?.database ?? "", role: row?.role ?? "", schema: row?.schema ?? "", sha: env.VERCEL_GIT_COMMIT_SHA ?? null };
}
