// Jina Reader（JNA-01～JNA-07）：每次带 X-Token-Budget，花费按预留封顶。
import { z } from "zod";
import { bodyField, count, defaultRetryAfter, parse, secret, send, statusError, type AdapterDeps, type SendPolicy } from "./common.ts";

// 403、451、422 是这个网址读不了，走本地兜底，不停服务；429 按 body 里的 retryAfter 退避（JNA-05）。
const policy: SendPolicy = {
  refusal: (response) => (response.status === 401 ? "auth" : response.status === 402 ? "month" : null),
  retryAfter: (response, attempt) => {
    const seconds = response.status === 429 ? bodyField(response, "retryAfter") : undefined;
    return typeof seconds === "number" && seconds >= 0 ? seconds : defaultRetryAfter(response, attempt);
  },
};

const ReaderResponse = z.object({
  data: z.object({
    url: z.string(),
    title: z.string().nullish(),
    content: z.string().nullish(),
    publishedTime: z.string().nullish(),
    usage: z.object({ tokens: z.unknown().optional() }).optional(),
  }),
});

export type Jina = ReturnType<typeof jina>;

export function jina(deps: AdapterDeps) {
  return {
    /** target 必须先过出站准入（guardedFetch 的同一套地址检查）。 */
    async read(target: string, tokenBudget: number) {
      const url = `https://r.jina.ai/${target}`;
      const response = await send(
        deps,
        "jina",
        {
          method: "GET",
          url,
          headers: {
            accept: "application/json",
            authorization: `Bearer ${secret(deps, "JINA_API_KEY")}`,
            "x-token-budget": String(tokenBudget),
          },
        },
        { operation: "reader", url },
        policy,
      );
      if (response.status === 403) throw statusError("jina", response, "invalid");
      const data = parse("jina", response, ReaderResponse).data;
      return {
        title: data.title ?? null,
        content: data.content?.trim() || null,
        publishedAt: data.publishedTime ?? null,
        tokens: count(data.usage?.tokens),
      };
    },
  };
}
