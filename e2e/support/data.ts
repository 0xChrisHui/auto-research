import { randomUUID } from "node:crypto";
import type { Row } from "./fixtures";

// 夹具种子数据的构造函数：字段名就是核心表的列名。

export type Channel = { adapter: string; share: number; params?: Record<string, unknown> };

// 课题边界 strategy.json（计划 3.4）。
export function bounds(channels: Channel[], overrides: Row = {}): Row {
  return {
    version: 1,
    keywords: ["示例关键词"],
    languages: ["zh", "en"],
    channels: channels.map((channel) => ({ adapter: channel.adapter, params: channel.params ?? {}, share: channel.share })),
    frequency: "daily",
    alertThreshold: "major",
    budgetShare: 0.25,
    paused: [],
    ...overrides,
  };
}

export function topic(name: string, overrides: Row = {}): Row & { id: string } {
  return {
    id: randomUUID(),
    name,
    status: "active",
    bounds: bounds([{ adapter: "sample", share: 1 }]),
    bounds_version: 1,
    ...overrides,
  };
}

export function item(title: string, overrides: Row = {}): Row & { id: string } {
  const id = randomUUID();
  return {
    id,
    title,
    url: `https://example.com/items/${id}`,
    visibility: "public",
    state: "new",
    body: `${title}。这是一段合成正文，用于验收。`,
    ...overrides,
  };
}

export const itemTopic = (itemId: string, topicId: string): Row => ({ item_id: itemId, topic_id: topicId });

export function claim(topicId: string, text: string, overrides: Row = {}): Row & { id: string } {
  return { id: randomUUID(), topic_id: topicId, text, status: "valid", rating: "B2", tags: [], ...overrides };
}

export function evidence(claimId: string, itemId: string, quote: string, overrides: Row = {}): Row {
  return { id: randomUUID(), claim_id: claimId, item_id: itemId, quote, stance: "support", strength: "medium", ...overrides };
}

export const unique = (prefix: string): string => `${prefix}-${randomUUID().slice(0, 8)}`;
