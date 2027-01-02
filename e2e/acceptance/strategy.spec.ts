import { bounds, claim, evidence, item, itemTopic, topic, unique } from "../support/data";
import type { Fx, Row } from "../support/fixtures";
import { expect, skipUnlessDelivered, test } from "../support/test";
import { label, labelThen, main, ui } from "../support/ui";

// strategy 板块锁定用例。约定：
// - /strategy 上每个课题是一个 article，变更记录是列表，每条写明"运行版本 N"。
// - 运行版本内容 strategy_runtime.content = { channels: [{ adapter, share }], exploration, budgetShare? }。
// - 模拟 Claude 路由 strategy.monthly 输出 { channels, exploration, budgetShare?, changes: [{ sentence }] }。
skipUnlessDelivered("strategy");

type Share = [string, number];
const channels = (shares: Share[]) => shares.map(([adapter, share]) => ({ adapter, share }));
const runtime = (topicId: string, version: number, shares: Share[], active: boolean): Row => ({
  id: crypto.randomUUID(),
  topic_id: topicId,
  version,
  active,
  content: { channels: channels(shares), exploration: 0.15 },
});
const review = (shares: Share[], extra: Row = {}) => ({
  claude: {
    "strategy.monthly": {
      default: { output: { channels: channels(shares), exploration: 0.15, changes: [{ sentence: "多用 GitHub 收藏，少用 Brave" }], ...extra } },
    },
  },
});
const threeChannels = (paused: string[] = []) =>
  bounds([{ adapter: "channel-a", share: 0.4 }, { adapter: "channel-b", share: 0.3 }, { adapter: "channel-c", share: 0.3 }], { paused });
const activeContent = async (fx: Fx) =>
  (await fx.rows("strategy_runtime")).find((row) => row.active)?.content as { channels: { adapter: string; share: number }[]; budgetShare?: number };
const monthly = (fx: Fx) => fx.runJobs(["strategy.monthly"]);

test("strategy:bounds-merge 复盘只在边界内调整，去掉的渠道作废", async ({ page, fx }) => {
  const name = unique("策略课题");
  const subject = topic(name, { bounds: threeChannels(["channel-c"]) });
  await fx.seed({
    rows: { topics: [subject], strategy_runtime: [runtime(subject.id, 1, [["channel-a", 0.5], ["channel-b", 0.35]], true)] },
    mocks: review([["channel-a", 0.5], ["channel-b", 0.35]]),
  });
  await monthly(fx);
  await fx.login();
  await page.goto("/strategy");
  const card = main(page).getByRole("article").filter({ hasText: name });
  await expect(card).toContainText(labelThen("strategy.page.current", "运行版本\\s*2"));

  const narrowed = bounds([{ adapter: "channel-a", share: 0.4 }, { adapter: "channel-c", share: 0.3 }], { paused: ["channel-c"] });
  await fx.runJobs(["topics.sync-file"], { topicId: subject.id, content: JSON.stringify(narrowed) });
  await page.reload();
  await expect(card).toContainText(label("strategy.log.voided"));
  await page.goto("/status");
  await expect(ui(page, "status.page.plan").locator("article").filter({ hasText: name })).not.toContainText("channel-b");
  expect((await activeContent(fx)).channels.filter((channel) => channel.adapter !== "channel-a" && channel.share > 0)).toHaveLength(0);
});

