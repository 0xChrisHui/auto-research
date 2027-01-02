import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { subscriptionRouteTable } from "../../../src/lib/contracts/claude-routes";
import { classifyCliRun } from "../lib/classify.ts";
import { parseConfig, type BridgeConfig } from "../lib/config.ts";
import { handleLine, type BridgeDeps } from "../lib/handle.ts";
import { parseRequest, type BridgeResponse, type RunResponse, type StatusResponse } from "../lib/protocol.ts";
import { localDate, parseResetTime } from "../lib/time.ts";
import routes from "../routes.json";

const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const SAMPLES = fileURLToPath(new URL("../../../src/lib/adapters/samples/claude-cli", import.meta.url));
const sample = (name: string) => JSON.parse(readFileSync(join(SAMPLES, `${name}.json`), "utf8"));

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type Setup = { root: string; home: string; config: BridgeConfig };

function setup(overrides: Record<string, string> = {}): Setup {
  const root = mkdtempSync(join(tmpdir(), "bridge-"));
  roots.push(root);
  for (const dir of ["home", "work", "state", "sessions", "claude"]) mkdirSync(join(root, dir));
  const values: Record<string, string> = {
    TIMEZONE: "UTC",
    WINDOW_START: "01:00",
    WINDOW_END: "07:00",
    PROD_DAILY_CAP: "2",
    TIMEOUT_SECONDS: "20",
    PINNED_VERSION: "2.1.330",
    TOKEN_ISSUED_ON: "2026-01-01",
    CLAUDE_BIN: FAKE,
    STATE_DIR: join(root, "state"),
    WORK_DIR: join(root, "work"),
    CLAUDE_CONFIG_DIR: join(root, "claude"),
    SESSIONS_DIR: join(root, "sessions"),
    ...overrides,
  };
  const config = parseConfig(Object.entries(values).map(([k, v]) => `${k}=${v}`).join("\n"));
  const home = join(root, "home");
  writeFileSync(join(home, "fake-scenario.json"), "{}");
  return { root, home, config };
}

const scenario = (s: Setup, value: unknown) => writeFileSync(join(s.home, "fake-scenario.json"), JSON.stringify(value));

function calls(s: Setup): { args: string[]; envKeys: string[]; stdin: string }[] {
  const file = join(s.home, "fake-calls.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
}

function openSession(s: Setup, name: string, maxCalls: number, entry: "test" | "prod", at: string, hours = 2) {
  writeFileSync(
    join(s.config.sessionsDir, `${name}.json`),
    JSON.stringify({
      name,
      entry,
      commit: "0123456789abcdef",
      openedAt: at,
      deadline: new Date(Date.parse(at) + hours * 3600_000).toISOString(),
      maxCalls,
    }),
  );
}

const DAY = "2026-12-28T12:00:00.000Z"; // 窗口外
const NIGHT = "2026-12-28T02:00:00.000Z"; // 窗口内

function deps(s: Setup, entry: "prod" | "test", now: string, env: Record<string, string> = {}): BridgeDeps {
  return {
    entry,
    env: { PATH: process.env.PATH ?? "", HOME: s.home, CLAUDE_CODE_OAUTH_TOKEN: "fake-token-0001", ...env },
    config: s.config,
    routes,
    now: () => new Date(now),
  };
}

const request = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    taskId: "ctask:test:assess.triage:item-1:v1",
    attempt: 1,
    route: "assess.triage",
    model: "claude-sonnet-5-6",
    effort: "low",
    systemPrompt: "给资料打分",
    input: "合成正文",
    schema: { type: "object" },
    ...extra,
  });

const asRun = (response: BridgeResponse) => response as RunResponse;

describe("调用桥：请求校验", () => {
  it("路由副本和应用的路由表一致", () => {
    expect(routes).toEqual(subscriptionRouteTable());
  });

  it("请求自带 env、未知字段、路由外的模型一律拒绝", () => {
    expect(parseRequest(request({ env: "prod" }), routes)).toEqual({ ok: false, detail: "env_not_allowed" });
    expect(parseRequest(request({ tools: "all" }), routes)).toEqual({ ok: false, detail: "unexpected_field" });
    expect(parseRequest(request({ model: "claude-opus-5-6" }), routes)).toMatchObject({ ok: false, detail: "model_or_effort_not_allowed" });
    expect(parseRequest(request({ route: "library.ask" }), routes)).toMatchObject({ ok: false, detail: "route_not_allowed" });
    expect(parseRequest(JSON.stringify({ op: "status", env: "prod" }), routes)).toMatchObject({ ok: false });
    expect(parseRequest("not json", routes)).toMatchObject({ ok: false, detail: "not_json" });
  });
});

