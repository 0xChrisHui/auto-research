// Mock 模式的出站：先按本运行种的规则应答，没有规则走默认应答。不碰网络。
import type { HttpReply, HttpRule } from "../../fixtures/mock-scripts.ts";
import { jsonResponse, textResponse, TransportTimeout, type HttpResponse, type Transport } from "../transport.ts";
import { defaultResponse } from "./defaults.ts";
import type { MockStore } from "./store.ts";

function toResponse(reply: HttpReply): HttpResponse {
  const status = reply.status ?? 200;
  if (reply.json !== undefined) return jsonResponse(reply.json, status, reply.headers);
  return textResponse(reply.text ?? "", status, reply.headers);
}

export function mockTransport(rules: readonly HttpRule[], store: MockStore): Transport {
  return async (request) => {
    // 种数据时同一个 url 后写的覆盖先写的，这里按种入顺序找第一个匹配。
    const rule = rules.find((candidate) => request.url.includes(candidate.url));
    if (!rule) return defaultResponse(request);
    const index = await store.next(`http:${rule.url}`);
    const reply = rule.replies[Math.min(index, rule.replies.length - 1)]!;
    if (reply.timeout) throw new TransportTimeout();
    return toResponse(reply);
  };
}
