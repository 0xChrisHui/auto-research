// Brave 搜索（BRV-01～BRV-07）。只留链接和标题；摘要不入库（BRV-06）。
import { z } from "zod";
import {
  bodyField,
  defaultRetryAfter,
  header,
  headerSeconds,
  parse,
  refusalByStatus,
  secret,
  send,
  statusError,
  type AdapterDeps,
  type SendPolicy,
} from "./common.ts";
import type { HttpResponse } from "./transport.ts";

const SearchResponse = z.object({
  query: z.object({ more_results_available: z.boolean().optional() }).optional(),
  web: z
    .object({ results: z.array(z.object({ title: z.string(), url: z.url(), page_age: z.string().nullish() })) })
    .nullish(),
});

const quotaLimited = (response: HttpResponse) => response.status === 429 && bodyField(response, "error", "code") === "QUOTA_LIMITED";

// 只有限速重试，等 X-RateLimit-Reset 的第一个值；额度用完停到下个周期（BRV-04）。
const policy: SendPolicy = {
  refusal: (response) => (quotaLimited(response) ? "month" : refusalByStatus(response)),
  retryAfter: (response, attempt) => {
    if (response.status !== 429) return defaultRetryAfter(response, attempt);
    return headerSeconds(header(response, "x-ratelimit-reset")?.split(",")[0]?.trim()) ?? 2 ** (attempt - 1);
  },
};

export type Brave = ReturnType<typeof brave>;

export function brave(deps: AdapterDeps) {
  return {
    async search(input: { query: string; count?: number; offset?: number; freshness?: string }) {
      const url = new URL("https://api.search.brave.com/res/v1/web/search");
      url.searchParams.set("q", input.query);
      url.searchParams.set("count", String(Math.min(20, input.count ?? 20)));
      // 最多翻到 offset=2（BRV-03）。
      url.searchParams.set("offset", String(Math.min(2, input.offset ?? 0)));
      if (input.freshness) url.searchParams.set("freshness", input.freshness);
      const response = await send(
        deps,
        "brave",
        {
          method: "GET",
          url: url.toString(),
          headers: {
            accept: "application/json",
            "x-subscription-token": secret(deps, "BRAVE_API_KEY"),
            "api-version": "2023-10-11",
          },
        },
        { operation: "web.search", url: url.toString() },
        policy,
      );
      if (quotaLimited(response)) throw statusError("brave", response, "quota");
      const data = parse("brave", response, SearchResponse);
      return {
        results: (data.web?.results ?? []).map((result) => ({
          url: result.url,
          title: result.title,
          publishedAt: result.page_age ?? null,
        })),
        moreAvailable: data.query?.more_results_available ?? false,
        // 限速头是逗号分隔多值：每秒、每月（组织级限速有第三个）（BRV-04）。
        rateLimit: Object.fromEntries(["limit", "remaining", "reset"].map((name) => [name, header(response, `x-ratelimit-${name}`) ?? null])),
      };
    },
  };
}
