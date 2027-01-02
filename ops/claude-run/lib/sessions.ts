// 场次：root 写在 SESSIONS_DIR 里的 JSON 文件；用掉的次数记在 quota.json。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type SessionFile = {
  name: string;
  entry: "test" | "prod";
  commit: string;
  openedAt: string;
  deadline: string;
  maxCalls: number;
};

/** 次数按"场次名加开场时间"记，关了重开不会沿用旧计数。 */
export const sessionKey = (s: Pick<SessionFile, "name" | "openedAt">) => `${s.name}@${s.openedAt}`;

export const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

export function parseSession(text: string): SessionFile | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const s = raw as Partial<SessionFile>;
  if (
    typeof s?.name !== "string" || !SESSION_NAME.test(s.name) ||
    (s.entry !== "test" && s.entry !== "prod") ||
    typeof s.commit !== "string" || !/^[0-9a-f]{7,40}$/.test(s.commit) ||
    typeof s.openedAt !== "string" || Number.isNaN(Date.parse(s.openedAt)) ||
    typeof s.deadline !== "string" || Number.isNaN(Date.parse(s.deadline)) ||
    typeof s.maxCalls !== "number" || !Number.isInteger(s.maxCalls) || s.maxCalls < 1 || s.maxCalls > 100
  ) {
    return null;
  }
  return s as SessionFile;
}

export function listSessions(dir: string): SessionFile[] {
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const sessions: SessionFile[] = [];
  for (const name of names) {
    const session = parseSession(readFileSync(join(dir, name), "utf8"));
    if (session && `${session.name}.json` === name) sessions.push(session);
  }
  return sessions;
}

/** 这个入口现在开着的场次（没过期、还有次数），最早到期的优先。 */
export function activeSession(
  sessions: SessionFile[],
  used: Record<string, number>,
  entry: "test" | "prod",
  now: Date,
): (SessionFile & { remaining: number }) | null {
  const open = sessions
    .filter((s) => s.entry === entry && Date.parse(s.openedAt) <= now.getTime() && Date.parse(s.deadline) > now.getTime())
    .map((s) => ({ ...s, remaining: s.maxCalls - (used[sessionKey(s)] ?? 0) }))
    .filter((s) => s.remaining > 0)
    .sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline));
  return open[0] ?? null;
}
