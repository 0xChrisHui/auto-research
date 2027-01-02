import { randomBytes, randomUUID } from "node:crypto";
import { bounds, claim, evidence, item, itemTopic, topic, unique } from "./data";
import type { Row } from "./fixtures";

// 每张可由夹具种入的核心表各一行（计划第 6 节 S-04～S-57，fixture_runs 由夹具自己登记）。
export const CORE_TABLES = [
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
] as const;

export function coreRows(topicName = unique("示例课题")): Record<(typeof CORE_TABLES)[number], Row[]> {
  const subject = topic(topicName, { bounds: bounds([{ adapter: "sample", share: 1 }]) });
  const record = item("核心表示例资料");
  const statement = claim(subject.id, "核心表示例主张");
  const upload = randomUUID();
  return {
    topics: [subject],
    sources: [{ id: randomUUID(), adapter: "sample", cursor: "c1", status: "ok" }],
    items: [record],
    item_topics: [itemTopic(record.id, subject.id)],
    item_origins: [{ id: randomUUID(), item_id: record.id, adapter: "sample", source_name: "样板" }],
    snapshots: [{ id: randomUUID(), item_id: record.id, content: "快照内容" }],
    chunks: [{ id: randomUUID(), source_kind: "item", source_id: record.id, version: 1, seq: 0, text: "段落内容" }],
    claims: [statement],
    claim_evidence: [evidence(statement.id, record.id, "原句")],
    corrections: [{ id: randomUUID(), claim_id: statement.id, reason: "示例更正", item_ids: [record.id] }],
    runs: [{ id: randomUUID(), kind: "job", job: "foundation.sample-ingest", status: "success" }],
    batches: [{ id: randomUUID(), route: "assess.triage", operation_key: unique("batch"), status: "submitted", item_count: 1 }],
    claude_tasks: [{ id: randomUUID(), task_key: unique("ctask"), route: "assess.triage", item_id: record.id, status: "queued" }],
    claude_sub_status: [{ id: randomUUID(), state: "ok", used_today: 0, daily_cap: 150, queued: 0 }],
    claude_sub_resume_requests: [{ id: randomUUID() }],
    budget_ledger: [{ id: randomUUID(), service: "claude", kind: "api", period: "2027-01", reserved_micro: 1000, state: "reserved" }],
    blocklist: [{ id: randomUUID(), topic_id: subject.id, kind: "source", value: "example-blocked.test" }],
    api_tokens: [{ id: randomUUID(), token: `ar_${randomBytes(30).toString("base64url")}`, scope: "read", name: "示例令牌" }],
    releases: [{ id: randomUUID(), commit_sha: "0".repeat(40), status: "switched" }],
    strategy_runtime: [{ id: randomUUID(), topic_id: subject.id, version: 1, active: true, content: { channels: [] } }],
    alerts: [{ id: randomUUID(), kind: "fault", title: "示例提醒", body: "示例内容", dedupe_key: unique("alert"), mail_status: "sent" }],
    uploads: [{ id: upload, filename: "a.png", content_type: "image/png", size: 1, sha256: "0".repeat(64), status: "open" }],
    upload_parts: [{ upload_id: upload, n: 0, bytes_base64: "AA==" }],
    fetch_requests: [{ id: randomUUID(), kind: "link", url: "https://example.com/queued", status: "queued" }],
    index_requests: [{ id: randomUUID(), source_kind: "note", source_id: "note-1", version: 1, text: "示例日志", private: true }],
    capability_gates: [{ id: randomUUID(), gate: "x_smoke_passed", open: false }],
  };
}