describe("调用桥：启动前核对", () => {
  it(`${sample("cc-env-has-api-key").case}：环境里有 API key 时拒绝启动命令行`, async () => {
    const s = setup();
    openSession(s, "E3-1", 3, "test", DAY);
    const response = asRun(await handleLine(request(), deps(s, "test", DAY, { ANTHROPIC_API_KEY: "fake-key-0001" })));
    expect(response).toMatchObject({ ok: false, errorKind: "other", channelDisabled: "env_forbidden" });
    expect(calls(s)).toHaveLength(0);
  });

  it(`${sample("cc-auth-method-api-key").case}：认证方式不是长期令牌时拒绝，不扣次数`, async () => {
    const s = setup();
    openSession(s, "E3-1", 3, "test", DAY);
    scenario(s, { authStatus: sample("cc-auth-method-api-key").input.auth_status });
    const response = asRun(await handleLine(request(), deps(s, "test", DAY)));
    expect(response).toMatchObject({ errorKind: "auth_failed", channelDisabled: "auth_failed" });
    expect(calls(s)).toHaveLength(0);
    const status = (await handleLine('{"op":"status"}', deps(s, "test", DAY))) as StatusResponse;
    expect(status.session?.remaining).toBe(3);
    expect(status.disabled?.reason).toBe("auth_failed");
  });

  it(`${sample("cc-cwd-has-project-config").case}：工作目录里有项目设置时拒绝`, async () => {
    const s = setup();
    openSession(s, "E3-1", 3, "test", DAY);
    writeFileSync(join(s.config.workDir, ".mcp.json"), "{}");
    const response = asRun(await handleLine(request(), deps(s, "test", DAY)));
    expect(response).toMatchObject({ channelDisabled: "cwd_config" });
    expect(calls(s)).toHaveLength(0);
  });

  it(`${sample("cc-version-mismatch").case}：版本和登记的不一致时停用`, async () => {
    const s = setup();
    openSession(s, "E3-1", 3, "test", DAY);
    scenario(s, { version: sample("cc-version-mismatch").input.cli_version });
    const response = asRun(await handleLine(request(), deps(s, "test", DAY)));
    expect(response).toMatchObject({ channelDisabled: "version_mismatch" });
    // 改回一致版本后，停用要经 verify 才解除。
    scenario(s, {});
    expect(asRun(await handleLine(request(), deps(s, "test", DAY))).channelDisabled).toBe("version_mismatch");
    expect(await handleLine('{"op":"verify"}', deps(s, "test", DAY))).toMatchObject({ ok: true });
    expect(asRun(await handleLine(request(), deps(s, "test", DAY))).ok).toBe(true);
  });

  it("固定参数和重建的环境", async () => {
    const s = setup();
    openSession(s, "E3-1", 3, "test", DAY);
    const response = asRun(await handleLine(request(), deps(s, "test", DAY, { SECRET_THING: "x", DATABASE_URL: "x" })));
    expect(response).toMatchObject({ ok: true, cliVersion: "2.1.330", usage: { inputTokens: 10, outputTokens: 2 } });
    const [call] = calls(s);
    expect(call?.stdin).toBe("合成正文");
    expect(call?.envKeys.filter((k) => !["NODE_OPTIONS", "__CF_USER_TEXT_ENCODING"].includes(k))).toEqual(
      ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "DISABLE_AUTOUPDATER", "HOME", "LANG", "PATH", "TZ"],
    );
    const args = call?.args ?? [];
    expect(args.slice(0, 3)).toEqual(["-p", "--output-format", "json"]);
    for (const flag of ["--json-schema", "--system-prompt", "--strict-mcp-config", "--restricted", "--no-session-persistence", "--max-turns"]) {
      expect(args).toContain(flag);
    }
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--disallowedTools") + 1]).toBe("mcp__*");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
    expect(args[args.indexOf("--model") + 1]).toBe("claude-sonnet-5-6");
    expect(args[args.indexOf("--effort") + 1]).toBe("low");
    expect(args).not.toContain("--bare");
    expect(args).not.toContain("--fallback-model");
  });
});

