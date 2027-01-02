// 我们自己的服务器去访问网页只走这里（计划 1.15）：查解析结果和每次跳转，不带 cookie 和认证头，限大小和时长。
// 真实模式用固定下来的解析结果建连接，防止检查之后 DNS 换成内网地址。
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Adapters } from "../adapters/index.ts";
import { ResponseTooLarge, TransportTimeout, type HttpResponse } from "../adapters/transport.ts";
import { AddressNotAllowed, blockedCategory, checkUrlShape } from "./address.ts";

export { AddressNotAllowed, checkUrlShape };

/** Mock 模式里没写进 dns 表的主机名都解析到这个公网示例地址。 */
export const MOCK_PUBLIC_ADDRESS = "93.184.215.14";

const MAX_REDIRECTS = 5;
const MAX_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const DROPPED_HEADERS = new Set(["cookie", "authorization", "proxy-authorization"]);

export type GuardedResponse = HttpResponse & { url: string };

export type GuardedOptions = { method?: "GET" | "HEAD"; headers?: Record<string, string>; maxBytes?: number; timeoutMs?: number };

async function resolveHost(adapters: Adapters, host: string): Promise<string[]> {
  if (/^[\d.]+$/.test(host) || host.includes(":")) return [host];
  if (adapters.mode === "mock") return adapters.mocks.dns?.[host] ?? [MOCK_PUBLIC_ADDRESS];
  try {
    return (await lookup(host, { all: true })).map((entry) => entry.address);
  } catch {
    throw new AddressNotAllowed("域名解析不了");
  }
}

function pinned(
  url: URL,
  addresses: string[],
  method: string,
  headers: Record<string, string>,
  timeoutMs: number,
  maxBytes: number,
): Promise<HttpResponse> {
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const request = send(
      url,
      {
        method,
        headers,
        lookup: (_host, options, callback) => {
          const entries = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
          if (options.all) callback(null, entries);
          else callback(null, entries[0]!.address, entries[0]!.family);
        },
        signal: AbortSignal.timeout(timeoutMs),
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) request.destroy(new ResponseTooLarge());
          else chunks.push(chunk);
        });
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: Object.fromEntries(Object.entries(response.headers).map(([key, value]) => [key, String(value)])),
            body: new Uint8Array(Buffer.concat(chunks)),
          }),
        );
        response.on("error", reject);
      },
    );
    request.on("error", (error: Error) => reject(error.name === "AbortError" || error.name === "TimeoutError" ? new TransportTimeout() : error));
    request.end();
  });
}

export async function guardedFetch(
  context: { adapters: Adapters },
  target: string,
  options: GuardedOptions = {},
): Promise<GuardedResponse> {
  const { adapters } = context;
  const method = options.method ?? "GET";
  const headers = Object.fromEntries(
    Object.entries(options.headers ?? {}).filter(([name]) => !DROPPED_HEADERS.has(name.toLowerCase())),
  );
  const deadline = Date.now() + (options.timeoutMs ?? TIMEOUT_MS);
  const maxBytes = Math.min(options.maxBytes ?? MAX_BYTES, MAX_BYTES);
  let url = checkUrlShape(target);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = await resolveHost(adapters, host);
    if (addresses.length === 0) throw new AddressNotAllowed("域名解析不了");
    for (const address of addresses) {
      const category = blockedCategory(address);
      if (category) throw new AddressNotAllowed(category);
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new TransportTimeout();
    if (adapters.mode === "mock") await adapters.store.record("call", { service: "http", operation: "fetch", url: url.toString() });
    const response =
      adapters.mode === "mock"
        ? await adapters.transport({ method, url: url.toString(), headers, timeoutMs: remaining, maxBytes })
        : await pinned(url, addresses, method, headers, remaining, maxBytes);
    if (response.body.byteLength > maxBytes) throw new ResponseTooLarge();

    const location = response.status >= 300 && response.status < 400 ? response.headers.location : undefined;
    if (!location) return { ...response, url: url.toString() };
    url = checkUrlShape(new URL(location, url).toString());
  }
  throw new AddressNotAllowed("跳转太多");
}
