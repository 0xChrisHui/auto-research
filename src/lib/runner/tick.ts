// 运行器的一轮（计划 3.1 第 8 项）：补发提醒，跑到期的任务，单轮最多 14 分钟。
import type { HostKind } from "../contracts/context.ts";
import type { JobDefinition } from "../contracts/registry.ts";
import type { Db } from "../db/types.ts";
import { createContext } from "../runtime/context.ts";
import type { EnvLike } from "../runtime/environment.ts";
import { runJob, type RunOutcome } from "./run-job.ts";

export const ROUND_MS = 14 * 60_000;

export type JobSchedule = { lastRunAt: string | null; nextAttemptAt: string | null };

/** 到期：超过频率（留 1 分钟余量），且没在等下次可试时间。 */
export function due(job: JobDefinition, state: JobSchedule | null, now: Date): boolean {
  if (!job.everyMinutes) return false;
  if (state?.nextAttemptAt && new Date(state.nextAttemptAt) > now) return false;
  if (!state?.lastRunAt) return true;
  return now.getTime() - new Date(state.lastRunAt).getTime() >= (job.everyMinutes - 1) * 60_000;
}

export async function tick(options: { db: Db; host: HostKind; jobs: JobDefinition[]; env?: EnvLike }): Promise<RunOutcome[]> {
  const started = Date.now();
  const env = options.env ?? process.env;
  const context = await createContext({ run: null, db: options.db, env });
  if (options.host === "server") await context.retryAlerts();

  const results: RunOutcome[] = [];
  for (const job of options.jobs.filter((entry) => entry.host === options.host && entry.everyMinutes)) {
    if (Date.now() - started > ROUND_MS) break;
    const state = await options.db.tx(null, (t) =>
      t.one<JobSchedule>(
        'select last_run_at as "lastRunAt", next_attempt_at as "nextAttemptAt" from job_state where job = $1',
        [job.name],
      ),
    );
    if (!due(job, state, new Date())) continue;
    results.push(await runJob(job, { db: options.db, run: null, env, host: options.host }));
  }
  return results;
}
