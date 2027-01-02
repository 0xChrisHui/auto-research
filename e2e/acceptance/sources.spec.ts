import { entry } from "../support/actions";
import { bounds, topic, unique } from "../support/data";
import type { HttpRule } from "../support/fixtures";
import { expect, skipUnlessDelivered, test } from "../support/test";
import { label, main, ui } from "../support/ui";

// sources 板块锁定用例。约定：
// - 适配器 ID：github、hacker-news、arxiv、openalex、semantic-scholar、hugging-face、wayback；
//   能力开关里的显示名依次为 GitHub、Hacker News、arXiv、OpenAlex、Semantic Scholar、Hugging Face、Wayback。
// - 渠道参数：queries 为检索词数组；wayback 用 urls。所有请求走可改写的出站通道。
skipUnlessDelivered("sources");

const SOURCES: [string, string][] = [
  ["github", "GitHub"],
  ["hacker-news", "Hacker News"],
  ["arxiv", "arXiv"],
  ["openalex", "OpenAlex"],
  ["semantic-scholar", "Semantic Scholar"],
  ["hugging-face", "Hugging Face"],
  ["wayback", "Wayback"],
];

const atom = (entries: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>ArXiv Query</title>${entries}</feed>`;
const arxivEntry = (id: string) =>
  `<entry><id>http://arxiv.org/abs/2601.00001v1</id><title>合成论文 ${id}</title><summary>合成摘要</summary><published>2026-12-01T00:00:00Z</published><author><name>示例作者</name></author><link href="http://arxiv.org/abs/2601.00001v1" rel="alternate" type="text/html"/></entry>`;

const replies = (id: string): HttpRule[] => [
  {
    url: "api.github.com/",
    replies: [{ json: { total_count: 1, incomplete_results: false, items: [{ id: 1, full_name: `example/${id}`, html_url: `https://github.com/example/${id}`, description: "合成仓库", created_at: "2026-12-01T00:00:00Z", stargazers_count: 5 }] } }],
  },
  {
    url: "hn.algolia.com/",
    replies: [{ json: { hits: [{ objectID: "1001", title: `合成帖子 ${id}`, url: `https://example.com/${id}-hn`, author: "example", created_at_i: 1_796_000_000, points: 10 }], nbPages: 1 } }],
  },
  { url: "export.arxiv.org/", replies: [{ text: atom(arxivEntry(id)), headers: { "content-type": "application/atom+xml" } }] },
  {
    url: "api.openalex.org/",
    replies: [{ json: { meta: { count: 1, next_cursor: null }, results: [{ id: "https://openalex.org/W1", title: `合成著作 ${id}`, display_name: `合成著作 ${id}`, publication_date: "2026-12-01", primary_location: { landing_page_url: `https://example.com/${id}-oa` }, authorships: [] }] } }],
  },
  {
    url: "api.semanticscholar.org/",
    replies: [{ json: { total: 1, offset: 0, data: [{ paperId: "p1", title: `合成论文条目 ${id}`, url: `https://example.com/${id}-s2`, authors: [], publicationDate: "2026-12-01" }] } }],
  },
  {
    url: "huggingface.co/api/",
    replies: [{ json: [{ _id: "1", id: `example/${id}`, modelId: `example/${id}`, likes: 1, downloads: 1, private: false, createdAt: "2026-12-01T00:00:00.000Z", lastModified: "2026-12-01T00:00:00.000Z" }] }],
  },
  {
    url: "web.archive.org/cdx",
    replies: [{ json: [["urlkey", "timestamp", "original", "mimetype", "statuscode", "digest", "length"], ["com,example)/wayback", "20261101000000", `https://example.com/${id}-wayback`, "text/html", "200", "AAAA", "100"]] }],
  },
];

const sourceTopic = (ids: string[], id: string) =>
  topic(unique("来源课题"), {
    bounds: bounds(ids.map((adapter) => ({ adapter, share: 1 / ids.length, params: { queries: [id], urls: [`https://example.com/${id}-wayback`] } }))),
  });

test("sources:adapters-registered 七个来源登记并用模拟跑出资料", async ({ page, fx }) => {
  const id = unique("src");
  await fx.seed({ rows: { topics: [sourceTopic(SOURCES.map(([adapter]) => adapter), id)] }, mocks: { http: replies(id) } });
  await fx.login();
  await page.goto("/status");
  const capabilities = ui(page, "status.page.capabilities");
  for (const [, name] of SOURCES) await expect(entry(capabilities, name)).toContainText(label("status.capability.mock"));

  await fx.runJobs(["collect.tick"]);
  const origins = await fx.rows("item_origins");
  for (const [adapter] of SOURCES) expect(origins.some((row) => row.adapter === adapter), adapter).toBe(true);
});

test("sources:arxiv-error-entry arXiv 报错条目不入库", async ({ fx }) => {
  const error = '<entry><id>http://arxiv.org/api/errors#incorrect_id_format</id><title>Error</title><summary>incorrect id format for 1234</summary></entry>';
  await fx.seed({
    rows: { topics: [sourceTopic(["arxiv"], unique("arxiv"))] },
    mocks: { http: [{ url: "export.arxiv.org/", replies: [{ text: atom(error), headers: { "content-type": "application/atom+xml" } }] }] },
  });
  await fx.runJobs(["collect.tick"]);
  expect((await fx.inspect("items")).count).toBe(0);
  expect((await fx.rows("runs")).some((run) => String(run.reason).includes("arXiv 返回错误：incorrect id format for 1234"))).toBe(true);
});

test("sources:one-fails-others-run 一个来源出错其余照常", async ({ fx }) => {
  const id = unique("fail");
  const rules = replies(id).map((rule) => (rule.url === "hn.algolia.com/" ? { url: rule.url, replies: [{ status: 503, text: "unavailable" }] } : rule));
  await fx.seed({ rows: { topics: [sourceTopic(SOURCES.map(([adapter]) => adapter), id)] }, mocks: { http: rules } });
  await fx.runJobs(["collect.tick"]);
  const adapters = new Set((await fx.rows("item_origins")).map((row) => row.adapter));
  expect(adapters.has("hacker-news")).toBe(false);
  for (const [adapter] of SOURCES.filter(([adapter]) => adapter !== "hacker-news")) expect(adapters.has(adapter), adapter).toBe(true);
});

test("sources:people-evidence 圈内人物每条都要有出处", async ({ page, fx }) => {
  const name = unique("示例人物");
  await fx.login();
  await page.goto("/people");
  await ui(page, "people.list.add").click();
  await ui(page, "people.form.name").fill(name);
  await ui(page, "people.form.role").fill("示例研究员");
  await ui(page, "people.form.save").click();
  await expect(ui(page, "people.form.evidenceRequired").first()).toBeVisible();
  expect((await fx.inspect("people")).count).toBe(0);

  await ui(page, "people.form.evidence").fill("https://example.com/profile");
  await ui(page, "people.form.save").click();
  await expect(entry(main(page), name)).toBeVisible();
  expect((await fx.inspect("people")).count).toBe(1);
});
