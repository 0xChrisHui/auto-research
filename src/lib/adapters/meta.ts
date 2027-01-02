// Meta Muse Ember（只给实验台，MM-01～MM-14）：Chat Completions，store:false。私有内容不送（mm-private-blocked）。
import { z } from "zod";
import { AdapterError, count, jsonRequest, parse, secret, send, type AdapterDeps } from "./common.ts";

export const META_MODEL = "muse-ember-1.1";

const ChatResponse = z.object({
  model: z.string(),
  choices: z.array(z.object({ message: z.object({ content: z.string().nullish() }), finish_reason: z.string().nullish() })).min(1),
  usage: z
    .object({
      prompt_tokens: z.unknown().optional(),
      completion_tokens: z.unknown().optional(),
      prompt_tokens_details: z.object({ cached_tokens: z.unknown().optional() }).partial().nullish(),
    })
    .optional(),
});

export type Meta = ReturnType<typeof meta>;

export function meta(deps: AdapterDeps) {
  return {
    async chat(input: { system: string; user: string; maxTokens: number; model?: string }) {
      const url = "https://api.meta.ai/v1/chat/completions";
      const model = input.model ?? META_MODEL;
      const body = {
        model,
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: input.user },
        ],
        max_completion_tokens: input.maxTokens,
        store: false,
      };
      const response = await send(deps, "meta", jsonRequest(url, body, { authorization: `Bearer ${secret(deps, "META_API_KEY")}` }, 300_000), {
        operation: "chat.completions",
        url,
        model,
      });
      const data = parse("meta", response, ChatResponse);
      // Mock 不回显模型名时不做比对。
      if (deps.mode !== "mock" && data.model !== model) throw new AdapterError("meta", "invalid", "返回的模型和请求的不一致");
      const choice = data.choices[0]!;
      if (choice.finish_reason !== "stop") throw new AdapterError("meta", "invalid", `结束原因 ${choice.finish_reason ?? "空"}`);
      return {
        text: choice.message.content ?? "",
        inputTokens: count(data.usage?.prompt_tokens),
        outputTokens: count(data.usage?.completion_tokens),
        cachedTokens: count(data.usage?.prompt_tokens_details?.cached_tokens) ?? 0,
      };
    },
  };
}
