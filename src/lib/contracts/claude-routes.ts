// Claude 路由表（计划 1.17 的表，CR-002）。业务板块只按路由名调用，不自己选通道和模型。
// ops/claude-run/routes.json 是调用桥用的订阅部分副本，离线测试核对两边一致。

export const CLAUDE_MODELS = {
  sonnet: "claude-sonnet-5-6",
  opus: "claude-opus-5-6",
  haiku: "claude-haiku-5-5",
} as const;

export type ClaudeEffort = "low" | "medium" | "high";
export type ClaudeBackend = "api" | "subscription";
export type BudgetClass = "subscription" | "api" | "api-experiment";

export type ClaudeRoute = {
  /** 订阅通道的模型；null 表示这条路由永远走 API。 */
  subscription: { model: string; effort: ClaudeEffort; maxItemsPerCall: number } | null;
  api: { model: string; effort: ClaudeEffort; mode: "batch" | "sync" };
  apiBudget: Exclude<BudgetClass, "subscription">;
};

const background = (
  model: string,
  effort: ClaudeEffort,
  apiModel: string,
  mode: "batch" | "sync",
  maxItemsPerCall = 1,
): ClaudeRoute => ({
  subscription: { model, effort, maxItemsPerCall },
  api: { model: apiModel, effort, mode },
  apiBudget: "api",
});

const apiOnly = (budget: Exclude<BudgetClass, "subscription"> = "api"): ClaudeRoute => ({
  subscription: null,
  api: { model: CLAUDE_MODELS.opus, effort: "medium", mode: "sync" },
  apiBudget: budget,
});

export const CLAUDE_ROUTES = {
  "assess.triage": background(CLAUDE_MODELS.sonnet, "low", CLAUDE_MODELS.haiku, "batch", 20),
  "assess.deep-read": background(CLAUDE_MODELS.sonnet, "medium", CLAUDE_MODELS.sonnet, "batch"),
  "radar.weekly": background(CLAUDE_MODELS.sonnet, "medium", CLAUDE_MODELS.sonnet, "batch"),
  "assess.recheck": background(CLAUDE_MODELS.opus, "high", CLAUDE_MODELS.opus, "sync"),
  "notes.auto-topic": background(CLAUDE_MODELS.sonnet, "medium", CLAUDE_MODELS.sonnet, "sync"),
  "notes.monthly": background(CLAUDE_MODELS.sonnet, "medium", CLAUDE_MODELS.sonnet, "sync"),
  "strategy.monthly": background(CLAUDE_MODELS.sonnet, "medium", CLAUDE_MODELS.sonnet, "sync"),
  "library.ask": apiOnly(),
  "topics.questionnaire": apiOnly(),
  "topics.propose": apiOnly(),
  "foundation.claude-check": apiOnly(),
  // 两场实验的模型由实验配置给，这里只定通道和预算类别。
  "lab.bakeoff": apiOnly("api-experiment"),
  "lab.gptr": apiOnly("api-experiment"),
} as const satisfies Record<string, ClaudeRoute>;

export type ClaudeRouteName = keyof typeof CLAUDE_ROUTES;

export function isClaudeRoute(name: string): name is ClaudeRouteName {
  return Object.hasOwn(CLAUDE_ROUTES, name);
}

export function subscriptionRouteTable(): Record<string, { model: string; effort: ClaudeEffort }> {
  const table: Record<string, { model: string; effort: ClaudeEffort }> = {};
  for (const [name, route] of Object.entries(CLAUDE_ROUTES)) {
    if (route.subscription) table[name] = { model: route.subscription.model, effort: route.subscription.effort };
  }
  return table;
}
