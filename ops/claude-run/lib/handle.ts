// 一条请求从头到尾（计划 1.17）：先过不花钱的检查，扣次数落盘，再启动命令行。桥不重试。
import { classifyCliRun } from "./classify.ts";
import { cliEnv, forbiddenEnvNames, projectConfigEntries, runArgs, runCommand, type Env } from "./cli.ts";
import type { BridgeConfig } from "./config.ts";
import {
  parseRequest,
  type BridgeResponse,
  type ChannelDisabled,
  type ErrorKind,
  type RouteTable,
  type RunRequest,
  type RunResponse,
  type StatusResponse,
  type VerifyResponse,
} from "./protocol.ts";
import { activeSession, listSessions, sessionKey } from "./sessions.ts";
import { pruneDays, readState, tryLock, writeState, type QuotaState } from "./state.ts";
import { inWindow, localDate, localParts, nextWindowStart, zonedToUtc } from "./time.ts";

export type BridgeDeps = {
  entry: "prod" | "test";
  env: Env;
  config: BridgeConfig;
  routes: RouteTable;
  now: () => Date;
};

const TOKEN_REMIND_AFTER_DAYS = 330;

type Preflight = { ok: true; cliVersion: string } | { ok: false; reason: ChannelDisabled; detail: string; cliVersion: string | null };

/** 不调模型的核对：环境、工作目录、版本、认证方式。 */
async function preflight(deps: BridgeDeps): Promise<Preflight> {
  const { config } = deps;
  const forbidden = forbiddenEnvNames(deps.env);
  if (forbidden.length > 0) return { ok: false, reason: "env_forbidden", detail: forbidden.join(","), cliVersion: null };
  let entries: string[];
  try {
    entries = projectConfigEntries(config.workDir);
  } catch {
    return { ok: false, reason: "cwd_config", detail: "work_dir_unreadable", cliVersion: null };
  }
  if (entries.length > 0) return { ok: false, reason: "cwd_config", detail: entries.join(","), cliVersion: null };
  const env = cliEnv(deps.env, config);
  const version = await runCommand(config.claudeBin, ["--version"], { cwd: config.workDir, env, timeoutMs: 20_000 });
  const cliVersion = version.stdout.trim().split(/\s+/)[0] ?? "";
  if (version.exitCode !== 0 || cliVersion !== config.pinnedVersion) {
    return { ok: false, reason: "version_mismatch", detail: "cli_version", cliVersion: cliVersion || null };
  }
  const auth = await runCommand(config.claudeBin, ["auth", "status", "--json"], { cwd: config.workDir, env, timeoutMs: 30_000 });
  let method: unknown;
  try {
    method = (JSON.parse(auth.stdout) as { authMethod?: unknown }).authMethod;
  } catch {
    method = undefined;
  }
  // 只认长期令牌；api_key 一类会改走 API 计费（CC-08）。
  if (auth.exitCode !== 0 || method !== "oauth_token") {
    return { ok: false, reason: "auth_failed", detail: "auth_method", cliVersion };
  }
  return { ok: true, cliVersion };
}

function tomorrowFirstWindow(now: Date, config: BridgeConfig): Date {
  const { timezone } = config.window;
  const p = localParts(now, timezone);
  const midnight = zonedToUtc(p.year, p.month, p.day + 1, 0, 0, timezone);
  return nextWindowStart(new Date(midnight.getTime() - 1), config.window);
}

type Gate =
  | { ok: true; sessionKey: string | null }
  | { ok: false; errorKind: ErrorKind; nextEligibleAt?: Date };

/** 窗口、每日上限、场次。 */
function gate(deps: BridgeDeps, state: QuotaState, now: Date): Gate {
  const { config, entry } = deps;
  const session = activeSession(listSessions(config.sessionsDir), state.sessions, entry, now);
  if (entry === "test") {
    // 夜间窗口里测试套接字一律不服务，免得和正式整理抢单并发。
    if (inWindow(now, config.window) || !session) return { ok: false, errorKind: "window_closed" };
    return { ok: true, sessionKey: sessionKey(session) };
  }
  if (session) return { ok: true, sessionKey: sessionKey(session) };
  if (!inWindow(now, config.window)) {
    return { ok: false, errorKind: "window_closed", nextEligibleAt: nextWindowStart(now, config.window) };
  }
  const today = state.days[localDate(now, config.window.timezone)];
  if ((today?.prod ?? 0) >= config.prodDailyCap) {
    return { ok: false, errorKind: "daily_cap", nextEligibleAt: tomorrowFirstWindow(now, config) };
  }
  return { ok: true, sessionKey: null };
}

