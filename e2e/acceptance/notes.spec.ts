import type { Page } from "@playwright/test";
import { choose, chooseFile } from "../support/actions";
import { topic, unique } from "../support/data";
import { makePng } from "../support/files";
import type { Fx, Row } from "../support/fixtures";
import { expect, skipUnlessDelivered, test } from "../support/test";
import { label, main, ui } from "../support/ui";

// notes 板块锁定用例。约定：
// - /notes 上每条日志是一个 article，最新的在最上面；归课题控件和"保存"在各自条目里。
// - 模拟 Claude：notes.auto-topic 输出 { topicId }；notes.monthly 输出 { summary, noteIds }。
// - 任务 notes.auto-topic、notes.monthly；夹具可种 notes 表 { id, text, created_at, topic_id? }。
skipUnlessDelivered("notes");

const cards = (page: Page) => main(page).getByRole("article");

async function write(page: Page, text: string): Promise<void> {
  await ui(page, "notes.list.create").click();
  await ui(page, "notes.form.text").fill(text);
  await ui(page, "notes.form.save").first().click();
  await expect(cards(page).first()).toContainText(text.split(" https://")[0]!);
}

const note = (text: string, createdAt: string): Row & { id: string } => ({ id: crypto.randomUUID(), text, created_at: createdAt });
const noteRows = (fx: Fx) => fx.rows("notes");

test("notes:quick-note 记一条后能检索", async ({ page, fx }) => {
  const idea = `示例想法 run-${unique("n")}`;
  await fx.login();
  await page.goto("/notes");
  await write(page, `${idea} https://example.com/a`);
  await expect(cards(page).first().locator('a[href="https://example.com/a"]')).toBeVisible();

  await fx.runJobs(["library.index"]);
  await page.goto("/");
  await ui(page, "search.box.query").fill("示例想法");
  await ui(page, "search.box.submit").click();
  const result = cards(page).filter({ hasText: idea });
  await expect(result).toContainText(label("search.result.noteTag"));
});

test("notes:auto-topic-editable AI 归课题，人工改过不再覆盖", async ({ page, fx, newRun }) => {
  const first = topic(unique("示例课题"));
  const second = topic(unique("另一个课题"));
  const assign = { claude: { "notes.auto-topic": { default: { output: { topicId: first.id } } } } };
  await fx.seed({ rows: { topics: [first, second] }, mocks: assign });
  await fx.login();
  await page.goto("/notes");
  await write(page, `示例归类想法 ${unique("a")}`);
  await fx.runJobs(["notes.auto-topic"]);
  expect((await noteRows(fx))[0]?.topic_id).toBe(first.id);

  await page.reload();
  const entryCard = cards(page).first();
  await choose(page, entryCard, "notes.form.topic", String(second.name));
  await ui(entryCard, "notes.form.save").click();
  await expect.poll(async () => (await noteRows(fx))[0]?.topic_id).toBe(second.id);
  await fx.runJobs(["notes.auto-topic"]);
  expect((await noteRows(fx))[0]?.topic_id).toBe(second.id);

  const channel = newRun("subscription");
  const third = topic(unique("订阅归类课题"));
  await channel.seed({
    claudeBackend: "subscription",
    rows: { topics: [third], notes: [note("示例订阅归类想法", "2027-01-01T08:00:00Z")] },
    mocks: { claude: { "notes.auto-topic": { default: { output: { topicId: third.id } } } } },
  });
  await channel.runJobs(["notes.auto-topic"]);
  const calls = (await channel.adapterCalls()).filter((call) => call.route === "notes.auto-topic");
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) expect(call).toMatchObject({ backend: "subscription", model: "claude-sonnet-5-6" });
});

test("notes:screenshot-note 日志附大截图", async ({ page, fx }) => {
  await fx.login();
  await page.goto("/notes");
  await ui(page, "notes.list.create").click();
  await ui(page, "notes.form.text").fill(`示例截图想法 ${unique("s")}`);
  await chooseFile(page, ui(page, "notes.form.attach"), "note.png", makePng(8 * 1024 * 1024));
  await ui(page, "notes.form.save").first().click();
  const image = ui(cards(page).first(), "notes.item.screenshot");
  await expect(image).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
});

test("notes:merge-duplicates 近似重复提示并合并", async ({ page, fx }) => {
  const idea = `示例重复想法 ${unique("m")} 关于配色和留白的取舍`;
  await fx.login();
  await page.goto("/notes");
  await write(page, `${idea} https://example.com/one`);
  await write(page, `${idea} https://example.com/two`);
  await expect(cards(page).first()).toContainText(label("notes.item.duplicateHint"));
  await ui(page, "notes.item.merge").click();
  const merged = cards(page).filter({ hasText: idea });
  await expect(merged).toHaveCount(1);
  for (const link of ["https://example.com/one", "https://example.com/two"]) await expect(merged.locator(`a[href="${link}"]`)).toBeVisible();
});

test("notes:monthly-review 每月回顾引用具体日志", async ({ page, fx, newRun }) => {
  const notes = [
    note("示例十一月想法", "2026-11-10T08:00:00Z"),
    note("示例十二月想法甲", "2026-12-05T08:00:00Z"),
    note("示例十二月想法乙", "2026-12-20T08:00:00Z"),
  ];
  const review = { claude: { "notes.monthly": { default: { output: { summary: "示例本月回顾总结", noteIds: [notes[1]!.id, notes[2]!.id] } } } } };
  await fx.clock("2026-12-28T00:00:00Z");
  await fx.seed({ rows: { notes }, mocks: review });
  await fx.runJobs(["notes.monthly"]);
  await fx.login();
  await page.goto("/notes");
  await ui(page, "notes.page.review").click();
  await expect(main(page)).toContainText(label("notes.review.title"));
  await expect(main(page)).toContainText("示例本月回顾总结");
  for (const cited of [notes[1]!, notes[2]!]) await expect(main(page)).toContainText(String(cited.text));

  const channel = newRun("subscription");
  const again = notes.map((row) => ({ ...row, id: crypto.randomUUID() }));
  await channel.clock("2026-12-28T00:00:00Z");
  await channel.seed({
    claudeBackend: "subscription",
    rows: { notes: again },
    mocks: { claude: { "notes.monthly": { default: { output: { summary: "示例本月回顾总结", noteIds: [again[1]!.id] } } } } },
  });
  await channel.runJobs(["notes.monthly"]);
  const calls = (await channel.adapterCalls()).filter((call) => call.route === "notes.monthly");
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) expect(call.backend).toBe("subscription");
});

test("notes:api-note 写入范围令牌经接口记日志", async ({ page, request, fx }) => {
  const writer = await fx.token("write");
  const ingester = await fx.token("ingest");
  const post = (token: string) => request.post("/api/v1/notes", { headers: { authorization: `Bearer ${token}` }, data: { text: "示例 API 日志" } });
  const created = await post(writer);
  expect(created.status()).toBe(201);
  expect(await created.json()).toEqual(expect.objectContaining({ id: expect.any(String) }));
  await fx.login();
  await page.goto("/notes");
  const saved = cards(page).filter({ hasText: "示例 API 日志" });
  await expect(saved).toContainText(label("notes.item.sourceCli"));
  const count = (await noteRows(fx)).length;
  const denied = await post(ingester);
  expect(denied.status()).toBe(403);
  expect(await noteRows(fx)).toHaveLength(count);
});
