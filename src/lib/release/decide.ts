// 版本切换的判断（计划 3.1 第 9 项）：能单测的纯函数，结果写进 releases 表。
export type ReleaseStatus = "switched" | "kept_migration" | "kept_smoke" | "already_current" | "rolled_back";

export type ReleaseDecision = { status: ReleaseStatus; previous: string | null; reason: string };

export function decideRelease(input: { commit: string; current: string | null; migrationOk: boolean; smokeOk: boolean }): ReleaseDecision {
  const previous = input.current;
  if (input.commit === previous) return { status: "already_current", previous, reason: "已经是当前版本" };
  if (!input.migrationOk) return { status: "kept_migration", previous, reason: "需要的迁移没成功，保持旧版本" };
  if (!input.smokeOk) return { status: "kept_smoke", previous, reason: "新版本冒烟没过，保持旧版本" };
  return { status: "switched", previous, reason: "已切换" };
}
