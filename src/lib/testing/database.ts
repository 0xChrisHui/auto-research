// 离线测试用的进程内 Postgres（PGlite）：按迁移建表和行级策略，按应用角色开事务。不连任何外部服务。
import { readdirSync, readFileSync } from "node:fs";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import type pg from "pg";
import { PARSERS, wrapClient } from "../db/database.ts";
import type { Db, Tx } from "../db/types.ts";

const MIGRATIONS = new URL("../../../db/migrations/", import.meta.url);
const ROLES = { web: "test_web", worker: "test_worker" } as const;

const migrationSql = (): string =>
  readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(new URL(name, MIGRATIONS), "utf8"))
    .join("\n")
    .replaceAll(':"web_role"', ROLES.web)
    .replaceAll(':"worker_role"', ROLES.worker);

const client = (transaction: Transaction) =>
  ({
    async query(text: string, values?: unknown[]) {
      const result = await transaction.query(text, values);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    },
  }) as unknown as pg.PoolClient;

export type TestDatabase = {
  web: Db;
  worker: Db;
  /** 用建表者身份直接跑 SQL（布置前置数据、改时间、看全部行）。 */
  admin<R = Record<string, unknown>>(text: string, values?: unknown[]): Promise<R[]>;
  close(): Promise<void>;
};

export async function testDatabase(): Promise<TestDatabase> {
  const engine = await PGlite.create({
    extensions: { vector, pg_trgm },
    parsers: Object.fromEntries(PARSERS),
  });
  await engine.exec(
    `create role ${ROLES.web} nologin; create role ${ROLES.worker} nologin; create schema business_test;` +
      `grant usage on schema business_test to ${ROLES.web}, ${ROLES.worker};` +
      `set search_path = business_test, pg_catalog;` +
      `create extension vector schema business_test; create extension pg_trgm schema business_test;`,
  );
  await engine.exec(migrationSql());

  const as = (role: keyof typeof ROLES): Db => ({
    role,
    async tx<R>(run: string | null, work: (tx: Tx) => Promise<R>): Promise<R> {
      return engine.transaction(async (transaction) => {
        await transaction.exec(`set local role ${ROLES[role]}; set local search_path = business_test, pg_catalog`);
        if (run !== null) await transaction.query("select set_config('app.fixture_run', $1, true)", [run]);
        return work(wrapClient(client(transaction)));
      }) as Promise<R>;
    },
    schema: async () => "business_test",
  });

  return {
    web: as("web"),
    worker: as("worker"),
    async admin<R>(text: string, values?: unknown[]) {
      return (await engine.query<R>(text, values)).rows;
    },
    close: () => engine.close(),
  };
}
