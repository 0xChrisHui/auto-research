// 课题边界 strategy.json 和运行版本（计划 3.4、W-02）。Zod 和 JSON Schema 两份，离线测试核对一致。
import { z } from "zod";

export const StrategyChannel = z.strictObject({
  adapter: z.string().min(1),
  params: z.record(z.string(), z.unknown()).default({}),
  share: z.number().min(0).max(1),
});

export const Strategy = z.strictObject({
  version: z.number().int().positive(),
  keywords: z.array(z.string()),
  languages: z.array(z.string()),
  channels: z.array(StrategyChannel),
  frequency: z.string().min(1),
  alertThreshold: z.string().min(1),
  budgetShare: z.number().min(0).max(1),
  paused: z.array(z.string()),
});

export type Strategy = z.infer<typeof Strategy>;

/** 运行版本（strategy_runtime.content）：只能在边界里调份额。 */
export const RuntimeStrategy = z.object({
  channels: z.array(z.object({ adapter: z.string().min(1), share: z.number().min(0).max(1), params: z.record(z.string(), z.unknown()).optional() })),
  exploration: z.number().min(0).max(1).optional(),
  budgetShare: z.number().min(0).max(1).optional(),
});

export type RuntimeStrategy = z.infer<typeof RuntimeStrategy>;

export function parseStrategy(value: unknown): { ok: true; strategy: Strategy } | { ok: false; errors: string[] } {
  const parsed = Strategy.safeParse(value);
  if (parsed.success) return { ok: true, strategy: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(根)"}：${issue.message}`) };
}

export const strategyJsonSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "strategy.json",
  type: "object",
  additionalProperties: false,
  required: ["version", "keywords", "languages", "channels", "frequency", "alertThreshold", "budgetShare", "paused"],
  properties: {
    version: { type: "integer", exclusiveMinimum: 0 },
    keywords: { type: "array", items: { type: "string" } },
    languages: { type: "array", items: { type: "string" } },
    channels: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["adapter", "share"],
        properties: {
          adapter: { type: "string", minLength: 1 },
          params: { type: "object" },
          share: { type: "number", minimum: 0, maximum: 1 },
        },
      },
    },
    frequency: { type: "string", minLength: 1 },
    alertThreshold: { type: "string", minLength: 1 },
    budgetShare: { type: "number", minimum: 0, maximum: 1 },
    paused: { type: "array", items: { type: "string" } },
  },
} as const;