async function run(deps: BridgeDeps, request: RunRequest): Promise<RunResponse> {
  const { config, entry } = deps;
  const base = { op: "run" as const, taskId: request.taskId, attempt: request.attempt };
  const refuse = (errorKind: ErrorKind, extra: Partial<RunResponse> = {}): RunResponse => ({ ...base, ok: false, errorKind, ...extra });
  const disabledResponse = (reason: ChannelDisabled, detail: string) =>
    refuse(reason === "auth_failed" ? "auth_failed" : "other", { channelDisabled: reason, detail });

  const release = tryLock(config.stateDir);
  if (!release) return refuse("busy");
  try {
    const state = readState(config.stateDir);
    const now = deps.now();
    if (state.disabled) return disabledResponse(state.disabled.reason, "disabled_until_verify");
    if (state.usageLimitUntil && Date.parse(state.usageLimitUntil) > now.getTime()) {
      return refuse("usage_limit", { nextEligibleAt: state.usageLimitUntil });
    }
    const allowed = gate(deps, state, now);
    if (!allowed.ok) {
      return refuse(allowed.errorKind, allowed.nextEligibleAt ? { nextEligibleAt: allowed.nextEligibleAt.toISOString() } : {});
    }
    const checked = await preflight(deps);
    if (!checked.ok) {
      state.disabled = { reason: checked.reason, since: now.toISOString() };
      state.cliVersion = checked.cliVersion ?? state.cliVersion;
      writeState(config.stateDir, state);
      return disabledResponse(checked.reason, checked.detail);
    }
    // 扣次数并落盘之后才启动命令行；重启或重跑扣同一场。
    const date = localDate(now, config.window.timezone);
    const day = state.days[date] ?? { prod: 0, test: 0 };
    day[entry] += 1;
    state.days[date] = day;
    if (allowed.sessionKey) state.sessions[allowed.sessionKey] = (state.sessions[allowed.sessionKey] ?? 0) + 1;
    state.cliVersion = checked.cliVersion;
    pruneDays(state);
    writeState(config.stateDir, state);

    const result = await runCommand(config.claudeBin, runArgs(request, config.maxTurns), {
      cwd: config.workDir,
      env: cliEnv(deps.env, config),
      input: request.input,
      timeoutMs: Math.min(request.timeoutMs ?? config.timeoutMs, config.timeoutMs),
    });
    const finishedAt = deps.now();
    const outcome = classifyCliRun(result, finishedAt, config.window.timezone);
    const response: RunResponse = {
      ...base,
      ok: outcome.ok,
      usage: outcome.usage,
      cliVersion: checked.cliVersion,
      ...(outcome.costMicroUsdEstimate === null ? {} : { costMicroUsdEstimate: outcome.costMicroUsdEstimate }),
    };
    if (outcome.ok) {
      response.structuredOutput = outcome.structuredOutput;
      state.lastSuccessAt = finishedAt.toISOString();
    } else {
      response.errorKind = outcome.errorKind ?? "other";
    }
    if (outcome.errorKind === "usage_limit") {
      const until = outcome.resetAt ?? nextWindowStart(finishedAt, config.window);
      state.usageLimitUntil = until.toISOString();
      response.nextEligibleAt = state.usageLimitUntil;
    }
    if (outcome.errorKind === "auth_failed") {
      state.disabled = { reason: "auth_failed", since: finishedAt.toISOString() };
      response.channelDisabled = "auth_failed";
    }
    writeState(config.stateDir, state);
    return response;
  } finally {
    release();
  }
}

async function verify(deps: BridgeDeps): Promise<VerifyResponse> {
  const release = tryLock(deps.config.stateDir);
  if (!release) return { op: "verify", ok: false, reason: "busy", cliVersion: null };
  try {
    const state = readState(deps.config.stateDir);
    const checked = await preflight(deps);
    const at = deps.now().toISOString();
    state.cliVersion = checked.cliVersion ?? state.cliVersion;
    state.lastVerify = { at, ok: checked.ok, reason: checked.ok ? null : checked.reason };
    state.disabled = checked.ok ? null : { reason: checked.reason, since: state.disabled?.since ?? at };
    writeState(deps.config.stateDir, state);
    return { op: "verify", ok: checked.ok, reason: checked.ok ? null : checked.reason, cliVersion: checked.cliVersion };
  } finally {
    release();
  }
}

function status(deps: BridgeDeps): StatusResponse {
  const { config, entry } = deps;
  const state = readState(config.stateDir);
  const now = deps.now();
  const date = localDate(now, config.window.timezone);
  const session = activeSession(listSessions(config.sessionsDir), state.sessions, entry, now);
  const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const issued = config.tokenIssuedOn ? Date.parse(`${config.tokenIssuedOn}T00:00:00Z`) : null;
  return {
    op: "status",
    ok: true,
    env: entry,
    now: now.toISOString(),
    window: {
      start: clock(config.window.start),
      end: clock(config.window.end),
      timezone: config.window.timezone,
      open: inWindow(now, config.window),
      nextStart: nextWindowStart(now, config.window).toISOString(),
    },
    today: { date, prodCalls: state.days[date]?.prod ?? 0, testCalls: state.days[date]?.test ?? 0 },
    dailyCap: config.prodDailyCap,
    session: session ? { name: session.name, remaining: session.remaining, deadline: session.deadline } : null,
    usageLimitUntil: state.usageLimitUntil && Date.parse(state.usageLimitUntil) > now.getTime() ? state.usageLimitUntil : null,
    disabled: state.disabled,
    lastSuccessAt: state.lastSuccessAt,
    lastVerify: state.lastVerify,
    cliVersion: state.cliVersion,
    pinnedVersion: config.pinnedVersion,
    tokenIssuedOn: config.tokenIssuedOn,
    tokenReminderDue: issued !== null && now.getTime() >= issued + TOKEN_REMIND_AFTER_DAYS * 24 * 3600 * 1000,
  };
}

export async function handleLine(line: string, deps: BridgeDeps): Promise<BridgeResponse> {
  const parsed = parseRequest(line, deps.routes);
  if (!parsed.ok) return { op: "error", ok: false, errorKind: "other", detail: `bad_request:${parsed.detail}` };
  if (parsed.request.op === "status") return status(deps);
  if (parsed.request.op === "verify") return verify(deps);
  return run(deps, parsed.request);
}
