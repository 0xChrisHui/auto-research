import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { chooseFile, readZip, runFeedIngest } from "../support/actions";
import { claim, evidence, item, itemTopic, topic, unique } from "../support/data";
import { makePng, sha256 } from "../support/files";
import type { Fx, Row } from "../support/fixtures";
import { expect, skipUnlessDelivered, test } from "../support/test";
import { label, main, ui } from "../support/ui";

// library 板块锁定用例。约定：
// - 首页 / 的检索结果每条是一个 article；资料页 /items/[itemId]；投喂页 /feed；导出页 /export。
// - 模拟 Claude 路由 library.ask 输出 { answer, citations: [{ n, itemId, quote }] }。
// - 上传进度条完成后保留（显示 100%）。
// - inspect what=chunks 的行带 has_embedding；index_requests 处理后有 status 和 reason。
// - all.json 是数组，每项含 url、title、source、collectedAt、claims（含出处原句）。
// - 夹具种 snapshots 时 random_bytes 由服务端生成同样大小的随机内容（绕开请求体上限）。
skipUnlessDelivered("library");

const index = (fx: Fx) => fx.runJobs(["library.index"]);
const ask = (page: Page) => ({
  fill: (question: string) => ui(page, "ask.box.question").fill(question),
  submit: () => ui(page, "ask.box.submit").click(),
});

async function search(page: Page, query: string): Promise<void> {
  await page.goto("/");
  await ui(page, "search.box.query").fill(query);
  await ui(page, "search.box.submit").click();
}

// 一个课题和几条带主张的资料。
function corpus(titles: string[], overrides: Row = {}) {
  const subject = topic(unique("示例主题"));
  const items = titles.map((title) => item(title, { state: "stored", credibility: "B2", ...overrides }));
  const claims = items.map((row) => claim(subject.id, `${row.title} 的主张`));
  const rows = {
    topics: [subject],
    items,
    item_topics: items.map((row) => itemTopic(row.id, subject.id)),
    claims,
    claim_evidence: claims.map((statement, position) => evidence(statement.id, items[position]!.id, String(items[position]!.title))),
  };
  return { subject, items, claims, rows };
}

test("library:search-cited 检索结果带出处、可信度和课题", async ({ page, fx }) => {
  const { subject, items, rows } = corpus(["示例主题 资料甲", "示例主题 资料乙", "示例主题 资料丙"]);
  await fx.seed({ rows });
  await index(fx);
  await fx.login();
  await search(page, "示例主题");
  for (const record of items) {
    const result = main(page).getByRole("article").filter({ hasText: String(record.title) });
    await expect(result).toContainText("B2");
    await expect(result).toContainText(String(subject.name));
    await expect(result.locator(`a[href="${record.url}"]`).first()).toBeVisible();
  }
  await search(page, "不存在的词组");
  await expect(ui(page, "search.result.empty")).toBeVisible();
});

test("library:hybrid-cjk 中英文混合检索，两个汉字也能找到", async ({ page, fx }) => {
  const { items, rows } = corpus(["前端审美的示例资料", "frontend aesthetics sample"]);
  const [chinese, english] = items;
  await fx.seed({ rows });
  await index(fx);
  await fx.login();
  const first = main(page).getByRole("article").first();
  await search(page, "前端审美");
  await expect(first).toContainText(String(chinese!.title));
  await search(page, "aesthetics");
  await expect(first).toContainText(String(english!.title));
  await search(page, "审美");
  await expect(main(page).getByRole("article").filter({ hasText: String(chinese!.title) })).toBeVisible();
});

