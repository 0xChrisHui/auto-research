// POST /api/debug/fixtures/seed（计划 3.5）：只写前置数据，全部带本次运行编号。
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import { adminDb } from "../db/admin.ts";
import { serverDb } from "../db/server.ts";
import { isSeedTable, SEED_ORDER, type SeedTable } from "../db/tables.ts";
import type { Insert, Tx, Values } from "../db/types.ts";
import { validRun } from "../auth/config.ts";
import { BridgeStep, HttpRule, Mocks } from "./mock-scripts.ts";
import { ensureRun, mergeSetting, readSettings, writeSetting } from "./runs.ts";

const MAX_RANDOM_BYTES = 8 * 1024 * 1024;

export const SeedRequest = z.strictObject({
  run: z.string().refine(validRun, "运行编号不合规"),
  rows: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))).optional(),
  budgetShare: z.number().nonnegative().max(1000).optional(),
  gates: z.record(z.string(), z.boolean()).optional(),
  claudeBackend: z.enum(["api", "subscription"]).optional(),
  fakeBridge: z.array(BridgeStep).optional(),
  mocks: Mocks.optional(),
  reserveEstimate: z.record(z.string(), z.number().int().nonnegative()).optional(),
  capabilities: z.record(z.string(), z.enum(["mock", "unconfigured"])).optional(),
});

export type SeedRequest = z.infer<typeof SeedRequest>;

/** 板块自己的表经注册表的 fixtures 登记种入函数。 */
export type TableSeeder = (tx: Tx, run: string, rows: Values[]) => Promise<string[]>;

export class SeedError extends Error {}

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

// 语义字段换成列：令牌只存哈希和前缀；快照压缩；分片按 base64 给。
export function prepareRow(table: SeedTable, row: Values): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  delete out.fixture_run;
  if (table === "api_tokens" && typeof out.token === "string") {
    out.token_hash = sha256(out.token);
    out.prefix = out.token.slice(0, 8);
    delete out.token;
  }
  if (table === "snapshots") {
    const size = out.random_bytes;
    let raw: Buffer | null = null;
    if (typeof size === "number") {
      if (!Number.isInteger(size) || size < 0 || size > MAX_RANDOM_BYTES) throw new SeedError("random_bytes 超出范围");
      raw = randomBytes(size);
      out.content_type ??= "application/octet-stream";
      delete out.random_bytes;
    } else if (typeof out.content === "string") {
      raw = Buffer.from(out.content, "utf8");
    }
    if (raw) {
      out.content = gzipSync(raw);
      out.content_encoding = "gzip";
      out.size = raw.length;
      out.sha256 = sha256(raw);
    }
  }
  if (table === "upload_parts" && typeof out.bytes_base64 === "string") {
    const data = Buffer.from(out.bytes_base64, "base64");
    out.data = data;
    out.size = data.length;
    out.sha256 = sha256(data);
    delete out.bytes_base64;
  }
  if (table === "budget_ledger" && out.month === undefined && typeof out.period === "string") {
    out.month = out.period.slice(0, 7);
  }
  return out;
}

function conflictClause(table: SeedTable, row: Record<string, unknown>): string {
  const update = (keys: string[]) =>
    Object.keys(row)
      .filter((column) => !["id", "fixture_run", ...keys].includes(column))
      .map((column) => `"${column}" = excluded."${column}"`)
      .join(", ");
  // 状态和闸门是单行的"当前值"，再种一次就覆盖；索引请求按唯一键去重（和 enqueueIndex 一样）。
  if (table === "claude_sub_status") return `on conflict ((coalesce(fixture_run, ''))) do update set ${update([])}`;
  if (table === "capability_gates") return `on conflict ((coalesce(fixture_run, '')), gate) do update set ${update(["gate"])}`;
  if (table === "index_requests") return "on conflict do nothing";
  return "";
}

function rowId(row: Record<string, unknown>): string {
  return String(row.id ?? row.run ?? `${String(row.item_id ?? row.upload_id)}:${String(row.topic_id ?? row.n)}`);
}

async function insertRows(tx: Tx, run: string, table: SeedTable, rows: Values[]): Promise<string[]> {
  const ids: string[] = [];
  for (const row of rows) {
    const prepared = { ...prepareRow(table, row), fixture_run: run };
    const inserted = await tx.insert(table, prepared as unknown as Insert<SeedTable>, conflictClause(table, prepared));
    if (inserted) ids.push(rowId(inserted as Record<string, unknown>));
  }
  return ids;
}

async function writeSettings(tx: Tx, input: SeedRequest): Promise<void> {
  const { run } = input;
  if (input.budgetShare !== undefined) await writeSetting(tx, run, "budgetShare", input.budgetShare);
  if (input.claudeBackend) await writeSetting(tx, run, "claudeBackend", input.claudeBackend);
  if (input.fakeBridge) await writeSetting(tx, run, "fakeBridge", { steps: input.fakeBridge, next: 0 });
  if (input.reserveEstimate) await mergeSetting(tx, run, "reserveEstimate", input.reserveEstimate);
  if (input.capabilities) await mergeSetting(tx, run, "capabilities", input.capabilities);
  if (input.mocks?.claude) await mergeSetting(tx, run, "mocks.claude", input.mocks.claude);
  if (input.mocks?.dns) await mergeSetting(tx, run, "mocks.dns", input.mocks.dns);
  if (input.mocks?.http) {
    // 同一个 url 子串的规则后写覆盖先写，计数从头开始。
    const current = ((await readSettings(tx))["mocks.http"] as HttpRule[] | undefined) ?? [];
    const urls = new Set(input.mocks.http.map((rule) => rule.url));
    await writeSetting(tx, run, "mocks.http", [...current.filter((rule) => !urls.has(rule.url)), ...input.mocks.http]);
  }
  for (const [gate, open] of Object.entries(input.gates ?? {})) {
    await tx.insert(
      "capability_gates",
      { fixture_run: run, gate, open, opened_at: open ? new Date().toISOString() : null },
      "on conflict ((coalesce(fixture_run, '')), gate) do update set open = excluded.open, opened_at = excluded.opened_at",
    );
  }
}

export async function seed(input: SeedRequest, boardSeeders: ReadonlyMap<string, TableSeeder> = new Map()) {
  const rows = input.rows ?? {};
  for (const table of Object.keys(rows)) {
    if (!isSeedTable(table) && !boardSeeders.has(table)) throw new SeedError(`不认识的表 ${table}`);
  }
  const inserted: Record<string, string[]> = {};
  await serverDb().tx(input.run, async (tx) => {
    await ensureRun(tx, input.run);
    for (const table of SEED_ORDER) {
      const list = rows[table];
      // 调用桥状态 web 角色只读，走 worker 连接另写。
      if (!list || table === "claude_sub_status") continue;
      inserted[table] = await insertRows(tx, input.run, table, list);
    }
    for (const [table, seeder] of boardSeeders) {
      const list = rows[table];
      if (list) inserted[table] = await seeder(tx, input.run, list);
    }
    await writeSettings(tx, input);
  });
  const status = rows.claude_sub_status;
  if (status) {
    await adminDb().tx(input.run, async (tx) => {
      inserted.claude_sub_status = await insertRows(tx, input.run, "claude_sub_status", status);
    });
  }
  return { run: input.run, inserted };
}
