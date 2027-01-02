import { mkdtemp, readFile, rm } from "node:fs/promises";
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { databaseClientConfig } from "../../../.github/scripts/migrate-schema.mjs";
import type { JobDefinition } from "../contracts/registry.ts";
import { databaseNotice } from "../http.ts";
import { reportOutage } from "../runner/outage.ts";
import { runJob } from "../runner/run-job.ts";
import { tick } from "../runner/tick.ts";
import { testDatabase, type TestDatabase } from "../testing/database.ts";
import { sample } from "../testing/samples.ts";
import { connectionString, DatabaseConfigError } from "./connection.ts";
import { CONNECT_TIMEOUT_MS, connectWithRetry } from "./database.ts";
import { databaseOutage, markDatabaseError, OUTAGE_DIGEST } from "./outage.ts";
import type { Db } from "./types.ts";

// Neon Postgres 的外部契约（NP-01～NP-09 里归地基的离线部分），用 src/lib/adapters/samples/neon 的合成样例。

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const input = (name: string) => sample("neon", name).input;

const appSources = (dir = join(ROOT, "src")): string[] =>
  (readdirSync(dir, { recursive: true }) as string[])
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.startsWith("lib/testing/"))
    .map((file) => readFileSync(join(dir, file), "utf8"));

const migrations = () =>
  readdirSync(join(ROOT, "db/migrations"))
    .filter((name) => name.endsWith(".sql"))
    .map((name) => readFileSync(join(ROOT, "db/migrations", name), "utf8"));

