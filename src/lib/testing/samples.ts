// 离线测试用：读外部契约的合成样例（src/lib/adapters/samples），按样例起一个只在进程里应答的适配器环境。
import { readFileSync } from "node:fs";
import type { AdapterDeps, ServiceRefusal } from "../adapters/common.ts";
import { createMockStore } from "../adapters/mock/store.ts";
import { jsonResponse, textResponse, type HttpRequest, type HttpResponse } from "../adapters/transport.ts";
import type { EnvLike } from "../runtime/environment.ts";

export type Sample = { case: string; row: string; expect: string; input: Record<string, unknown> };

export const sample = (service: string, name: string): Sample =>
  JSON.parse(readFileSync(new URL(`../adapters/samples/${service}/${name}.json`, import.meta.url), "utf8")) as Sample;

/** 样例里的 status、headers、body（或 body_text）拼成一个响应；没写 status 的按 200、整个输入当响应体。 */
export function replyOf(input: Record<string, unknown>): HttpResponse {
  const headers = Object.fromEntries(Object.entries((input.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
  const status = typeof input.status === "number" ? input.status : 200;
  if (typeof input.body_text === "string") return textResponse(input.body_text, status, headers);
  return jsonResponse("body" in input ? input.body : input, status, headers);
}

export function offlineDeps(replies: HttpResponse[], env: EnvLike = {}) {
  const requests: HttpRequest[] = [];
  const refused: [string, ServiceRefusal][] = [];
  const waits: number[] = [];
  const deps: AdapterDeps = {
    mode: "mock",
    env,
    store: createMockStore(null, async () => {
      throw new Error("离线测试不连库");
    }),
    transport: async (request) => {
      requests.push(request);
      const reply = replies[Math.min(requests.length - 1, replies.length - 1)];
      if (!reply) throw new Error("没有准备应答");
      return reply;
    },
    onRefused: async (service, refusal) => {
      refused.push([service, refusal]);
    },
    sleep: async (ms) => {
      waits.push(ms);
    },
  };
  return { deps, requests, refused, waits, body: (index = 0) => JSON.parse(String(requests[index]?.body)) as Record<string, unknown> };
}
