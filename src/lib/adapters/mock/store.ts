// Mock 的持久状态：调用记录、模拟发件箱、按调用顺序取应答的计数。
// 任务分多次跑，每次新开上下文，所以都存在本运行的行里（mock_records、fixture_settings）。
import type { Tx } from "../../db/types.ts";

export type RunTx = <T>(work: (tx: Tx) => Promise<T>) => Promise<T>;

export type AdapterCall = {
  service: string;
  operation: string;
  backend?: string;
  route?: string;
  model?: string;
  url?: string;
  idempotencyKey?: string;
  data?: Record<string, unknown>;
};

export type MockStore = {
  /** 记一次调用（kind=call）或模拟发出的邮件（kind=outbox）。 */
  record(kind: "call" | "outbox", call: AdapterCall): Promise<void>;
  /** 第几次（从 0 起）。 */
  next(counter: string): Promise<number>;
  get<T>(key: string): Promise<T | null>;
  put(key: string, value: unknown): Promise<void>;
};

export function createMockStore(run: string | null, tx: RunTx): MockStore {
  // 不在夹具运行里（本机直接开发）时只记内存，不写库。
  const memory = new Map<string, unknown>();
  const local: MockStore = {
    async record() {},
    async next(counter) {
      const value = (memory.get(counter) as number | undefined) ?? 0;
      memory.set(counter, value + 1);
      return value;
    },
    async get<T>(key: string) {
      return (memory.get(key) as T | undefined) ?? null;
    },
    async put(key, value) {
      memory.set(key, value);
    },
  };
  if (run === null) return local;

  return {
    async record(kind, call) {
      await tx((t) =>
        t.insert("mock_records", {
          kind,
          service: call.service,
          operation: call.operation,
          backend: call.backend,
          route: call.route,
          model: call.model,
          url: call.url,
          idempotency_key: call.idempotencyKey,
          data: (call.data ?? {}) as never,
          fixture_run: run,
        }),
      );
    },
    async next(counter) {
      return tx(async (t) => {
        const row = await t.one<{ n: number }>(
          "insert into fixture_settings (fixture_run, key, value) values ($1, $2, '0'::jsonb) " +
            "on conflict (fixture_run, key) do update set value = to_jsonb((fixture_settings.value #>> '{}')::int + 1), updated_at = now() " +
            "returning (value #>> '{}')::int as n",
          [run, `count:${counter}`],
        );
        return row?.n ?? 0;
      });
    },
    async get<T>(key: string) {
      return tx(async (t) => (await t.one<{ value: T }>("select value from fixture_settings where key = $1", [key]))?.value ?? null);
    },
    async put(key, value) {
      await tx((t) =>
        t.exec(
          "insert into fixture_settings (fixture_run, key, value) values ($1, $2, $3) " +
            "on conflict (fixture_run, key) do update set value = excluded.value, updated_at = now()",
          [run, key, JSON.stringify(value)],
        ),
      );
    },
  };
}
