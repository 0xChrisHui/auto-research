// 一个角色一个连接池；每个事务开头绑定 schema（预览槽位或 DB_SCHEMA）和夹具运行编号（附录 B.4、计划 3.1 第 6 项）。
// 只用事务级设置（set local / set_config(..., true)），池化连接上不留会话状态（NP-01）。
import "server-only";
import pg from "pg";
import type { EnvLike } from "../runtime/environment.ts";
import { connectionString, DatabaseConfigError, isIdentifier, schemaOverride, slotMode, type DbRole } from "./connection.ts";
import { markDatabaseError, retryableConnect } from "./outage.ts";
import type { Db, Insert, Row, TableName, Tx } from "./types.ts";

// 时间按 ISO 字符串、int8 和 numeric 按数字返回，和生成的类型一致。
const asIso = (oid: number) => {
  const parse = pg.types.getTypeParser(oid);
  return (value: string) => (parse(value) as Date).toISOString();
};
export const PARSERS = new Map<number, (value: string) => unknown>([
  [20, Number],
  [1700, Number],
  [1082, (value) => value],
  [1114, asIso(1114)],
  [1184, asIso(1184)],
]);
const typeConfig = {
  getTypeParser: (oid: number, format?: "text" | "binary") =>
    (format !== "binary" && PARSERS.get(oid)) || pg.types.getTypeParser(oid, format as "text"),
} as pg.CustomTypesConfig;

type Client = pg.PoolClient;
type SlotBinding = { slot: string; generation: number };

// 列类型按表缓存：插入时 json 列要自己序列化（pg 会把数组当成数组字面量）。
const columnTypes = new Map<string, Map<string, string>>();

async function columnsOf(client: Client, table: string): Promise<Map<string, string>> {
  const cached = columnTypes.get(table);
  if (cached) return cached;
  const { rows } = await client.query<{ column_name: string; data_type: string }>(
    "select column_name, data_type from information_schema.columns where table_schema = current_schema() and table_name = $1",
    [table],
  );
  const found = new Map(rows.map((row) => [row.column_name, row.data_type]));
  if (found.size > 0) columnTypes.set(table, found);
  return found;
}

/** 计算节点唤醒时第一次连接可能失败：按退避重试，一共最多 3 次（NP-03）。不加心跳。 */
export const CONNECT_TIMEOUT_MS = 15_000;
export const CONNECT_TRIES = 3;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function connectWithRetry<T>(connect: () => Promise<T>, sleep: (ms: number) => Promise<void> = pause): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await connect();
    } catch (error) {
      if (attempt >= CONNECT_TRIES || !retryableConnect(error)) throw markDatabaseError(error);
      await sleep(attempt * 1000);
    }
  }
}

export function wrapClient(client: Client): Tx {
  const send = async (text: string, values?: readonly unknown[]) => {
    try {
      return await client.query(text, values ? [...values] : undefined);
    } catch (error) {
      throw markDatabaseError(error);
    }
  };
  const query = async <R>(text: string, values?: readonly unknown[]): Promise<R[]> => (await send(text, values)).rows as R[];
  return {
    query,
    one: async <R>(text: string, values?: readonly unknown[]) => (await query<R>(text, values))[0] ?? null,
    exec: async (text, values) => (await send(text, values)).rowCount ?? 0,
    async insert<T extends TableName>(table: T, values: Insert<T>, onConflict = ""): Promise<Row<T> | null> {
      const types = await columnsOf(client, table);
      const entries = Object.entries(values as Record<string, unknown>).filter(([, value]) => value !== undefined);
      for (const [column] of entries) {
        if (!types.has(column)) throw new Error(`表 ${table} 没有列 ${column}`);
      }
      const names = entries.map(([column]) => `"${column}"`).join(", ");
      const marks = entries.map((_, index) => `$${index + 1}`).join(", ");
      const params = entries.map(([column, value]) => encode(types.get(column) ?? "", value));
      const rows = await query<Row<T>>(`insert into ${table} (${names}) values (${marks}) ${onConflict} returning *`, params);
      return rows[0] ?? null;
    },
  };
}

export function encode(dataType: string, value: unknown): unknown {
  if (value === null) return null;
  return dataType === "jsonb" || dataType === "json" ? JSON.stringify(value) : value;
}

export type DatabaseOptions = { env?: EnvLike; poolSize?: number };

export function createDatabase(role: DbRole, options: DatabaseOptions = {}): Db & { close(): Promise<void>; slotBinding(): SlotBinding | null } {
  const env = options.env ?? process.env;
  let pool: pg.Pool | null = null;
  let schemaName: string | null = null;
  let binding: SlotBinding | null = null;

  const getPool = (): pg.Pool => {
    if (pool) return pool;
    pool = new pg.Pool({
      connectionString: connectionString(env, role),
      max: options.poolSize ?? 5,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
      query_timeout: 60_000,
      allowExitOnIdle: true,
      application_name: `auto-research-${role}`,
      types: typeConfig,
    });
    // 空闲连接出错时只记原因代码，不让进程崩掉。
    pool.on("error", (error: Error & { code?: string }) => console.error("db pool error", error.code ?? error.name));
    return pool;
  };

  // 预览槽位：按提交号找到自己的槽位；每个事务先拿共享锁，再在同一事务里核对状态和代际，然后改 search_path。
  async function bindSlot(client: Client): Promise<void> {
    const sha = env.VERCEL_GIT_COMMIT_SHA ?? "";
    const slot =
      binding?.slot ??
      (await client.query<{ slot: string }>("select slot from preview_slot_admin.slots where sha = $1", [sha])).rows[0]?.slot;
    if (!slot || !isIdentifier(slot)) throw new DatabaseConfigError("预览槽位还没分给这个提交");
    await client.query("select pg_advisory_xact_lock_shared(hashtextextended('preview-slot:' || $1, 0))", [slot]);
    const { rows } = await client.query<{ state: string; generation: string | number }>(
      "select state, generation from preview_slot_admin.slots where slot = $1 and sha = $2",
      [slot, sha],
    );
    const row = rows[0];
    if (rows.length !== 1 || !row || row.state !== "ready") throw new DatabaseConfigError("预览槽位没有就绪");
    const generation = Number(row.generation);
    if (binding && binding.generation !== generation) throw new DatabaseConfigError("预览槽位已经换代");
    binding = { slot, generation };
    await client.query(`set local search_path to ${slot}, pg_catalog`);
  }

  const tx = async <R>(run: string | null, work: (tx: Tx) => Promise<R>): Promise<R> => {
    const client = await connectWithRetry(() => getPool().connect());
    const statement = (text: string, values?: unknown[]) =>
      client.query(text, values).catch((error: unknown) => {
        throw markDatabaseError(error);
      });
    let broken = false;
    try {
      await statement("begin");
      if (slotMode(env)) await bindSlot(client);
      else {
        const schema = schemaOverride(env);
        if (schema) await statement(`set local search_path to ${schema}, pg_catalog`);
      }
      if (run !== null) await statement("select set_config('app.fixture_run', $1, true)", [run]);
      const result = await work(wrapClient(client));
      await statement("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => {
        broken = true;
      });
      throw error;
    } finally {
      client.release(broken);
    }
  };

  return {
    role,
    tx,
    async schema() {
      schemaName ??= await tx(null, async (t) => (await t.one<{ schema: string }>("select current_schema() as schema"))?.schema ?? "");
      return schemaName;
    },
    slotBinding: () => binding,
    async close() {
      await pool?.end();
      pool = null;
    },
  };
}
