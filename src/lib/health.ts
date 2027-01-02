// 健康探针的深查（附录 B.2）：一个事务里读一行、写一行再回滚，只回三种结果，不带错误原文。
import { slotMode } from "./db/connection.ts";
import type { Db } from "./db/types.ts";
import type { EnvLike } from "./runtime/environment.ts";

export type DeepStatus = "ok" | "db_quota" | "db_unreachable";

// 服务商报额度或计算时长用完时的说法（Neon 的原文和常见变体）。
const QUOTA = /quota|compute time|exceeded .*limit|limit .*exceeded/i;

export function classifyDbError(error: unknown): "db_quota" | "db_unreachable" {
  const message = error instanceof Error ? error.message : String(error);
  return QUOTA.test(message) ? "db_quota" : "db_unreachable";
}

class Rollback extends Error {}

export async function probeDatabase(db: Db, timeoutMs = 8_000): Promise<DeepStatus> {
  const probe = db
    .tx(null, async (tx) => {
      await tx.query("select gate from capability_gates limit 1");
      await tx.exec("insert into runs (kind, job, status) values ('health', 'health-probe', 'success')");
      throw new Rollback();
    })
    .catch((error: unknown) => {
      if (error instanceof Rollback) return "ok" as const;
      return classifyDbError(error);
    });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"db_unreachable">((resolve) => {
    timer = setTimeout(() => resolve("db_unreachable"), timeoutMs);
  });
  try {
    return (await Promise.race([probe, deadline])) as DeepStatus;
  } finally {
    clearTimeout(timer);
  }
}

export type HealthBody = {
  status: DeepStatus;
  previewSchemaMode: string;
  slot: string | null;
  generation: number | null;
  sharedDatabaseVars?: string[];
};

export function deepBody(status: DeepStatus, env: EnvLike, binding: { slot: string; generation: number } | null): HealthBody {
  const body: HealthBody = {
    status,
    previewSchemaMode: env.PREVIEW_SCHEMA_MODE || "shared",
    slot: binding?.slot ?? null,
    generation: binding?.generation ?? null,
  };
  // 开了槽位时报出这次部署里还设着哪些共享测试库变量（只报名字）。
  if (slotMode(env) || env.PREVIEW_SCHEMA_MODE === "slots") {
    body.sharedDatabaseVars = ["DATABASE_URL", "WORKER_DATABASE_URL"].filter((name) => (env[name] ?? "").trim() !== "");
  }
  return body;
}
