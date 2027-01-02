// 生效策略（W-02）：课题边界 ∩ 运行版本 − 屏蔽。边界外的不执行，份额不超过边界上限。
import { RuntimeStrategy, Strategy } from "../contracts/strategy.ts";

export type ChannelPlan = {
  adapter: string;
  share: number;
  params: Record<string, unknown>;
  status: "active" | "outOfBounds" | "blocked" | "paused";
};

export type EffectiveStrategy = {
  topicId: string;
  boundsVersion: number;
  runtimeVersion: number | null;
  keywords: string[];
  languages: string[];
  frequency: string;
  alertThreshold: string;
  budgetShare: number;
  exploration: number | null;
  /** 页面和报告用：包括不执行的渠道和原因。 */
  plan: ChannelPlan[];
  /** 实际执行的渠道。 */
  channels: ChannelPlan[];
};

export type Block = { kind: string; value: string };

export function effectiveStrategy(input: {
  topicId: string;
  bounds: unknown;
  runtime: { version: number; content: unknown } | null;
  blocklist: Block[];
}): EffectiveStrategy | null {
  const bounds = Strategy.safeParse(input.bounds);
  if (!bounds.success) return null;
  const runtime = input.runtime ? RuntimeStrategy.safeParse(input.runtime.content) : null;
  const tuned = runtime?.success ? runtime.data : null;

  const limits = new Map(bounds.data.channels.map((channel) => [channel.adapter, channel]));
  const blocked = new Set(input.blocklist.filter((entry) => entry.kind === "source").map((entry) => entry.value));
  const paused = new Set(bounds.data.paused);
  const wanted = tuned?.channels.length ? tuned.channels : bounds.data.channels;

  const plan = wanted.map((channel): ChannelPlan => {
    const limit = limits.get(channel.adapter);
    const status = !limit ? "outOfBounds" : blocked.has(channel.adapter) ? "blocked" : paused.has(channel.adapter) ? "paused" : "active";
    return {
      adapter: channel.adapter,
      share: limit ? Math.min(channel.share, limit.share) : channel.share,
      params: limit?.params ?? {},
      status,
    };
  });

  return {
    topicId: input.topicId,
    boundsVersion: bounds.data.version,
    runtimeVersion: tuned ? input.runtime!.version : null,
    keywords: bounds.data.keywords,
    languages: bounds.data.languages,
    frequency: bounds.data.frequency,
    alertThreshold: bounds.data.alertThreshold,
    budgetShare: Math.min(tuned?.budgetShare ?? bounds.data.budgetShare, bounds.data.budgetShare),
    exploration: tuned?.exploration ?? null,
    plan,
    channels: plan.filter((channel) => channel.status === "active"),
  };
}
