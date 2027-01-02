// 核心表的种入和清理顺序（外键在前的先种、后删）。表结构见 db/migrations 里的地基迁移。
import type { TableName } from "./types.ts";

// 夹具 seed 按这个顺序插，请求里的顺序不算数。
export const SEED_ORDER = [
  "topics",
  "sources",
  "items",
  "item_topics",
  "item_origins",
  "snapshots",
  "chunks",
  "claims",
  "claim_evidence",
  "corrections",
  "runs",
  "batches",
  "claude_tasks",
  "claude_sub_status",
  "claude_sub_resume_requests",
  "budget_ledger",
  "blocklist",
  "api_tokens",
  "releases",
  "strategy_runtime",
  "alerts",
  "uploads",
  "upload_parts",
  "fetch_requests",
  "index_requests",
  "capability_gates",
  "job_state",
  "service_states",
] as const satisfies readonly TableName[];

// 清理顺序（S-02）；fixture_runs 不删行，只改状态。
export const CLEANUP_ORDER = [
  "manual_tickets",
  "claim_evidence",
  "corrections",
  "claims",
  "item_topics",
  "item_origins",
  "snapshots",
  "chunks",
  "sources",
  "blocklist",
  "strategy_runtime",
  "items",
  "topics",
  "upload_parts",
  "uploads",
  "fetch_requests",
  "index_requests",
  "claude_tasks",
  "claude_sub_status",
  "claude_sub_resume_requests",
  "batches",
  "runs",
  "budget_ledger",
  "alerts",
  "releases",
  "api_tokens",
  "capability_gates",
  "job_state",
  "service_states",
  "mock_records",
  "fixture_settings",
] as const satisfies readonly TableName[];

export type SeedTable = (typeof SEED_ORDER)[number];

export function isSeedTable(name: string): name is SeedTable {
  return (SEED_ORDER as readonly string[]).includes(name);
}