describe("调用桥：场次、窗口、每日上限", () => {
  it("测试入口没有场次或在夜间窗口里都不服务", async () => {
    const s = setup();
    expect(asRun(await handleLine(request(), deps(s, "test", DAY))).errorKind).toBe("window_closed");
    openSession(s, "E3-1", 3, "test", "2026-12-28T00:30:00.000Z", 3);
    expect(asRun(await handleLine(request(), deps(s, "test", NIGHT))).errorKind).toBe("window_closed");
    expect(calls(s)).toHaveLength(0);
  });

  it("场次用完后在启动命令行前被拒；重启后扣的是同一场", async () => {
    const s = setup();
    openSession(s, "E3-1", 2, "test", DAY);
    expect(asRun(await handleLine(request(), deps(s, "test", DAY))).ok).toBe(true);
    // 新的依赖对象相当于桥进程重启，状态从盘上读。
    expect(asRun(await handleLine(request(), deps(s, "test", DAY))).ok).toBe(true);
    expect(asRun(await handleLine(request(), deps(s, "test", DAY))).errorKind).toBe("window_closed");
    expect(calls(s)).toHaveLength(2);
    // 关掉重开（开场时间不同）是新的一场。
    openSession(s, "E3-1", 1, "test", "2026-12-28T12:00:01.000Z");
    expect(asRun(await handleLine(request(), deps(s, "test", "2026-12-28T12:00:02.000Z"))).ok).toBe(true);
  });

  it("正式入口只在夜间窗口，窗口外给出下次开始时间", async () => {
    const s = setup();
    const response = asRun(await handleLine(request(), deps(s, "prod", DAY)));
    expect(response).toMatchObject({ errorKind: "window_closed", nextEligibleAt: "2026-12-29T01:00:00.000Z" });
    expect(asRun(await handleLine(request(), deps(s, "prod", NIGHT))).ok).toBe(true);
  });

  it("每天上限按配置时区的日界重置", async () => {
    const s = setup({ WINDOW_START: "22:00", WINDOW_END: "04:00" });
    const late = "2026-12-28T22:30:00.000Z";
    expect(asRun(await handleLine(request(), deps(s, "prod", late))).ok).toBe(true);
    expect(asRun(await handleLine(request(), deps(s, "prod", late))).ok).toBe(true);
    expect(asRun(await handleLine(request(), deps(s, "prod", late)))).toMatchObject({
      errorKind: "daily_cap",
      nextEligibleAt: "2026-12-29T22:00:00.000Z",
    });
    expect(asRun(await handleLine(request(), deps(s, "prod", "2026-12-29T00:30:00.000Z"))).ok).toBe(true);
    expect(localDate(new Date(late), "Asia/Shanghai")).toBe("2026-12-29");
  });

  it("正式探针场次可以在窗口外用一次", async () => {
    const s = setup();
    openSession(s, "G2-probe", 1, "prod", DAY, 0.5);
    expect(asRun(await handleLine(request(), deps(s, "prod", DAY))).ok).toBe(true);
    expect(asRun(await handleLine(request(), deps(s, "prod", DAY))).errorKind).toBe("window_closed");
  });

  it("两个入口共用一把锁，单并发", async () => {
    const s = setup();
    openSession(s, "E3-1", 3, "test", DAY);
    scenario(s, { sleepMs: 1500 });
    const first = handleLine(request(), deps(s, "test", DAY));
    await new Promise((resolve) => setTimeout(resolve, 700));
    const second = asRun(await handleLine(request({ taskId: "ctask:b" }), deps(s, "test", DAY)));
    expect(second.errorKind).toBe("busy");
    expect(asRun(await first).ok).toBe(true);
  });
});

