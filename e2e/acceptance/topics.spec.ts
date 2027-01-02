import { existsSync, readFileSync } from "node:fs";
import { bounds, item, itemTopic, topic, unique } from "../support/data";
import { entry, choose } from "../support/actions";
import { expect, skipUnlessDelivered, test } from "../support/test";
import { escapeRe, label, labelThen, main, ui } from "../support/ui";

// topics 板块锁定用例。本板块要满足的约定：
// - 模拟 Claude：路由 topics.questionnaire 输出 { questions: [{ id, text }] }；topics.propose 输出 strategy.json。
// - topics.sync-file 的参数：{ topicId, content: strategy.json 文本 }。
// - 课题页 /topics/[topicId]；课题列表 /topics 上"回收站"区域列出已移入的课题。
skipUnlessDelivered("topics");

const version = (n: number) => labelThen("topics.detail.boundsVersion", String(n));

test("topics:open-topic 走完开题流程后课题进入采集计划", async ({ page, fx }) => {
  const idea = `示例课题：前端审美 ${unique("t")}`;
  const questions = Array.from({ length: 5 }, (_, index) => ({ id: `q${index + 1}`, text: `示例开题问题 ${index + 1}` }));
  const answers = questions.map((question) => `${question.text} 的回答`);
  const strategy = bounds([{ adapter: "sample", share: 1 }], { keywords: ["前端审美"] });
  await fx.seed({
    mocks: { claude: { "topics.questionnaire": { replies: [{ output: { questions } }] }, "topics.propose": { default: { output: strategy } } } },
  });
  await fx.login();
  await page.goto("/topics");
  await ui(page, "topics.list.create").click();
  await ui(page, "topics.create.idea").fill(idea);
  await ui(page, "topics.create.generate").click();
  for (const question of questions) await expect(main(page)).toContainText(question.text);
  for (const [index, question] of questions.entries()) {
    await page.getByRole("textbox", { name: question.text }).fill(answers[index]!);
  }
  await ui(page, "topics.questionnaire.submit").click();
  await expect(ui(page, "topics.brief.title").first()).toBeVisible();
  for (const answer of answers) await expect(main(page)).toContainText(answer);

  await ui(page, "topics.brief.propose").click();
  for (const key of ["topics.strategy.keywords", "topics.strategy.channels", "topics.strategy.frequency", "topics.strategy.budgetShare"] as const) {
    await expect(ui(main(page), key).first()).toBeVisible();
  }
  await expect(main(page)).toContainText(label("topics.state.pending"));
  await page.goto("/status");
  await expect(ui(page, "status.page.plan")).not.toContainText("示例课题：前端审美");

  await page.goBack();
  await ui(page, "topics.strategy.start").click();
  await expect(main(page)).toContainText(label("topics.state.active"));
  await page.goto("/status");
  await expect(ui(page, "status.page.plan")).toContainText("前端审美");
});

test("topics:bounds-sync 同步 strategy.json 更新边界版本", async ({ page, fx }) => {
  const subject = topic(unique("边界课题"), { bounds: bounds([{ adapter: "channel-a", share: 0.5 }, { adapter: "channel-b", share: 0.5 }]) });
  await fx.seed({ rows: { topics: [subject] } });
  await fx.login();
  const next = bounds([{ adapter: "channel-a", share: 0.5 }]);
  const sync = (content: unknown) => fx.runJobs(["topics.sync-file"], { topicId: subject.id, content: JSON.stringify(content) });

  await sync(next);
  await page.goto(`/topics/${subject.id}`);
  await expect(main(page)).toContainText(version(2));
  await expect(ui(page, "topics.detail.effective")).not.toContainText("channel-b");

  const { frequency, ...broken } = next;
  expect(frequency).toBeDefined();
  await sync(broken);
  expect((await fx.rows("runs")).some((run) => String(run.reason).includes("strategy.json 不合规：frequency"))).toBe(true);
  await page.reload();
  await expect(main(page)).toContainText(version(2));

  await sync(next);
  await page.reload();
  await expect(main(page)).toContainText(version(2));
});