test("library:ask-cited 回答带出处，没有出处不回答", async ({ page, fx }) => {
  const { items, rows } = corpus(["示例问题资料甲", "示例问题资料乙"]);
  const [a, b] = items;
  const citations = [
    { n: 1, itemId: a!.id, quote: String(a!.title) },
    { n: 2, itemId: b!.id, quote: String(b!.title) },
  ];
  await fx.seed({
    rows,
    mocks: { claude: { "library.ask": { replies: [{ output: { answer: "示例回答 [1] [2]", citations } }], default: { output: { answer: "没有出处的回答", citations: [] } } } } },
  });
  await index(fx);
  await fx.login();
  await page.goto("/");
  const box = ask(page);
  await box.fill("示例问题是什么？");
  await box.submit();
  await expect(main(page)).toContainText("示例回答");
  for (const record of items) await expect(main(page).locator(`a[href="/items/${record.id}"]`).first()).toBeVisible();
  await box.fill("另一个示例问题是什么？");
  await box.submit();
  await expect(ui(page, "ask.result.noSource")).toBeVisible();
  await expect(main(page)).not.toContainText("没有出处的回答");
});

test("library:feed-text 贴文字投喂后搜得到", async ({ page, fx }) => {
  const text = `示例投喂文字 run-${unique("feed")}`;
  await fx.login();
  await page.goto("/feed");
  await ui(page, "feed.form.text").fill(text);
  await ui(page, "feed.form.submit").click();
  await expect(ui(page, "feed.form.received")).toBeVisible();
  await runFeedIngest(fx, "text");
  await index(fx);
  await search(page, text);
  await expect(main(page).getByRole("article").filter({ hasText: text })).toBeVisible();
});

test("library:feed-screenshot 大截图分片上传，超限不发请求", async ({ page, fx }) => {
  const png = makePng(8 * 1024 * 1024);
  await fx.login();
  await page.goto("/feed");
  const created = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/uploads");
  await chooseFile(page, ui(page, "feed.form.file"), "shot.png", png);
  await expect(ui(page, "feed.form.received")).toBeVisible({ timeout: 60_000 });
  await expect(ui(page, "feed.form.progress")).toBeVisible();
  const { id } = (await (await created).json()) as { id: string };

  await runFeedIngest(fx, "file");
  const [record] = await fx.rows("items");
  await page.goto(`/items/${record!.id}`);
  const image = ui(page, "item.detail.screenshot");
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  const stored = await page.request.get(`/api/uploads/${id}`);
  expect(stored.status()).toBe(200);
  expect(sha256(await stored.body())).toBe(sha256(png));

  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/uploads") posts.push(request.url());
  });
  await page.goto("/feed");
  await chooseFile(page, ui(page, "feed.form.file"), "big.png", makePng(21 * 1024 * 1024));
  await expect(ui(page, "feed.form.tooLarge")).toBeVisible();
  expect(posts).toHaveLength(0);
});

test("library:export-roundtrip 导出全部为 zip", async ({ page, fx }) => {
  const { items, claims, rows } = corpus(["导出资料甲", "导出资料乙", "导出资料丙"]);
  await fx.seed({ rows: { ...rows, snapshots: [{ id: crypto.randomUUID(), item_id: items[0]!.id, random_bytes: 5_000_000 }] } });
  await fx.login();
  await page.goto("/export");
  const download = page.waitForEvent("download");
  await ui(page, "export.page.all").click();
  const file = await (await download).path();
  const zip = readFileSync(file);
  expect(zip.length).toBeGreaterThan(4_500_000);
  const files = readZip(zip);
  const names = [...files.keys()];
  expect(names.filter((name) => name.endsWith(".md"))).toHaveLength(3);
  const allName = names.find((name) => name.endsWith("all.json"));
  expect(allName).toBeDefined();
  const records = JSON.parse(files.get(allName!)!.toString("utf8")) as Row[];
  expect(records).toHaveLength(3);
  for (const [position, record] of items.entries()) {
    const exported = records.find((row) => row.url === record.url);
    expect(exported).toMatchObject({ title: record.title, source: expect.any(String), collectedAt: expect.any(String), claims: expect.any(Array) });
    expect(JSON.stringify(exported!.claims)).toContain(String(claims[position]!.text));
  }
});

