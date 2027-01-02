// OpenAlex 的花费回执（OA-02）：meta.cost_usd，字段名也可能是 meta.cost，meta 里没有就用响应头。
// 抓取本身是 sources 板块的来源适配器（经 guardedFetch），记账口径归地基。
import { bodyField, header } from "./common.ts";
import type { HttpResponse } from "./transport.ts";

export function openAlexCostMicro(response: HttpResponse): number | null {
  const dollars = [bodyField(response, "meta", "cost_usd"), bodyField(response, "meta", "cost"), header(response, "x-ratelimit-cost-usd")]
    .map((value) => (typeof value === "string" && value.trim() !== "" ? Number(value) : value))
    .find((value): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0);
  return dollars === undefined ? null : Math.ceil(dollars * 1_000_000 - 1e-6);
}
