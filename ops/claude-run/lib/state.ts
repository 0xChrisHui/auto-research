// 状态文件 quota.json（调用桥用户自己的目录）和一把文件锁。扣次数要先落盘再启动命令行。
import { spawnSync } from "node:child_process";
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { ChannelDisabled } from "./protocol.ts";

export type QuotaState = {
  days: Record<string, { prod: number; test: number }>;
  sessions: Record<string, number>;
  usageLimitUntil: string | null;
  disabled: { reason: ChannelDisabled; since: string } | null;
  lastSuccessAt: string | null;
  lastVerify: { at: string; ok: boolean; reason: string | null } | null;
  cliVersion: string | null;
};

export const emptyState = (): QuotaState => ({
  days: {},
  sessions: {},
  usageLimitUntil: null,
  disabled: null,
  lastSuccessAt: null,
  lastVerify: null,
  cliVersion: null,
});

const stateFile = (dir: string) => join(dir, "quota.json");

export function readState(dir: string): QuotaState {
  let text: string;
  try {
    text = readFileSync(stateFile(dir), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
    throw error;
  }
  // 坏文件不能当成"一次没用过"，直接报错停下。
  return { ...emptyState(), ...(JSON.parse(text) as Partial<QuotaState>) };
}

export function writeState(dir: string, state: QuotaState): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `quota.json.${process.pid}.tmp`);
  const fd = openSync(temp, "w", 0o600);
  try {
    writeSync(fd, `${JSON.stringify(state, null, 2)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, stateFile(dir));
  const dirFd = openSync(dir, "r");
  try {
    fsyncSync(dirFd);
  } finally {
    closeSync(dirFd);
  }
}

/** 只保留最近 40 天的每日计数。 */
export function pruneDays(state: QuotaState): void {
  const keys = Object.keys(state.days).sort();
  for (const key of keys.slice(0, Math.max(0, keys.length - 40))) delete state.days[key];
}

/**
 * 两个套接字的服务实例共用的单并发锁（内核 flock，进程退出自动释放，不会留下死锁）。
 * 拿不到返回 null。
 */
export function tryLock(dir: string): (() => void) | null {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const fd = openSync(join(dir, "lock"), "a", 0o600);
  const result = spawnSync("flock", ["--exclusive", "--nonblock", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
  if (result.status !== 0) {
    closeSync(fd);
    if (result.error) throw new Error("flock_unavailable");
    return null;
  }
  return () => closeSync(fd);
}
