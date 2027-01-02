// 建任务和请求用的上下文（计划 3.4）：按运行编号读夹具设置（拨钟、模拟脚本、通道、份额），按模式选适配器。
import { createAdapters } from "../adapters/index.ts";
import { createMockStore } from "../adapters/mock/store.ts";
import { adapterMode } from "../adapters/mode.ts";
import { createNotifier } from "../alerts/notify.ts";
import { createBudget, type Budget } from "../budget/gate.ts";
import type { Context } from "../contracts/context.ts";
import type { ClaudeBackend } from "../contracts/claude-routes.ts";
import type { Db, Tx } from "../db/types.ts";
import type { BridgeStep, Mocks } from "../fixtures/mock-scripts.ts";
import { readSettings, writeSetting, type Settings } from "../fixtures/runs.ts";
import { createGates } from "../gates/capability.ts";
import type { EnvLike } from "./environment.ts";

export type ContextOptions = {
  run: string | null;
  db: Db;
  env?: EnvLike;
  /** 夹具 run-jobs 一律用 Mock 适配器。 */
  forceMock?: boolean;
};

export type BuiltContext = Context & {
  settings: Settings;
  /** 任务里记下的原因，写进运行记录。 */
  notes(): string[];
  /** 运行器每轮补发提醒。 */
  retryAlerts(): Promise<number>;
};

export async function createContext(options: ContextOptions): Promise<BuiltContext> {
  const env = options.env ?? process.env;
  const run = options.run;
  const tx = <T>(work: (t: Tx) => Promise<T>) => options.db.tx(run, work);
  const settings: Settings = run === null ? {} : await tx(readSettings);

  let offsetMs = (settings.clock as { offsetMs?: number } | undefined)?.offsetMs ?? 0;
  const now = () => new Date(Date.now() + offsetMs);
  const advanceClock = async (seconds: number) => {
    offsetMs += seconds * 1000;
    if (run !== null) await tx((t) => writeSetting(t, run, "clock", { offsetMs }));
  };

  const mocks: Mocks = {
    claude: settings["mocks.claude"] as Mocks["claude"],
    http: settings["mocks.http"] as Mocks["http"],
    dns: settings["mocks.dns"] as Mocks["dns"],
  };
  const takeBridgeStep = async (): Promise<BridgeStep | null> => {
    if (run === null) return null;
    return tx(async (t) => {
      const row = await t.one<{ value: { steps: BridgeStep[]; next: number } }>(
        "update fixture_settings set value = jsonb_set(value, '{next}', to_jsonb((value->>'next')::int + 1)), updated_at = now() " +
          "where key = 'fakeBridge' returning value",
      );
      return row ? (row.value.steps[row.value.next - 1] ?? null) : null;
    });
  };

  const mode = options.forceMock ? "mock" : adapterMode(env);
  // 预算闸要用邮件适配器，建好之后再接上。
  let halt: Budget["halt"] = async () => {};
  const adapters = createAdapters({
    onRefused: (service, refusal) => halt(service, refusal),
    env,
    mode,
    store: createMockStore(run, tx),
    mocks,
    now,
    takeBridgeStep,
    advanceClock,
  });
  const notifier = createNotifier({ tx, run, env, now, mode, resend: adapters.resend });
  const share = settings.budgetShare as number | undefined;
  const budget = createBudget({
    tx,
    run,
    env,
    now,
    shareMicro: share === undefined ? undefined : Math.round(share * 1_000_000),
    reserveEstimate: settings.reserveEstimate as Record<string, number> | undefined,
    notify: notifier.notify,
  });
  halt = budget.halt;

  const notes: string[] = [];
  const claudeBackend = ((settings.claudeBackend as string | undefined) ?? env.CLAUDE_BACKEND ?? "api") as ClaudeBackend;

  return {
    run,
    env,
    now,
    db: { tx },
    adapters,
    budget,
    notify: notifier.notify,
    retryAlerts: notifier.retryPending,
    gates: createGates({ tx, run, now }),
    claudeBackend: claudeBackend === "subscription" ? "subscription" : "api",
    note: (text) => {
      if (!notes.includes(text)) notes.push(text);
    },
    log: (message) => console.log(message),
    settings,
    notes: () => [...notes],
  };
}
