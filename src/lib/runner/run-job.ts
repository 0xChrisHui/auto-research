// 跑一次任务（计划 3.1 第 8 项、3.5）：运行器、夹具 run-jobs 和调试页的"跑一次"都走这里。
// 按"运行编号 + 任务名"领租约（用真实时间，清理要靠它判断在途任务）；同一调用标识重试返回原结果。
import { randomUUID } from "node:crypto";
import type { Checkpoint, HostKind, JobContext } from "../contracts/context.ts";
import type { JobDefinition, JobResult } from "../contracts/registry.ts";
import { outageFromDatabase } from "../db/outage.ts";
import type { Db, Tx } from "../db/types.ts";
import { createContext, type ContextOptions } from "../runtime/context.ts";

export type Outcome = "done" | "nothing-to-do" | "skipped" | "failed" | "busy";

export type RunOutcome = { job: string; outcome: Outcome; reason?: string; runId?: string };

/** 人工点击的租约比函数时长 300 秒多 30 秒。 */
export const LEASE_MS = 330_000;
const DEFAULT_TIMEOUT_MS = 240_000;
const REASON_LIMIT = 300;

export class JobFailure extends Error {}

export type RunJobOptions = Omit<ContextOptions, "db"> & {
  db: Db;
  host: HostKind;
  payload?: unknown;
  invocationId?: string;
};

const clip = (text: string) => (text.length > REASON_LIMIT ? `${text.slice(0, REASON_LIMIT - 1)}…` : text);

/** 失败原因只记我们自己写的话；别的错误只记类型，原文可能带数据。 */
function failureReason(error: unknown): string {
  if (error instanceof JobFailure) return error.message;
  if (error instanceof Error && error.constructor.name === "AdapterError") return error.message;
  if (error instanceof Error && error.constructor.name === "AddressNotAllowed") return error.message;
  const code = (error as { code?: string })?.code;
  return `任务出错（${error instanceof Error ? error.constructor.name : "未知"}${code ? ` ${code}` : ""}）`;
}

const STATUS: Record<Exclude<Outcome, "busy">, string> = {
  done: "success",
  "nothing-to-do": "nothing_to_do",
  skipped: "skipped",
  failed: "failed",
};

function reasonText(outcome: Outcome, reason: string | undefined, notes: string[]): string | null {
  const parts = [reason, ...notes].filter((part): part is string => Boolean(part));
  const text = [...new Set(parts)].join("；");
  if (outcome === "nothing-to-do") return clip(`没事可做${text ? `：${text}` : ""}`);
  return text ? clip(text) : null;
}

async function checkpointFor(tx: <T>(work: (t: Tx) => Promise<T>) => Promise<T>, job: string): Promise<Checkpoint> {
  return {
    async get<T>() {
      return tx(async (t) => (await t.one<{ checkpoint: T }>("select checkpoint from job_state where job = $1", [job]))?.checkpoint ?? null);
    },
    async set(value) {
      await tx((t) => t.exec("update job_state set checkpoint = $2, updated_at = now() where job = $1", [job, JSON.stringify(value)]));
    },
  };
}

export async function runJob(definition: JobDefinition, options: RunJobOptions): Promise<RunOutcome> {
  const { db, run } = options;
  const tx = <T>(work: (t: Tx) => Promise<T>) => db.tx(run, work);
  const job = definition.name;
  const exclusive = definition.exclusive !== false;
  const invocation = options.invocationId ?? randomUUID();
  const owner = randomUUID();

  // 同一个调用标识：还在跑就回"正在跑"，跑完了回原结果。
  if (options.invocationId) {
    const previous = await tx((t) =>
      t.one<{ status: string; reason: string | null; id: string; job: string }>(
        "select id, job, status, reason from runs where invocation_id = $1",
        [options.invocationId],
      ),
    );
    if (previous && previous.status !== "running") {
      const outcome = (Object.entries(STATUS).find(([, status]) => status === previous.status)?.[0] ?? "failed") as Outcome;
      return { job: previous.job, outcome, reason: previous.reason ?? undefined, runId: previous.id };
    }
    if (previous) {
      const lease = await tx((t) =>
        t.one<{ held: boolean }>("select lease_until > now() as held from job_state where job = $1", [previous.job]),
      );
      if (lease?.held) return { job: previous.job, outcome: "busy", reason: "正在跑", runId: previous.id };
    }
  }

  await tx((t) => t.exec("insert into job_state (job, fixture_run) values ($1, $2) on conflict do nothing", [job, run]));
  if (exclusive) {
    const held = await tx((t) =>
      t.exec(
        "update job_state set lease_owner = $2, lease_until = now() + make_interval(secs => $3), invocation_id = $4, updated_at = now() " +
          "where job = $1 and (lease_until is null or lease_until <= now())",
        [job, owner, LEASE_MS / 1000, invocation],
      ),
    );
    if (held === 0) return { job, outcome: "busy", reason: "正在跑" };
  }

  const release = () =>
    tx((t) =>
      t.exec(
        "update job_state set lease_until = case when lease_owner = $2 then null else lease_until end, lease_owner = case when lease_owner = $2 then null else lease_owner end, last_run_at = now(), updated_at = now() where job = $1",
        [job, owner],
      ),
    );

  let runId: string | undefined;
  try {
    const built = await createContext(options);
    const started = built.now().toISOString();
    const row = await tx((t) =>
      t.insert(
        "runs",
        { kind: "job", job, status: "running", host: options.host, invocation_id: exclusive ? invocation : null, started_at: started, fixture_run: run },
        "on conflict do nothing",
      ),
    );
    // 同一个调用标识上次中断（租约过期）：接着用那一行。
    runId = row?.id ?? (await tx((t) => t.one<{ id: string }>("select id from runs where invocation_id = $1", [invocation])))?.id;

    const context: JobContext = {
      ...built,
      host: options.host,
      payload: options.payload ?? null,
      deadline: new Date(Date.now() + (definition.timeoutMs ?? DEFAULT_TIMEOUT_MS)),
      invocationId: options.invocationId ?? null,
      checkpoint: await checkpointFor(tx, job),
    };

    let result: JobResult | null = null;
    let outcome: Outcome;
    let failure: string | undefined;
    try {
      result = await definition.run(context);
      outcome = result.skipped ? "skipped" : result.outcome;
    } catch (error) {
      // 库出事（额度用完、连不上）：尽量记一笔，然后让整轮停下（计划 1.9）。
      if (outageFromDatabase(error)) {
        await tx((t) => t.exec("update runs set status = 'failed', reason = '数据库额度用完或连不上', finished_at = now() where id = $1", [runId])).catch(
          () => {},
        );
        throw error;
      }
      outcome = "failed";
      failure = failureReason(error);
      console.error("job failed", job, error instanceof Error ? error.constructor.name : "unknown");
    }

    const reason = reasonText(outcome, failure ?? result?.reason, built.notes());
    await tx((t) =>
      t.exec("update runs set status = $2, reason = $3, finished_at = $4 where id = $1", [
        runId,
        STATUS[outcome],
        reason,
        built.now().toISOString(),
      ]),
    );
    if (outcome === "failed" && definition.alertOnFailure) {
      await built.notify({
        kind: "failure",
        key: `job-failed:${job}:${built.now().toISOString().slice(0, 10)}`,
        title: `任务失败：${job}`,
        body: reason ?? "看运行记录。",
      });
    }
    return { job, outcome, reason: reason ?? undefined, runId };
  } finally {
    await release();
  }
}
