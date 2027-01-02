import { execFile, spawn } from "node:child_process";

// 在本机跑仓库里的 pnpm 脚本。clean 为真时只给 PATH、HOME 和显式给的变量。
export type RunResult = { code: number; stdout: string; stderr: string };

function buildEnv(extra: Record<string, string | undefined>, clean: boolean): NodeJS.ProcessEnv {
  const base: Record<string, string | undefined> = clean
    ? { PATH: process.env.PATH, HOME: process.env.HOME, SystemRoot: process.env.SystemRoot }
    : { ...process.env };
  const merged = { ...base, ...extra };
  return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined)) as NodeJS.ProcessEnv;
}

export function pnpm(
  args: string[],
  extra: Record<string, string | undefined> = {},
  options: { clean?: boolean; timeoutMs?: number } = {},
): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      "corepack",
      ["pnpm", "--silent", ...args],
      { env: buildEnv(extra, options.clean ?? false), timeout: options.timeoutMs ?? 120_000, shell: process.platform === "win32" },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
        resolve({ code, stdout, stderr });
      },
    );
  });
}

// `pnpm mcp` 的 stdio 客户端：一行一个 JSON-RPC 消息。
export async function startMcp(extra: Record<string, string | undefined>) {
  const child = spawn("corepack", ["pnpm", "--silent", "mcp"], {
    env: buildEnv(extra, false),
    stdio: ["pipe", "pipe", "pipe"],
    shell: process.platform === "win32",
  });
  const pending = new Map<number, (message: Record<string, unknown>) => void>();
  let buffer = "";
  let stderr = "";
  child.stderr.on("data", (data: Buffer) => {
    stderr += data.toString("utf8");
  });
  child.stdout.on("data", (data: Buffer) => {
    buffer += data.toString("utf8");
    for (let index = buffer.indexOf("\n"); index >= 0; index = buffer.indexOf("\n")) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line.startsWith("{")) continue;
      const message = JSON.parse(line) as Record<string, unknown>;
      if (typeof message.id === "number") pending.get(message.id)?.(message);
    }
  });
  const send = (message: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  let next = 0;
  const request = (method: string, params: unknown) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => reject(new Error(`MCP ${method} 超时：${stderr.slice(0, 300)}`)), 60_000);
      pending.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) reject(new Error(`MCP ${method}：${JSON.stringify(message.error)}`));
        else resolve(message.result as Record<string, unknown>);
      });
      send({ id, method, params });
    });

  await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1.0.0" } });
  send({ method: "notifications/initialized" });

  return {
    listTools: async () => ((await request("tools/list", {})).tools ?? []) as { name: string }[],
    callTool: (name: string, args: unknown) => request("tools/call", { name, arguments: args }),
    close: () => {
      child.stdin.end();
      child.kill();
    },
  };
}
