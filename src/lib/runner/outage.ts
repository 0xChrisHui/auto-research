// 数据库额度用完或连不上时采集器整个停下（计划 1.9、NP-09）。提醒表也在这个库里，
// 所以用本机状态文件去重，直接经邮件适配器发一封；下一轮照常试连，连上就清掉状态。
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { AdapterError } from "../adapters/common.ts";
import type { AdapterMode } from "../adapters/mode.ts";
import type { Resend } from "../adapters/resend.ts";
import { allowedRecipients, mailSender } from "../alerts/notify.ts";
import { OUTAGE_TEXT, type OutageKind } from "../db/outage.ts";
import type { EnvLike } from "../runtime/environment.ts";

/** 采集器用户主目录下（计划 3.1 第 9 项）。 */
export const collectorStateFile = (): string => join(homedir(), "state", "collector-status.json");

type Outage = { since: string; alerted: boolean; attempts: number };

const WINDOW_MS = 24 * 60 * 60_000;
const MAX_ATTEMPTS = 4;

async function read(file: string): Promise<Outage | null> {
  try {
    const value = JSON.parse(await readFile(file, "utf8")) as { databaseOutage?: Outage };
    return value.databaseOutage ?? null;
  } catch {
    return null;
  }
}

// 先写临时文件再改名：中途断电不留半个文件。
async function write(file: string, outage: Outage): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify({ databaseOutage: outage }), { mode: 0o600 });
  await rename(`${file}.tmp`, file);
}

export const clearOutage = (file: string): Promise<void> => rm(file, { force: true });

export type OutageReport = "sent" | "already" | "retry" | "failed" | "skipped";

export async function reportOutage(
  kind: OutageKind,
  deps: { file: string; env: EnvLike; mode: AdapterMode; resend: Resend; now: Date },
): Promise<OutageReport> {
  const outage = (await read(deps.file)) ?? { since: deps.now.toISOString(), alerted: false, attempts: 0 };
  if (outage.alerted) return "already";
  const to = allowedRecipients(deps.env)[0];
  const from = mailSender(deps.env, deps.mode);
  if (!to || !from) {
    await write(deps.file, { ...outage, alerted: true });
    return "skipped";
  }
  const attempts = outage.attempts + 1;
  // 先记次数再发：发到一半被杀掉，下一轮用同一个幂等键重试。
  await write(deps.file, { ...outage, attempts });
  try {
    await deps.resend.send({
      from,
      to,
      subject: `采集器已停下：${OUTAGE_TEXT[kind]}`,
      text:
        kind === "quota"
          ? "数据库额度用完，采集器整轮停下。额度恢复后自动继续；要提前恢复，到数据库服务商后台看用量。"
          : "数据库连不上，采集器整轮停下。每一轮会再试连一次，连上后自动继续。",
      idempotencyKey: `db-outage:${outage.since}`,
    });
    await write(deps.file, { ...outage, attempts, alerted: true });
    return "sent";
  } catch (error) {
    const retry =
      error instanceof AdapterError &&
      ["rate_limit", "unavailable", "timeout"].includes(error.kind) &&
      attempts < MAX_ATTEMPTS &&
      deps.now.getTime() - new Date(outage.since).getTime() < WINDOW_MS;
    await write(deps.file, { ...outage, attempts, alerted: !retry });
    return retry ? "retry" : "failed";
  }
}