test("strategy:monthly-review 变更记录一句话一条，没整理完的来源不调份额", async ({ page, fx, newRun }) => {
  const name = unique("复盘课题");
  const subject = topic(name, { bounds: threeChannels() });
  const records = [
    ...[0, 1, 2].map((n) => item(unique(`甲来源${n}`), { state: "stored", processing: "done" })),
    ...[0, 1].map((n) => item(unique(`乙来源${n}`), { state: "hidden", processing: "low_value" })),
    ...[0, 1, 2].map((n) => item(unique(`丙来源${n}`), { processing: "queued" })),
  ];
  const source = ["channel-a", "channel-a", "channel-a", "channel-b", "channel-b", "channel-c", "channel-c", "channel-c"];
  const rows = {
    topics: [subject],
    items: records,
    item_topics: records.map((record) => itemTopic(record.id, subject.id)),
    item_origins: records.map((record, index) => ({ id: crypto.randomUUID(), item_id: record.id, adapter: source[index]!, source_name: source[index]! })),
    strategy_runtime: [runtime(subject.id, 1, [["channel-a", 0.4], ["channel-b", 0.3], ["channel-c", 0.3]], true)],
  };
  await fx.seed({ rows, mocks: review([["channel-a", 0.4], ["channel-b", 0.15]]) });
  await monthly(fx);
  await fx.login();
  await page.goto("/strategy");
  const card = main(page).getByRole("article").filter({ hasText: name });
  await expect(card).toContainText("多用 GitHub 收藏，少用 Brave");
  await expect(card).toContainText(/探索预算\s*[:：]?\s*15%/);
  await expect(card).toContainText(/channel-c[\s\S]{0,40}还没整理/);
  expect((await activeContent(fx)).channels.find((channel) => channel.adapter === "channel-c")?.share).toBe(0.3);

  const channel = newRun("subscription");
  const again = topic(unique("订阅复盘课题"), { bounds: threeChannels() });
  await channel.seed({ claudeBackend: "subscription", rows: { topics: [again] }, mocks: review([["channel-a", 0.5]]) });
  await monthly(channel);
  const calls = (await channel.adapterCalls()).filter((call) => call.route === "strategy.monthly");
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) expect(call.backend).toBe("subscription");
});

test("strategy:rollback 回退到上一版", async ({ page, fx }) => {
  const name = unique("回退课题");
  const subject = topic(name, { bounds: threeChannels() });
  await fx.seed({
    rows: {
      topics: [subject],
      strategy_runtime: [runtime(subject.id, 1, [["channel-a", 0.5]], false), runtime(subject.id, 2, [["channel-b", 0.5]], true)],
    },
  });
  await fx.login();
  await page.goto("/strategy");
  const card = main(page).getByRole("article").filter({ hasText: name });
  await expect(card).toContainText(labelThen("strategy.page.current", "运行版本\\s*2"));
  await ui(card.locator("li").filter({ hasText: /运行版本\s*1(?!\d)/ }).last(), "strategy.log.rollback").click();
  await expect(card).toContainText(labelThen("strategy.page.current", "运行版本\\s*1"));
  await expect(card).toContainText(labelThen("strategy.log.rolledBack", "1"));
});

test("strategy:out-of-bounds-rejected 超出边界的调整写不进去", async ({ page, fx }) => {
  const name = unique("越界课题");
  const subject = topic(name, { bounds: threeChannels() });
  await fx.seed({
    rows: { topics: [subject], strategy_runtime: [runtime(subject.id, 1, [["channel-a", 0.4]], true)] },
    mocks: review([["channel-a", 0.5]], { budgetShare: 0.4 }),
  });
  await monthly(fx);
  await fx.login();
  await page.goto("/strategy");
  await expect(main(page).getByRole("article").filter({ hasText: name })).toContainText(label("strategy.log.rejected"));
  expect((await activeContent(fx)).budgetShare).not.toBe(0.4);
});

test("strategy:methods-library 方法库和元调研的新打法", async ({ page, fx }) => {
  const meta = topic("元调研", { bounds: threeChannels() });
  const record = item(unique("元调研资料"), { state: "stored" });
  const method = claim(meta.id, "按会议演讲名单找人", { tags: ["打法"] });
  await fx.seed({
    rows: { topics: [meta], items: [record], item_topics: [itemTopic(record.id, meta.id)], claims: [method], claim_evidence: [evidence(method.id, record.id, String(record.title))] },
    mocks: review([["channel-a", 0.4]]),
  });
  await fx.login();
  await page.goto("/strategy");
  await ui(page, "strategy.page.methods").click();
  const methods = main(page).getByRole("listitem");
  for (const known of ["顺藤摸瓜", "跟人不跟词", "小语种和小圈子", "冷门信号", "专业聚集地", "历史版本"]) {
    await expect(methods.filter({ hasText: known })).toContainText(/高价值\s*[:：]?\s*\d+/);
  }
  await monthly(fx);
  await page.reload();
  await expect(methods.filter({ hasText: "按会议演讲名单找人" })).toContainText(label("strategy.methods.fromMeta"));
});
