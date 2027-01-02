// xAI x_search（XS-01～XS-14）。按帖子计费、单次拉多少没有上限，所以预算闸按实测高位预留。
import { z } from "zod";
import { xaiCostMicro } from "../budget/prices.ts";
import {
  AdapterError,
  count,
  defaultRetryAfter,
  header,
  headerSeconds,
  jsonRequest,
  parse,
  secret,
  send,
  statusError,
  type AdapterDeps,
  type SendPolicy,
  type ServiceRefusal,
} from "./common.ts";
import { bodyText, type HttpResponse } from "./transport.ts";

export const XAI_MODEL = "grok-4.7";

const Response_ = z.object({
  id: z.unknown().optional(),
  output: z.array(
    z.object({
      type: z.string(),
      content: z
        .array(z.object({ type: z.string(), text: z.string().optional(), annotations: z.array(z.object({ url: z.string().optional() })).optional() }))
        .optional(),
    }),
  ),
  citations: z.array(z.string()).nullish(),
  usage: z
    .object({
      input_tokens: z.unknown().optional(),
      input_tokens_details: z.object({ cached_tokens: z.unknown().optional() }).partial().nullish(),
      output_tokens: z.unknown().optional(),
      server_side_tool_usage_details: z.object({ x_posts_fetched: z.unknown().optional(), x_users_fetched: z.unknown().optional() }).partial().nullish(),
    })
    .nullish(),
});

// 没有 retry-after 的 402、403、429 都按额度用完处理，本月停 X（XS-13）；401 是密钥问题；410 是接口没了（XS-14）。
function refusal(response: HttpResponse): ServiceRefusal | null {
  if (response.status === 401) return "auth";
  if (response.status === 410) return "gone";
  const limited = [402, 403, 429].includes(response.status) && headerSeconds(header(response, "retry-after")) === undefined;
  return limited ? "month" : null;
}

const policy: SendPolicy = { refusal, retryAfter: defaultRetryAfter };

/** tick 可能超过安全整数，从原文里按大整数取；1 美元 = 10^10 tick。 */
function ticksMicro(response: HttpResponse): number | null {
  const match = /"cost_in_usd_ticks"\s*:\s*(\d+)\s*[,}\n]/.exec(bodyText(response));
  return match ? Number((BigInt(match[1]!) + 9_999n) / 10_000n) : null;
}

export type Xai = ReturnType<typeof xai>;

/** 只有帖子链接算出处，账号主页不算（计划 feeds:x-gate）。 */
export const isPostUrl = (url: string): boolean => /^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/\d+$/.test(url);

export function xai(deps: AdapterDeps) {
  return {
    async xSearch(input: { prompt: string; handles: string[]; fromDate?: string; toDate?: string }) {
      // 入口写死，不跟任何 SDK 默认值（XS-02）；只用 Responses，不带旧的 search_parameters（XS-14）。
      const url = "https://api.x.ai/v1/responses";
      const body = {
        model: XAI_MODEL,
        input: [{ role: "user", content: input.prompt }],
        tools: [
          {
            type: "x_search",
            allowed_x_handles: input.handles.map((handle) => handle.replace(/^@/, "")).slice(0, 20),
            ...(input.fromDate ? { from_date: input.fromDate } : {}),
            ...(input.toDate ? { to_date: input.toDate } : {}),
          },
        ],
        store: false,
      };
      const response = await send(
        deps,
        "xai",
        jsonRequest(url, body, { authorization: `Bearer ${secret(deps, "XAI_API_KEY")}` }, 120_000),
        { operation: "x_search", url, model: XAI_MODEL },
        policy,
      );
      if (response.status === 410) throw new AdapterError("xai", "invalid", "接口已变");
      if (refusal(response) === "month") throw statusError("xai", response, "quota");
      const data = parse("xai", response, Response_);
      const parts = data.output.flatMap((entry) => entry.content ?? []);
      const annotated = parts.flatMap((part) => part.annotations?.flatMap((a) => (a.url ? [a.url] : [])) ?? []);
      const posts = count(data.usage?.server_side_tool_usage_details?.x_posts_fetched);
      const users = count(data.usage?.server_side_tool_usage_details?.x_users_fetched);
      let costMicro = ticksMicro(response);
      const inputTokens = count(data.usage?.input_tokens);
      const outputTokens = count(data.usage?.output_tokens);
      if (costMicro === null && posts !== null && users !== null && inputTokens !== null && outputTokens !== null) {
        const cachedTokens = count(data.usage?.input_tokens_details?.cached_tokens) ?? 0;
        costMicro = xaiCostMicro({ posts, users, inputTokens, cachedTokens, outputTokens });
      }
      // 花费算不出来：按预留记账，暂停 X 并提醒（XS-11）。
      if (costMicro === null) await deps.onRefused?.("xai", "unbilled");
      return {
        text: parts.flatMap((part) => (part.type === "output_text" && part.text ? [part.text] : [])).join("\n"),
        citations: [...new Set([...annotated, ...(data.citations ?? [])])].filter(isPostUrl),
        costMicro,
        postsFetched: posts,
        requestId: typeof data.id === "string" ? data.id : null,
      };
    },
  };
}
