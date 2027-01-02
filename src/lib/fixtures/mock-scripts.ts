// 夹具种进来的模拟脚本的形状（客户端一侧见 e2e/support/fixtures.ts）。适配器的 Mock 按运行编号读它们。
import { z } from "zod";

export const ClaudeReply = z.strictObject({
  output: z.unknown().optional(),
  usage: z.strictObject({ inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative() }).optional(),
  stop: z.enum(["refusal", "max_tokens"]).optional(),
  error: z.enum(["errored", "timeout", "overloaded"]).optional(),
});

export const ClaudeScript = z.strictObject({
  byItem: z.record(z.string(), ClaudeReply).optional(),
  byModel: z.record(z.string(), ClaudeReply).optional(),
  replies: z.array(ClaudeReply).optional(),
  default: ClaudeReply.optional(),
});

export const HttpReply = z.strictObject({
  status: z.number().int().min(100).max(599).optional(),
  json: z.unknown().optional(),
  text: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  timeout: z.boolean().optional(),
});

export const HttpRule = z.strictObject({ url: z.string().min(1), replies: z.array(HttpReply).min(1) });

export const BridgeStep = z.strictObject({
  ok: z.literal(true).optional(),
  error: z.enum(["usage_limit", "auth_failed", "timeout", "busy", "window_closed", "daily_cap", "invalid_output"]).optional(),
  nextEligibleInSeconds: z.number().int().nonnegative().optional(),
  advanceClockSeconds: z.number().int().nonnegative().optional(),
});

export const Mocks = z.strictObject({
  claude: z.record(z.string(), ClaudeScript).optional(),
  http: z.array(HttpRule).optional(),
  dns: z.record(z.string(), z.array(z.string())).optional(),
});

export type ClaudeReply = z.infer<typeof ClaudeReply>;
export type ClaudeScript = z.infer<typeof ClaudeScript>;
export type HttpReply = z.infer<typeof HttpReply>;
export type HttpRule = z.infer<typeof HttpRule> & { next?: number };
export type BridgeStep = z.infer<typeof BridgeStep>;
export type Mocks = z.infer<typeof Mocks>;
