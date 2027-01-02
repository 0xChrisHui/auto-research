// 版本切换的记录（计划 1.16、3.1 第 9 项）：判断、写 releases、没切换时提醒一次。运行器命令和夹具探针共用。
import type { Context } from "../contracts/context.ts";
import { decideRelease, type ReleaseStatus } from "./decide.ts";

export type ReleaseInput = { commit: string; migrationOk: boolean; smokeOk: boolean; rollback?: boolean };

export async function recordRelease(context: Context, input: ReleaseInput): Promise<{ status: ReleaseStatus; reason: string }> {
  const current = await context.db.tx((t) =>
    t.one<{ commit_sha: string }>("select commit_sha from releases where status in ('switched', 'rolled_back') order by seq desc limit 1"),
  );
  const previous = current?.commit_sha ?? null;
  const decision = input.rollback
    ? { status: "rolled_back" as const, previous, reason: "手动回退到这个版本" }
    : decideRelease({ ...input, current: previous });
  await context.db.tx((t) =>
    t.insert("releases", {
      commit_sha: input.commit,
      status: decision.status,
      migration_ok: input.migrationOk,
      smoke_ok: input.smokeOk,
      previous_sha: decision.previous,
      reason: decision.reason,
      switched_at: decision.status === "switched" || decision.status === "rolled_back" ? context.now().toISOString() : null,
      fixture_run: context.run,
    }),
  );
  if (decision.status === "kept_migration" || decision.status === "kept_smoke") {
    await context.notify({
      kind: "failure",
      key: `release:${input.commit}:${decision.status}`,
      title: decision.status === "kept_migration" ? "迁移没成功，保持旧版本" : "冒烟没过，保持旧版本",
      body: `提交 ${input.commit.slice(0, 7)}：${decision.reason}。`,
    });
  }
  return { status: decision.status, reason: decision.reason };
}