test("topics:pause-archive 暂停、恢复、归档", async ({ page, fx }) => {
  const subject = topic(unique("暂停课题"));
  const name = String(subject.name);
  await fx.seed({ rows: { topics: [subject] } });
  await fx.login();
  const detail = `/topics/${subject.id}`;

  await page.goto(detail);
  await ui(page, "topics.detail.pause").click();
  await expect(main(page)).toContainText(label("topics.state.paused"));
  await page.goto("/status");
  await expect(ui(page, "status.page.plan")).not.toContainText(name);

  await page.goto(detail);
  await ui(page, "topics.detail.resume").click();
  await expect(main(page)).toContainText(label("topics.state.active"));

  await ui(page, "topics.detail.archive").click();
  await expect(main(page)).toContainText(label("topics.state.archived"));
  await expect(ui(page, "topics.detail.pause")).toHaveCount(0);
  await expect(ui(page, "topics.detail.resume")).toHaveCount(0);
});

test("topics:trash-shared-items 回收站预演只列独占资料且不自动删除", async ({ page, fx }) => {
  const a = topic(unique("回收课题A"));
  const b = topic(unique("保留课题B"));
  const onlyA = item(unique("只属A的资料"));
  const onlyB = item(unique("只属B的资料"));
  const shared = item(unique("两个课题共享的资料"));
  const now = new Date("2027-03-01T00:00:00.000Z");
  await fx.clock(now);
  await fx.seed({
    rows: {
      topics: [a, b],
      items: [onlyA, onlyB, shared],
      item_topics: [itemTopic(onlyA.id, a.id), itemTopic(onlyB.id, b.id), itemTopic(shared.id, a.id), itemTopic(shared.id, b.id)],
    },
  });
  await fx.login();
  await page.goto(`/topics/${a.id}`);
  await ui(page, "topics.detail.trash").click();

  await page.goto("/topics");
  const trash = ui(page, "topics.trash.list");
  await expect(trash).toContainText(String(a.name));
  await expect(ui(trash, "topics.trash.purgeAfter").first()).toBeVisible();

  await ui(trash, "topics.trash.preview").click();
  await expect(main(page)).toContainText(String(onlyA.title));
  await expect(main(page)).not.toContainText(String(shared.title));

  await fx.clock(new Date(now.getTime() + 31 * 86_400_000));
  await page.reload();
  await expect(ui(page, "topics.trash.unauthorized").first()).toBeVisible();
  expect((await fx.inspect("items")).count).toBe(3);
});

test("topics:blocklist 屏蔽来源后生效策略标记已屏蔽", async ({ page, fx }) => {
  const subject = topic(unique("屏蔽课题"), { bounds: bounds([{ adapter: "example-blocked.test", share: 1 }]) });
  await fx.seed({ rows: { topics: [subject] } });
  await fx.login();
  await page.goto(`/topics/${subject.id}`);
  await choose(page, page, "topics.blocklist.kind", "来源");
  await ui(page, "topics.blocklist.value").fill("example-blocked.test");
  await ui(page, "topics.blocklist.add").click();
  await expect(entry(main(page), "example-blocked.test")).toBeVisible();
  await expect(ui(page, "topics.detail.effective")).toContainText(new RegExp(`example-blocked\\.test[\\s\\S]*${escapeRe(label("topics.detail.blocked"))}`));
  expect(await fx.rows("blocklist")).toEqual([expect.objectContaining({ kind: "source", value: "example-blocked.test" })]);
});

test("topics:template-valid 课题模板合规", async () => {
  const strategyPath = "research/_template/strategy.json";
  expect(existsSync(strategyPath)).toBe(true);
  const { parseStrategy } = await import(new URL("../../src/lib/contracts/strategy.ts", import.meta.url).href);
  expect(() => parseStrategy(JSON.parse(readFileSync(strategyPath, "utf8")))).not.toThrow();
  // 固定小标题（计划 1.6：需求是"原话加整理"）。
  const brief = readFileSync("research/_template/brief.md", "utf8");
  for (const heading of ["## 原话", "## 整理"]) expect(brief).toContain(heading);
  expect(readFileSync("research/_template/questionnaire.md", "utf8")).toContain("## 开题问卷");
});