// 会话级状态：不带 local 的 SET search_path / app.*，以及不带 xact 的咨询锁。
const SESSION_STATE = /\bset\s+(?!local\b)(session\s+)?(search_path|app\.)|pg_(try_)?advisory_lock(_shared)?\s*\(/i;
const EXTENSION = /\bextension\b/i;
const QUALIFIED_SCHEMA = /\bpublic\.|\bschema\s+public\b|\bbusiness_(test|prod)\./i;

const quotaError = () => markDatabaseError(Object.assign(new Error("合成：计算时长额度用完"), { code: "53000" }));

const brokenDb = (error: () => unknown): Db => ({
  role: "worker",
  tx: async () => {
    throw error();
  },
  schema: async () => "business_test",
});

describe("连接与 TLS", () => {
  it("NP-01 应用用池化串；不在池化连接上用会话级 SET 或会话级咨询锁；迁移串必须直连 5432", () => {
    const env = input("np-pooled-url") as Record<string, string>;
    expect(connectionString(env, "web")).toContain("-pooler.");

    for (const statement of input("np-session-set").sql as string[]) expect(statement).toMatch(SESSION_STATE);
    for (const statement of input("np-tx-local").sql as string[]) expect(statement).not.toMatch(SESSION_STATE);
    expect(appSources().filter((source) => SESSION_STATE.test(source))).toEqual([]);

    const pooled = (input("np-migrator-pooled") as Record<string, string>).TEST_MIGRATOR_DATABASE_URL!.replace("<合成密码>", "x");
    const host = new URL(pooled).hostname;
    expect(() => databaseClientConfig(pooled, { role: "test_migrator", host, database: "neondb" })).toThrow();
  });

  it("NP-02 远程库要校验证书：require、verify-full 放行，disable、prefer、没写和放松校验的参数拒绝", () => {
    const url = (query: string) => ({ DATABASE_URL: `postgresql://test_web:x@ep-example-0001-pooler.example.invalid/neondb${query}` });
    for (const mode of [input("np-sslmode-require").sslmode as string, "verify-full", "verify-ca"]) {
      expect(() => connectionString(url(`?sslmode=${mode}`), "web")).not.toThrow();
    }
    for (const query of [`?sslmode=${input("np-sslmode-disable").sslmode}`, "?sslmode=prefer", "?sslmode=no-verify", "", "?sslmode=require&uselibpqcompat=true"]) {
      expect(() => connectionString(url(query), "web"), query).toThrow(DatabaseConfigError);
    }
    // 本机回环的一次性库不要求。
    expect(() => connectionString({ DATABASE_URL: "postgresql://test_web@127.0.0.1:55432/rehearsal" }, "web")).not.toThrow();
  });

  it("NP-03 连接超时 15 秒，唤醒中的失败按退避重试、一共最多 3 次；配置错误不重试；不加心跳", async () => {
    expect(CONNECT_TIMEOUT_MS).toBe(15_000);

    const attempts = (input("np-cold-start-fail-3x").attempts as { error: { message: string } }[]).map((entry) => entry.error);
    const waits: number[] = [];
    let calls = 0;
    const failing = connectWithRetry(
      async () => {
        throw Object.assign(new Error(attempts[calls++]!.message), {});
      },
      async (ms) => void waits.push(ms),
    );
    await expect(failing).rejects.toMatchObject({ digest: OUTAGE_DIGEST });
    expect({ calls, waits }).toEqual({ calls: 3, waits: [1_000, 2_000] });
    expect(databaseOutage(new Error(attempts[0]!.message))).toBe("unreachable");

    let tries = 0;
    const slept = input("np-terminated-after-sleep").error as { code: string; message: string };
    await expect(
      connectWithRetry(
        async () => {
          if (tries++ === 0) throw Object.assign(new Error(slept.message), { code: slept.code });
          return "ok";
        },
        async () => {},
      ),
    ).resolves.toBe("ok");

    let insecure = 0;
    await expect(
      connectWithRetry(
        async () => {
          insecure += 1;
          throw new Error((input("np-insecure-error").error as { message: string }).message);
        },
        async () => {},
      ),
    ).rejects.toThrow();
    expect(insecure).toBe(1);

    expect(appSources(join(ROOT, "src/lib/db")).join("\n")).not.toMatch(/setInterval/);
  });
});

describe("扩展与迁移", () => {
  it("NP-04 迁移里不建扩展；HNSW 索引只建在 halfvec 上", () => {
    expect(input("np-migration-extension").sql).toMatch(EXTENSION);
    for (const sql of migrations()) {
      expect(sql).not.toMatch(EXTENSION);
      expect(sql).not.toMatch(/hnsw\s*\([^)]*\bvector_/i);
    }
  });

  it("NP-06 扩展装在业务 schema：迁移不用 public，也不写 schema 限定名", () => {
    for (const sql of migrations()) expect(sql).not.toMatch(QUALIFIED_SCHEMA);
    expect("create extension vector schema public;").toMatch(QUALIFIED_SCHEMA);
    expect(migrations().join("\n")).toMatch(/halfvec\(1024\)/);
  });
});

describe("额度用完或连不上（NP-09）", () => {
  let db: TestDatabase;
  let dir: string;
  beforeAll(async () => {
    db = await testDatabase();
    dir = await mkdtemp(join(tmpdir(), "ar-outage-"));
  });
  afterAll(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  const env = { ALERT_RECIPIENTS: "owner@example.invalid" };

  it("NP-09 53000、402、project size limit 都认作额度用完", () => {
    expect(databaseOutage(input("np-53000").error)).toBe("quota");
    const transfer = input("np-402-transfer") as { http_status: number; body: { message: string } };
    expect(databaseOutage({ status: transfer.http_status, message: transfer.body.message })).toBe("quota");
    expect(databaseOutage(input("np-size-limit").error)).toBe("quota");
    expect(databaseOutage(new Error("duplicate key value violates unique constraint"))).toBeNull();
  });

  it("NP-09 采集器整轮停下，只发一封提醒；连上以后清掉状态", async () => {
    const stateFile = join(dir, "collector-status.json");
    const ran: string[] = [];
    const job: JobDefinition = {
      name: "foundation.outage-probe",
      host: "server",
      everyMinutes: 15,
      manual: "allowed",
      run: async () => {
        ran.push("ran");
        return { outcome: "done" };
      },
    };

    const stopped = await tick({ db: brokenDb(quotaError), host: "server", jobs: [job], env, stateFile });
    expect(stopped).toEqual([{ job: "collector", outcome: "failed", reason: "暂时只读，采集器停下" }]);
    expect(ran).toEqual([]);
    const first = JSON.parse(await readFile(stateFile, "utf8")) as { databaseOutage: { since: string; alerted: boolean; attempts: number } };
    expect(first.databaseOutage).toMatchObject({ alerted: true, attempts: 1 });

    await tick({ db: brokenDb(quotaError), host: "server", jobs: [job], env, stateFile });
    expect(JSON.parse(await readFile(stateFile, "utf8"))).toEqual(first);

    await tick({ db: db.worker, host: "server", jobs: [], env, stateFile });
    await expect(readFile(stateFile, "utf8")).rejects.toThrow();
  });

  it("NP-09 邮件没发出去：限速类下一轮用同一个幂等键重试，拒绝类不再试", async () => {
    const { AdapterError } = await import("../adapters/common.ts");
    const keys: string[] = [];
    const resend = (kind: "rate_limit" | "auth") => ({
      send: async (mail: { idempotencyKey: string }) => {
        keys.push(mail.idempotencyKey);
        throw new AdapterError("resend", kind, "合成");
      },
    });
    const deps = { env, mode: "mock" as const, now: new Date(), file: join(dir, "retry.json") };
    expect(await reportOutage("unreachable", { ...deps, resend: resend("rate_limit") })).toBe("retry");
    expect(await reportOutage("unreachable", { ...deps, resend: resend("auth") })).toBe("failed");
    expect(await reportOutage("unreachable", { ...deps, resend: resend("auth") })).toBe("already");
    expect(new Set(keys).size).toBe(1);
  });

  it("NP-09 任务里碰到库出事：记一笔后整轮抛出；网页的写操作回“暂时只读”", async () => {
    const job: JobDefinition = {
      name: "foundation.quota-job",
      host: "server",
      manual: "allowed",
      run: async () => {
        throw quotaError();
      },
    };
    await expect(runJob(job, { db: db.worker, run: null, host: "server", env: {} })).rejects.toThrow("额度用完");
    const [row] = await db.admin<{ status: string; reason: string }>("select status, reason from business_test.runs where job = $1", [job.name]);
    expect(row).toEqual({ status: "failed", reason: "数据库额度用完或连不上" });

    const handler = databaseNotice(async () => {
      throw quotaError();
    });
    const response = await handler();
    expect({ status: response.status, body: await response.json() }).toEqual({ status: 503, body: { error: "暂时只读", message: "暂时只读" } });
  });
});