test("library:index-request 索引请求可检索、幂等、空内容不建段落", async ({ page, fx }) => {
  const note = unique("note");
  const empty = unique("empty");
  const text = `示例日志 run-${unique("idx")}`;
  const request = (sourceId: string, content: string): Row => ({ id: crypto.randomUUID(), source_kind: "note", source_id: sourceId, version: 1, text: content, private: true });
  await fx.seed({ rows: { index_requests: [request(note, text)] } });
  await index(fx);
  await fx.login();
  await search(page, text);
  const result = main(page).getByRole("article").filter({ hasText: text });
  await expect(result).toContainText(label("search.result.noteTag"));
  await expect(result.locator(`a[href*="${note}"]`).first()).toBeVisible();

  const chunks = (await fx.rows("chunks")).length;
  expect(chunks).toBeGreaterThan(0);
  await fx.seed({ rows: { index_requests: [request(note, text), request(empty, "")] } });
  await index(fx);
  expect(await fx.rows("chunks")).toHaveLength(chunks);
  const skipped = (await fx.rows("index_requests")).find((row) => row.source_id === empty);
  expect(String(skipped?.reason)).toContain("无内容");
});

test("library:correction-badge 资料页和回答显示已更正", async ({ page, fx }) => {
  const { items, claims, rows } = corpus(["被更正的示例问题资料"]);
  const [record] = items;
  await fx.seed({
    rows: {
      ...rows,
      claims: claims.map((statement) => ({ ...statement, status: "wrong" })),
      corrections: [{ id: crypto.randomUUID(), claim_id: claims[0]!.id, reason: "示例更正", item_ids: [record!.id] }],
    },
    mocks: { claude: { "library.ask": { default: { output: { answer: "示例回答 [1]", citations: [{ n: 1, itemId: record!.id, quote: String(record!.title) }] } } } } },
  });
  await index(fx);
  await fx.login();
  await page.goto(`/items/${record!.id}`);
  await expect(main(page)).toContainText(label("item.detail.corrected"));
  await page.goto("/");
  const box = ask(page);
  await box.fill("示例问题是什么？");
  await box.submit();
  await expect(main(page)).toContainText("示例回答");
  await expect(main(page)).toContainText(label("item.detail.corrected"));
});

test("library:rerank-degrade 重排不可用仍返回结果", async ({ page, fx }) => {
  const { items, rows } = corpus(["重排示例资料甲", "重排示例资料乙"]);
  await fx.seed({ rows, mocks: { http: [{ url: "api.voyageai.com/v1/rerank", replies: [{ status: 410, json: { detail: "gone" } }] }] } });
  await index(fx);
  await fx.login();
  await search(page, "重排示例资料");
  for (const record of items) await expect(main(page).getByRole("article").filter({ hasText: String(record.title) })).toBeVisible();
  await expect(ui(page, "search.result.rerankDown")).toHaveCount(1);
});

test("library:private-embed-gate 闸门打开前私有资料不做向量", async ({ page, fx }) => {
  const subject = topic(unique("私有课题"));
  const secret = item(unique("内部示例资料"), { state: "stored", visibility: "private" });
  const open = item(unique("公开示例资料"), { state: "stored" });
  await fx.seed({ rows: { topics: [subject], items: [secret, open], item_topics: [itemTopic(secret.id, subject.id), itemTopic(open.id, subject.id)] } });
  const embedded = async (itemId: string) => {
    const chunks = (await fx.rows("chunks")).filter((row) => row.source_id === itemId);
    expect(chunks.length).toBeGreaterThan(0);
    return chunks.map((row) => row.has_embedding);
  };
  await index(fx);
  expect(await embedded(secret.id)).not.toContain(true);
  expect(await embedded(open.id)).not.toContain(false);

  await fx.seed({ gates: { voyage_training_off: true } });
  await index(fx);
  expect(await embedded(secret.id)).not.toContain(false);

  await fx.login();
  await page.goto(`/items/${secret.id}`);
  await expect(ui(page, "item.detail.private")).toBeVisible();
  await page.goto(`/items/${open.id}`);
  await expect(main(page)).toContainText(String(open.title));
  await expect(ui(main(page), "item.detail.private")).toHaveCount(0);
});
