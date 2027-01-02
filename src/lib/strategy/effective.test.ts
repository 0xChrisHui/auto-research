import { describe, expect, it } from "vitest";
import { effectiveStrategy } from "./effective.ts";

const bounds = {
  version: 3,
  keywords: ["示例"],
  languages: ["zh"],
  channels: [
    { adapter: "a", params: { q: 1 }, share: 0.5 },
    { adapter: "b", params: {}, share: 0.5 },
    { adapter: "d", params: {}, share: 0.1 },
  ],
  frequency: "daily",
  alertThreshold: "major",
  budgetShare: 0.25,
  paused: ["d"],
};

describe("生效策略（W-02）", () => {
  it("边界外的不执行、屏蔽和暂停的不执行、份额和预算不超过边界", () => {
    const plan = effectiveStrategy({
      topicId: "t",
      bounds,
      runtime: {
        version: 7,
        content: {
          channels: [
            { adapter: "a", share: 0.9 },
            { adapter: "b", share: 0.2 },
            { adapter: "c", share: 0.2 },
            { adapter: "d", share: 0.1 },
          ],
          budgetShare: 0.8,
        },
      },
      blocklist: [{ kind: "source", value: "b" }],
    })!;
    expect(plan.boundsVersion).toBe(3);
    expect(plan.runtimeVersion).toBe(7);
    expect(plan.budgetShare).toBe(0.25);
    expect(plan.plan.map((channel) => [channel.adapter, channel.status, channel.share])).toEqual([
      ["a", "active", 0.5],
      ["b", "blocked", 0.2],
      ["c", "outOfBounds", 0.2],
      ["d", "paused", 0.1],
    ]);
    expect(plan.channels.map((channel) => channel.adapter)).toEqual(["a"]);
    expect(plan.channels[0]!.params).toEqual({ q: 1 });
  });

  it("没有运行版本按边界执行；运行版本不合规当作没有", () => {
    const plain = effectiveStrategy({ topicId: "t", bounds, runtime: null, blocklist: [] })!;
    expect(plain.runtimeVersion).toBeNull();
    expect(plain.channels.map((channel) => channel.adapter)).toEqual(["a", "b"]);
    const broken = effectiveStrategy({ topicId: "t", bounds, runtime: { version: 2, content: { channels: "x" } }, blocklist: [] })!;
    expect(broken.runtimeVersion).toBeNull();
  });

  it("边界不合规返回 null", () => {
    expect(effectiveStrategy({ topicId: "t", bounds: { version: 1 }, runtime: null, blocklist: [] })).toBeNull();
  });
});
