import { describe, expect, it } from "vitest";
import type { JobDefinition, ModuleRegistration } from "../contracts/registry.ts";
import { collectRegistry, registry } from "./index.ts";

const job = (name: string, extra: Partial<JobDefinition> = {}): JobDefinition => ({
  name,
  host: "server",
  run: async () => ({ outcome: "done" }),
  ...extra,
});

const modules = (...entries: [string, ModuleRegistration][]) => entries;

describe("登记表", () => {
  it("两个板块登记同名任务：启动失败并报出两个来源", () => {
    expect(() => collectRegistry(modules(["a", { jobs: [job("x")] }], ["b", { jobs: [job("x")] }]))).toThrow(/jobs 的 x 同时来自 a 和 b/);
  });

  it("两个非占位消费者抢同一种队列：启动失败", () => {
    const queue = (consumer: string) => ({ queues: [{ name: "fetch_requests:link", consumer }] });
    expect(() => collectRegistry(modules(["collect", queue("collect.ingest")], ["lab", queue("lab.ingest")]))).toThrow(/queues/);
  });

  it("地基占位让位给板块的同名登记，顺序无关", () => {
    const placeholder: ModuleRegistration = { queues: [{ name: "fetch_requests:link", consumer: "foundation.placeholder-ingest", placeholder: true }] };
    const real: ModuleRegistration = { queues: [{ name: "fetch_requests:link", consumer: "collect.ingest" }] };
    for (const order of [modules(["foundation", placeholder], ["collect", real]), modules(["collect", real], ["foundation", placeholder])]) {
      expect(collectRegistry(order).queues.map((queue) => [queue.consumer, queue.module])).toEqual([["collect.ingest", "collect"]]);
    }
  });

  it("现有登记能建起来：每种队列一个消费者，样板队列归地基", () => {
    const built = registry();
    expect(new Set(built.queues.map((queue) => queue.name)).size).toBe(built.queues.length);
    expect(built.queues.find((queue) => queue.name === "fetch_requests:sample")?.module).toBe("foundation");
    for (const queue of built.queues) expect(built.jobs.map((entry) => entry.name)).toContain(queue.consumer);
    for (const entry of [...built.api, ...built.mcpTools]) {
      if (["search", "ask", "ingest", "local-report"].includes(entry.name)) expect(entry.placeholder === true || entry.module !== "foundation").toBe(true);
    }
  });
});
