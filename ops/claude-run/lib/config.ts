// /etc/auto-research/claude-run.conf：一行一个 KEY=value，# 开头是注释。不含任何密钥。
import { readFileSync } from "node:fs";
import { parseClock, type Window } from "./time.ts";

export type BridgeConfig = {
  window: Window;
  prodDailyCap: number;
  timeoutMs: number;
  maxTurns: number;
  pinnedVersion: string;
  tokenIssuedOn: string | null;
  claudeBin: string;
  stateDir: string;
  workDir: string;
  claudeConfigDir: string;
  sessionsDir: string;
};

const DEFAULTS: Record<string, string> = {
  WINDOW_START: "01:00",
  WINDOW_END: "07:00",
  TIMEZONE: "UTC",
  PROD_DAILY_CAP: "150",
  TIMEOUT_SECONDS: "600",
  MAX_TURNS: "3",
  TOKEN_ISSUED_ON: "",
};

const REQUIRED = ["PINNED_VERSION", "CLAUDE_BIN", "STATE_DIR", "WORK_DIR", "CLAUDE_CONFIG_DIR", "SESSIONS_DIR"];

export function parseConfig(text: string): BridgeConfig {
  const values: Record<string, string> = { ...DEFAULTS };
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const at = trimmed.indexOf("=");
    if (at <= 0) throw new Error("bad_line");
    values[trimmed.slice(0, at).trim()] = trimmed.slice(at + 1).trim();
  }
  for (const key of REQUIRED) if (!values[key]) throw new Error(`missing_${key}`);
  const start = parseClock(values.WINDOW_START ?? "");
  const end = parseClock(values.WINDOW_END ?? "");
  if (start === null || end === null || start === end) throw new Error("bad_window");
  const timezone = values.TIMEZONE ?? "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    throw new Error("bad_timezone");
  }
  const integer = (key: string, min: number, max: number) => {
    const value = Number(values[key]);
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`bad_${key}`);
    return value;
  };
  const issued = values.TOKEN_ISSUED_ON ?? "";
  if (issued !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(issued)) throw new Error("bad_TOKEN_ISSUED_ON");
  return {
    window: { start, end, timezone },
    prodDailyCap: integer("PROD_DAILY_CAP", 0, 10000),
    timeoutMs: integer("TIMEOUT_SECONDS", 1, 900) * 1000,
    maxTurns: integer("MAX_TURNS", 1, 10),
    pinnedVersion: values.PINNED_VERSION ?? "",
    tokenIssuedOn: issued === "" ? null : issued,
    claudeBin: values.CLAUDE_BIN ?? "",
    stateDir: values.STATE_DIR ?? "",
    workDir: values.WORK_DIR ?? "",
    claudeConfigDir: values.CLAUDE_CONFIG_DIR ?? "",
    sessionsDir: values.SESSIONS_DIR ?? "",
  };
}

export function loadConfig(file: string): BridgeConfig {
  return parseConfig(readFileSync(file, "utf8"));
}
