// Gemini 读公开 YouTube 视频（GM-01～GM-19）：固定走 v1beta 的 generateContent。只送公开链接和固定模板。
import { z } from "zod";
import { bodyField, count, jsonRequest, parse, secret, send, type AdapterDeps, type SendPolicy, type ServiceRefusal } from "./common.ts";
import type { HttpResponse } from "./transport.ts";

export const GEMINI_MODEL = "gemini-helium";

const GenerateResponse = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({ parts: z.array(z.object({ text: z.string().optional() })).optional() }).optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  usageMetadata: z.object({ totalTokenCount: z.unknown().optional() }).optional(),
});

const CountResponse = z.object({ totalTokens: z.unknown() });

/** 单条视频读不了（402、403、404、400）不停服务；账号或接口层面的问题才停（GM-01、GM-04、GM-12）。 */
function refusal(response: HttpResponse): ServiceRefusal | null {
  const status = bodyField(response, "error", "status");
  const details = JSON.stringify(bodyField(response, "error", "details") ?? "");
  const message = String(bodyField(response, "error", "message") ?? "");
  if (response.status === 401) return "auth";
  if (response.status === 403 && details.includes("FREE_TIER_VERIFICATION_REQUIRED")) return "precondition";
  if (response.status === 400 && status === "FAILED_PRECONDITION") return "precondition";
  if (response.status === 404 && /is not supported|not found for API version/i.test(message)) return "gone";
  return null;
}

const policy: SendPolicy = { refusal };

export type Gemini = ReturnType<typeof gemini>;

export function gemini(deps: AdapterDeps) {
  // 两个项目各一把 key，代码里显式传（GM-01）；入口固定 v1beta，不跟 SDK 默认（GM-04）。
  const call = async <T extends z.ZodType>(model: string, method: string, body: unknown, schema: T): Promise<z.infer<T>> => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:${method}`;
    const request = jsonRequest(url, body, { "x-goog-api-key": secret(deps, "GEMINI_API_KEY") }, 300_000);
    return parse("gemini", await send(deps, "gemini", request, { operation: method, url, model }, policy), schema);
  };

  return {
    async describeVideo(input: { url: string; prompt: string; model?: string }) {
      const body = { contents: [{ parts: [{ text: input.prompt }, { file_data: { file_uri: input.url } }] }] };
      const data = await call(input.model ?? GEMINI_MODEL, "generateContent", body, GenerateResponse);
      const candidate = data.candidates?.[0];
      // 只认 STOP；被拦、截断和没见过的结束原因都按没读成处理。
      const text = candidate?.finishReason === "STOP" ? (candidate.content?.parts ?? []).map((p) => p.text ?? "").join("").trim() : "";
      return {
        text: text || null,
        reason: data.promptFeedback?.blockReason ?? candidate?.finishReason ?? "EMPTY",
        tokens: count(data.usageMetadata?.totalTokenCount),
      };
    },

    /** 订阅条目没给时长时估算用；返回 null 表示没拿到。 */
    async countTokens(input: { url: string; model?: string }): Promise<number | null> {
      const body = { contents: [{ parts: [{ file_data: { file_uri: input.url } }] }] };
      return count((await call(input.model ?? GEMINI_MODEL, "countTokens", body, CountResponse)).totalTokens);
    },
  };
}
