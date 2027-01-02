// Exa 搜索（EXA-01～EXA-07）。只依赖 results；costDollars 缺了按预留结算。
import { z } from "zod";
import { bodyField, jsonRequest, parse, secret, send, statusError, type AdapterDeps, type SendPolicy } from "./common.ts";

const policy: SendPolicy = {
  // 402 里带 x402 付款挑战的是缺 key，不做任何支付（EXA-06）；403 是内容审核拒绝，不停服务（EXA-05）。
  refusal: (response) => {
    if (response.status === 401) return "auth";
    if (response.status !== 402) return null;
    return bodyField(response, "x402Version") === undefined ? "month" : "auth";
  },
};

const SearchResponse = z.object({
  results: z.array(
    z.object({
      title: z.string().nullish(),
      url: z.url(),
      publishedDate: z.string().nullish(),
      author: z.string().nullish(),
      text: z.string().nullish(),
    }),
  ),
  costDollars: z.object({ total: z.number().nonnegative() }).partial().nullish(),
  warnings: z.array(z.unknown()).nullish(),
});

export type Exa = ReturnType<typeof exa>;

export type ExaSearch = { query: string; numResults?: number; includeDomains?: string[]; startPublishedDate?: string; text?: boolean };

export function exa(deps: AdapterDeps) {
  return {
    async search(input: ExaSearch) {
      const url = "https://api.exa.ai/search";
      const body = {
        query: input.query,
        numResults: input.numResults ?? 10,
        ...(input.includeDomains ? { includeDomains: input.includeDomains } : {}),
        ...(input.startPublishedDate ? { startPublishedDate: input.startPublishedDate } : {}),
        ...(input.text ? { contents: { text: true } } : {}),
      };
      const response = await send(
        deps,
        "exa",
        jsonRequest(url, body, { "x-api-key": secret(deps, "EXA_API_KEY") }),
        { operation: "search", url },
        policy,
      );
      if (response.status === 403) throw statusError("exa", response, "invalid");
      const data = parse("exa", response, SearchResponse);
      const dollars = data.costDollars?.total;
      return {
        results: data.results.map((result) => ({
          url: result.url,
          title: result.title ?? result.url,
          publishedAt: result.publishedDate ?? null,
          author: result.author ?? null,
          text: result.text ?? null,
        })),
        // 缺了按预留结算，账本记"无回执"。
        costMicro: dollars === undefined ? null : Math.ceil(dollars * 1_000_000),
        warnings: (data.warnings ?? []).map((warning) => (typeof warning === "string" ? warning : JSON.stringify(warning))),
      };
    },
  };
}
