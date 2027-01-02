// 调官方命令行：环境整份重建、参数固定（CC-09～CC-13）。
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import type { BridgeConfig } from "./config.ts";
import type { RunRequest } from "./protocol.ts";

export type Env = Record<string, string | undefined>;

const KEEP = ["PATH", "HOME", "LANG", "TZ", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN", "DISABLE_AUTOUPDATER"] as const;

/** 有 API key 一类的变量时命令行会改用它计费（CC-01），一律拒绝启动。 */
export function forbiddenEnvNames(env: Env): string[] {
  return Object.keys(env).filter(
    (name) =>
      ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_PROFILE"].includes(name) ||
      name.startsWith("CLAUDE_CODE_USE_"),
  );
}

export function cliEnv(env: Env, config: BridgeConfig): Record<string, string> {
  const source: Env = {
    ...env,
    LANG: env.LANG ?? "C.UTF-8",
    TZ: config.window.timezone,
    CLAUDE_CONFIG_DIR: config.claudeConfigDir,
    DISABLE_AUTOUPDATER: "1",
  };
  const clean: Record<string, string> = {};
  for (const name of KEEP) {
    const value = source[name];
    if (value !== undefined) clean[name] = value;
  }
  return clean;
}

export function runArgs(request: RunRequest, maxTurns: number): string[] {
  return [
    "-p",
    "--output-format", "json",
    "--json-schema", JSON.stringify(request.schema),
    "--system-prompt", request.systemPrompt,
    "--tools", "",
    "--disallowedTools", "mcp__*",
    "--strict-mcp-config",
    "--restricted",
    "--permission-mode", "dontAsk",
    "--no-session-persistence",
    "--max-turns", String(maxTurns),
    "--model", request.model,
    "--effort", request.effort,
  ];
}

/** 工作目录里出现项目设置时命令行会读它（CC-10）。 */
export function projectConfigEntries(workDir: string): string[] {
  const entries = readdirSync(workDir);
  return entries.filter((name) => name === ".claude" || name === ".mcp.json" || name === "CLAUDE.md");
}

export type SpawnResult = { stdout: string; exitCode: number | null; timedOut: boolean };

const MAX_STDOUT = 5 * 1024 * 1024;

export function runCommand(
  bin: string,
  args: string[],
  options: { cwd: string; env: Record<string, string>; input?: string; timeoutMs: number },
): Promise<SpawnResult> {
  return new Promise((resolve) => {
    // 单独的进程组：超时时整组结束。
    const child = spawn(bin, args, {
      cwd: options.cwd,
      env: options.env as NodeJS.ProcessEnv,
      detached: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let stdout = "";
    let timedOut = false;
    let settled = false;
    const killGroup = (signal: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, signal);
      } catch {
        child.kill(signal);
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup("SIGTERM");
      setTimeout(() => killGroup("SIGKILL"), 3000).unref();
    }, options.timeoutMs);
    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, exitCode, timedOut });
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (stdout.length < MAX_STDOUT) stdout += chunk;
    });
    child.on("error", () => finish(127));
    child.on("close", (code) => finish(code));
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.input ?? "");
  });
}
