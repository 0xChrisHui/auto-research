// 价格表和最坏金额估算（计划 1.8；单价出处见 docs/provider-variants.md CL-07、VO-14、BRV-07、MM-07）。
// 单位：微美元（10^-6 美元）。每百万 token 的美元价等于每 token 的微美元价。标"估算"的没有官方单价，按偏高估。
import type { Usage } from "../adapters/claude/types.ts";
import { CLAUDE_MODELS } from "../contracts/claude-routes.ts";

type TokenPrice = { input: number; output: number; cacheReadFactor: number };

const HAIKU_LONG = { input: 0.5, output: 2.5, cacheReadFactor: 0.1 };
const CLAUDE_PRICES: Record<string, TokenPrice> = {
  [CLAUDE_MODELS.sonnet]: { input: 2, output: 10, cacheReadFactor: 0.05 },
  [CLAUDE_MODELS.opus]: { input: 4, output: 20, cacheReadFactor: 0.05 },
  [CLAUDE_MODELS.haiku]: { input: 0.1, output: 0.5, cacheReadFactor: 0.1 },
};
/** Haiku 单次提示超过 10 万 token 整次按高价档（CL-07）。 */
export const HAIKU_LONG_PROMPT = 100_000;

const priceOf = (model: string, totalInput: number): TokenPrice =>
  model === CLAUDE_MODELS.haiku && totalInput > HAIKU_LONG_PROMPT ? HAIKU_LONG : (CLAUDE_PRICES[model] ?? CLAUDE_PRICES[CLAUDE_MODELS.opus]!);

export function claudeCostMicro(model: string, usage: Usage, options: { batch?: boolean } = {}): number {
  const totalInput = usage.inputTokens + usage.cacheCreationInputTokens + usage.cacheReadInputTokens;
  const price = priceOf(model, totalInput);
  const input =
    usage.inputTokens * price.input +
    usage.cacheCreationInputTokens * price.input * 1.25 +
    usage.cacheReadInputTokens * price.input * price.cacheReadFactor;
  const total = input + usage.outputTokens * price.output;
  return Math.ceil((options.batch ? total / 2 : total) - 1e-6);
}

/** Haiku 单次提示超过 10 万 token 价格翻 5 倍：估算超了的不发，先切段（CL-07）。 */
export const tooLongForHaiku = (model: string, input: string): boolean =>
  model === CLAUDE_MODELS.haiku && estimateTokens(input) > HAIKU_LONG_PROMPT;

/** 偏高估：中文一个字约一个 token，按 UTF-8 字节数的一半再加固定开销。 */
export const estimateTokens = (text: string): number => Math.ceil(Buffer.byteLength(text, "utf8") / 2) + 500;

export function claudeMaxCostMicro(model: string, inputTokens: number, maxTokens: number, options: { batch?: boolean } = {}): number {
  return claudeCostMicro(
    model,
    { inputTokens, outputTokens: maxTokens, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    options,
  );
}

/** 各服务一次调用的预留（微美元）。 */
export const FLAT_RESERVE = {
  exa: 20_000, // 估算：按返回的 costDollars 结算
  brave: 5_000, // $5 / 千次（BRV-07）
  jina: 10_000, // 估算：每次带 X-Token-Budget
  voyagePerToken: 0.06, // voyage-4；rerank-3-lite 0.02（VO-14）
  xai: 500_000, // 估算：单次拉取量没有上限，实测后按高位改
  gemini: 0, // 免费档；付费档另算
  metaPerInput: 0.07,
  metaPerOutput: 0.35,
  resend: 0,
  openalex: 1_000, // search $1 / 千次，list 加 filter $0.10 / 千次（OA-02）
} as const;

const DOLLAR = 1_000_000;

/** 向量和重排按标价记账，免费额度不当成本 0（VO-14）。 */
export const voyageCostMicro = (model: string, tokens: number): number =>
  Math.ceil(tokens * (model.startsWith("rerank") ? 0.02 : FLAT_RESERVE.voyagePerToken) - 1e-6);

/** MM-07：缓存部分按缓存价，推理 token 算在输出里。 */
export function metaCostMicro(promptTokens: number, completionTokens: number, cachedTokens = 0): number {
  const fresh = Math.max(0, promptTokens - cachedTokens);
  return Math.ceil(fresh * FLAT_RESERVE.metaPerInput + cachedTokens * 0.002 + completionTokens * FLAT_RESERVE.metaPerOutput - 1e-6);
}

/** XS-09：回执没给 tick 时按帖子、账号和 token 自算（grok-4.7，提示 20 万 token 以下）。 */
export function xaiCostMicro(usage: { posts: number; users: number; inputTokens: number; cachedTokens: number; outputTokens: number }): number {
  const fresh = Math.max(0, usage.inputTokens - usage.cachedTokens);
  return Math.ceil(usage.posts * 5_000 + usage.users * 10_000 + fresh * 2 + usage.cachedTokens * 0.5 + usage.outputTokens * 6 - 1e-6);
}

/** Gemini 读视频按每秒 300 token 预留（GM-07～GM-09 取最高的说法），结算按回执。 */
export const geminiVideoTokens = (seconds: number): number => Math.ceil(seconds * 300);

/** 各服务每月上限（微美元）。Claude API 另按份额和工作区两条线。估算项见 docs/stage0-report.md。 */
export const SERVICE_MONTHLY_CAPS: Record<string, number> = {
  exa: 10 * DOLLAR, // EXA-07 Starter 每月额度
  brave: 5 * DOLLAR, // BRV-07 每月免费额度
  jina: 5 * DOLLAR, // 计划没给，暂定
  voyage: 5 * DOLLAR, // 计划没给，暂定
  xai: 15 * DOLLAR, // 计划 1.3
  gemini: 5 * DOLLAR, // 计划没给，暂定
  meta: 10 * DOLLAR, // 计划 1.8
  resend: 0,
  openalex: 31 * DOLLAR, // OA-01、OA-02：只用每天 $1 的免费额度（测试、正式共用），按回执记账，不买预付
};

export const CLAUDE_SHARE_MICRO = 50 * DOLLAR;
export const CLAUDE_WORKSPACE_CAP = { prod: 40 * DOLLAR, test: 10 * DOLLAR } as const;

/** 提醒里服务的叫法。 */
export const SERVICE_LABEL: Record<string, string> = {
  claude: "Claude",
  openalex: "OpenAlex",
  exa: "Exa",
  brave: "Brave",
  jina: "Jina",
  voyage: "Voyage",
  xai: "X",
  gemini: "Gemini",
  meta: "Meta",
  resend: "邮件",
};
