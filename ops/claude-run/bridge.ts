// 调用桥入口：systemd 套接字激活，一个连接读一行请求、写一行应答。
// 用法：node bridge.ts --env prod|test [--config /etc/auto-research/claude-run.conf]
// 日志里不写请求内容和凭据。
import { readFileSync } from "node:fs";
import { loadConfig } from "./lib/config.ts";
import { handleLine } from "./lib/handle.ts";
import { MAX_REQUEST_BYTES, type BridgeResponse, type RouteTable } from "./lib/protocol.ts";

process.umask(0o077);

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function readLine(): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk: string) => {
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (end >= 0) {
        process.stdin.pause();
        resolve(buffer.slice(0, end));
      } else if (Buffer.byteLength(buffer, "utf8") > MAX_REQUEST_BYTES) {
        reject(new Error("request_too_large"));
      }
    });
    process.stdin.on("end", () => resolve(buffer));
    process.stdin.on("error", reject);
  });
}

async function main(): Promise<BridgeResponse> {
  const entry = argument("--env");
  if (entry !== "prod" && entry !== "test") return { op: "error", ok: false, errorKind: "other", detail: "bad_entry" };
  let config;
  try {
    config = loadConfig(argument("--config") ?? "/etc/auto-research/claude-run.conf");
  } catch (error) {
    return { op: "error", ok: false, errorKind: "other", detail: `config:${(error as Error).message.slice(0, 60)}` };
  }
  const routes = JSON.parse(readFileSync(new URL("./routes.json", import.meta.url), "utf8")) as RouteTable;
  const line = await readLine();
  return handleLine(line, { entry, env: process.env, config, routes, now: () => new Date() });
}

main()
  .catch((): BridgeResponse => ({ op: "error", ok: false, errorKind: "other", detail: "bridge_error" }))
  .then((response) => {
    process.stdout.write(`${JSON.stringify(response)}\n`, () => process.exit(0));
  });
