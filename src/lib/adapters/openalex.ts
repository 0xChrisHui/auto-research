// OpenAlex 的花费回执（OA-02）：meta.cost_usd，字段名也可能是 meta.cost，meta 里没有就用响应头。
// 抓取本身是 sources 板块的来源适配器（经 guardedFetch），记账口径归地基；这里只多一个给地基冒烟用的最小查询。
import { z } from "zod";
import { bodyField, header, parse, secret, send, type AdapterDeps } from "./common.ts";
import type { HttpResponse } from "./transport.ts";

export function openAlexCostMicro(response: HttpResponse): number | null {
  const dollars = [bodyField(response, "meta", "cost_usd"), bodyField(response, "meta", "cost"), header(response, "x-ratelimit-cost-usd")]
    .map((value) => (typeof value === "string" && value.trim() !== "" ? Number(value) : value))
    .find((value): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0);
  return dollars === undefined ? null : Math.ceil(dollars * 1_000_000 - 1e-6);
}

const SmokeResponse = z.object({ results: z.array(z.unknown()) });

/** 一次 filter 查询（不用付费套餐的同步过滤器，OA-05），返回回执里的花费。 */
export async function openAlexSmokeQuery(deps: AdapterDeps): Promise<number | null> {
  const url = "https://api.openalex.org/works?filter=from_publication_date:2026-01-01&per_page=1&select=id";
  // 密钥走查询参数（传法未真实核对，E3 冒烟确认）；调用记录里只留不带密钥的地址。
  const response = await send(
    deps,
    "openalex",
    { method: "GET", url: `${url}&api_key=${encodeURIComponent(secret(deps, "OPENALEX_API_KEY"))}`, headers: { accept: "application/json" }, timeoutMs: 60_000 },
    { operation: "works.filter", url },
  );
  parse("openalex", response, SmokeResponse);
  return openAlexCostMicro(response);
}