describe("调用桥：错误归类和停用", () => {
  it("订阅到上限后停到恢复时间，期间不启动命令行", async () => {
    const s = setup();
    openSession(s, "E3-1", 5, "test", DAY);
    scenario(s, { runExit: 1, runStdout: sample("cc-session-limit").input.stdout });
    const first = asRun(await handleLine(request(), deps(s, "test", DAY)));
    expect(first).toMatchObject({ errorKind: "usage_limit", nextEligibleAt: "2026-12-28T15:45:00.000Z" });
    expect(asRun(await handleLine(request(), deps(s, "test", DAY)))).toMatchObject({ errorKind: "usage_limit" });
    expect(calls(s)).toHaveLength(1);
  });

  it("认证失败后停到 verify 通过", async () => {
    const s = setup();
    openSession(s, "E3-1", 5, "test", DAY);
    scenario(s, { runExit: 1, runStdout: sample("cc-auth-revoked").input.stdout });
    expect(asRun(await handleLine(request(), deps(s, "test", DAY)))).toMatchObject({ errorKind: "auth_failed", channelDisabled: "auth_failed" });
    scenario(s, {});
    expect(asRun(await handleLine(request(), deps(s, "test", DAY))).errorKind).toBe("auth_failed");
    expect(await handleLine('{"op":"verify"}', deps(s, "test", DAY))).toMatchObject({ ok: true });
    expect(asRun(await handleLine(request(), deps(s, "test", DAY))).ok).toBe(true);
  });

  it("超时结束整组进程，记 timeout", async () => {
    const s = setup({ TIMEOUT_SECONDS: "1" });
    openSession(s, "E3-1", 2, "test", DAY);
    scenario(s, { sleepMs: 10_000 });
    expect(asRun(await handleLine(request(), deps(s, "test", DAY))).errorKind).toBe("timeout");
  });

  it("第 330 天起提醒换凭证", async () => {
    const s = setup();
    const before = (await handleLine('{"op":"status"}', deps(s, "test", "2026-11-26T00:00:00Z"))) as StatusResponse;
    const after = (await handleLine('{"op":"status"}', deps(s, "test", "2026-11-27T00:00:00Z"))) as StatusResponse;
    expect(before.tokenReminderDue).toBe(false);
    expect(after.tokenReminderDue).toBe(true);
  });

  it("按合成样例归类命令行结果", () => {
    const now = new Date("2026-12-28T02:10:00+08:00");
    const classify = (name: string, at = now) => {
      const input = sample(name).input;
      const stdout = typeof input.stdout === "object" ? JSON.stringify(input.stdout) : String(input.stdout_text);
      return classifyCliRun({ stdout, exitCode: input.exit_code, timedOut: false }, at, input.server_tz ?? "UTC");
    };
    expect(classify("cc-ok")).toMatchObject({ ok: true, usage: { inputTokens: 1200, outputTokens: 300 }, costMicroUsdEstimate: 12300 });
    expect(classify("cc-ok-no-usage")).toMatchObject({ ok: true, usage: null });
    expect(classify("cc-exit0-is-error")).toMatchObject({ ok: false, errorKind: "other" });
    expect(classify("cc-nonzero-garbage")).toMatchObject({ ok: false, errorKind: "other" });
    expect(classify("cc-no-structured-output")).toMatchObject({ ok: false, errorKind: "invalid_output" });
    expect(classify("cc-auth-revoked")).toMatchObject({ errorKind: "auth_failed" });
    expect(classify("cc-auth-old-wording")).toMatchObject({ errorKind: "auth_failed" });
    expect(classify("cc-session-limit").resetAt?.toISOString()).toBe("2026-12-28T07:45:00.000Z");
    const weekly = classify("cc-weekly-limit", new Date("2026-12-30T03:00:00+08:00"));
    expect(weekly.resetAt?.toISOString()).toBe("2027-01-03T16:00:00.000Z");
    expect(classify("cc-limit-unparsable")).toMatchObject({ errorKind: "usage_limit", resetAt: null });
    expect(parseResetTime("resets soon", now, "UTC")).toBeNull();
  });
});

describe("调用桥：经标准输入输出的入口", () => {
  it("一行请求进、一行应答出", async () => {
    const s = setup();
    const file = join(s.root, "claude-run.conf");
    writeFileSync(
      file,
      [
        "PINNED_VERSION=2.1.330",
        `CLAUDE_BIN=${FAKE}`,
        `STATE_DIR=${s.config.stateDir}`,
        `WORK_DIR=${s.config.workDir}`,
        `CLAUDE_CONFIG_DIR=${s.config.claudeConfigDir}`,
        `SESSIONS_DIR=${s.config.sessionsDir}`,
      ].join("\n"),
    );
    const bridge = fileURLToPath(new URL("../bridge.ts", import.meta.url));
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [bridge, "--env", "test", "--config", file], {
        env: { PATH: process.env.PATH, HOME: s.home } as unknown as NodeJS.ProcessEnv,
      });
      let stdout = "";
      child.stdout.on("data", (chunk) => (stdout += String(chunk)));
      child.on("error", reject);
      child.on("close", () => resolve(stdout));
      // 不关 stdin：套接字激活时客户端发完一行后还等着应答。
      child.stdin.write('{"op":"status"}\n');
    });
    expect(JSON.parse(output)).toMatchObject({ op: "status", ok: true, env: "test" });
  });
});
