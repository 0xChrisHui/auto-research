import { randomUUID } from "node:crypto";
import { bounds, topic, unique } from "../support/data";
import type { Fx, HttpRule, Row } from "../support/fixtures";
import { expect, skipUnlessDelivered, test } from "../support/test";
import { label, ui } from "../support/ui";

// collect 板块锁定用例。约定：
// - 来源渠道的适配器 ID：exa、brave、sample；网页、搜索、正文抽取请求都能被夹具 mocks.http 按地址子串改写。
// - 资料的 body_source 取 jina、readability、link_only 等；投喂状态取 done、rejected、link_only。
skipUnlessDelivered("collect");

const post = (path: string) => `https://example.com/${path}`;
const exaResults = (urls: string[]) => ({
  json: { requestId: "req-1", results: urls.map((url, index) => ({ title: `合成标题 ${index + 1}`, url })), costDollars: { total: 0.005 } },
});
const braveResults = (urls: string[], more = false, extra: Row = {}) => ({
  json: {
    type: "search",
    query: { original: "示例", more_results_available: more },
    web: { type: "search", results: urls.map((url, index) => ({ title: `合成标题 ${index + 1}`, url, ...extra })) },
  },
});
const jinaOk: HttpRule = {
  url: "r.jina.ai/",
  replies: [{ json: { code: 200, status: 20000, data: { title: "合成标题", url: "https://example.com/a", content: "合成正文内容" } } }],
};
const channels = (...adapters: string[]) => bounds(adapters.map((adapter) => ({ adapter, share: 1 / adapters.length })));
const runReasons = async (fx: Fx) => (await fx.rows("runs")).map((run) => String(run.reason ?? ""));
const feedLink = (url: string): Row => ({ id: randomUUID(), kind: "link", url, status: "queued" });

test("collect:dedupe-merge 两个来源的同一篇合并成一条", async ({ fx }) => {
  const id = unique("dedupe");
  await fx.seed({
    rows: { topics: [topic(unique("去重课题"), { bounds: channels("exa", "brave") })] },
    mocks: {
      http: [
        { url: "api.exa.ai", replies: [exaResults([post(`${id}?utm_source=x`)])] },
        { url: "api.search.brave.com", replies: [braveResults([post(`${id}/`)])] },
        jinaOk,
      ],
    },
  });
  await fx.runJobs(["collect.tick"]);
  expect((await fx.inspect("items")).count).toBe(1);
  expect((await fx.inspect("item_origins")).count).toBe(2);
  expect((await runReasons(fx)).some((reason) => reason.includes("新增 1，合并 1"))).toBe(true);
});

test("collect:resume-checkpoint 中断后从检查点继续", async ({ fx }) => {
  const id = unique("page");
  const page = (n: number) => braveResults([post(`${id}-${n}a`), post(`${id}-${n}b`)], n < 3);
  const failure = { status: 500, json: { type: "ErrorResponse" } };
  await fx.seed({
    rows: { topics: [topic(unique("续采课题"), { bounds: channels("brave") })] },
    mocks: { http: [{ url: "api.search.brave.com", replies: [page(1), page(2), failure, failure, failure, failure] }, jinaOk] },
  });
  await fx.runJobs(["collect.tick"]);
  expect((await runReasons(fx)).some((reason) => reason.includes("中断，已存检查点（第 2 页）"))).toBe(true);

  await fx.seed({ mocks: { http: [{ url: "api.search.brave.com", replies: [page(3)] }, jinaOk] } });
  await fx.clock(new Date(Date.now() + 2 * 86_400_000));
  await fx.runJobs(["collect.tick"]);
  expect((await fx.inspect("items")).count).toBe(6);
  const calls = (await fx.adapterCalls()).filter((call) => call.service === "brave");
  expect(calls.filter((call) => call.url?.includes("offset=0") || !call.url?.includes("offset="))).toHaveLength(1);
  const spent = (await fx.rows("budget_ledger")).filter((row) => row.service === "brave" && Number(row.settled_micro) > 0);
  expect(spent).toHaveLength(3);
});

test("collect:fetch-request 投喂链接逐级降级且不重复处理", async ({ fx }) => {
  const id = unique("feed");
  const ok = post(`${id}-ok`);
  const fallback = post(`${id}-jina422`);
  const broken = post(`${id}-broken`);
  const article = "<html><head><title>本地抽取文章</title></head><body><article><h1>本地抽取文章</h1><p>这是一段足够长的合成正文，用来验证本地抽取可以工作。这是第二句。</p></article></body></html>";
  await fx.seed({
    rows: { fetch_requests: [feedLink(ok), feedLink(fallback), feedLink(broken)] },
    mocks: {
      http: [
        { url: `r.jina.ai/${fallback}`, replies: [{ status: 422, json: { code: 422, status: 42206 } }] },
        { url: `r.jina.ai/${broken}`, replies: [{ status: 422, json: { code: 422, status: 42206 } }] },
        { url: "r.jina.ai/", replies: jinaOk.replies },
        { url: fallback, replies: [{ status: 200, text: article, headers: { "content-type": "text/html; charset=utf-8" } }] },
        { url: broken, replies: [{ status: 500, text: "error" }] },
      ],
    },
  });
  await Promise.all([fx.runJobs(["collect.ingest"]), fx.runJobs(["collect.ingest"])]);

  const items = await fx.rows("items");
  expect(items).toHaveLength(3);
  const byUrl = (url: string) => items.find((row) => row.url === url);
  expect(byUrl(ok)?.body_source).toBe("jina");
  expect(byUrl(fallback)?.body_source).toBe("readability");
  expect(byUrl(broken)?.body_source).toBe("link_only");
  expect((await fx.inspect("snapshots")).count).toBe(2);
  expect((await runReasons(fx)).some((reason) => reason.includes("Jina 失败，已用本地抽取"))).toBe(true);
});

test("collect:source-failure-isolated 一个来源限速不影响另一个", async ({ fx }) => {
  const id = unique("isolated");
  await fx.seed({
    rows: { topics: [topic(unique("隔离课题"), { bounds: channels("exa", "brave") })] },
    mocks: {
      http: [
        { url: "api.exa.ai", replies: [{ status: 429, json: { requestId: "req-2", error: "rate", tag: "RATE_LIMIT_EXCEEDED" } }] },
        { url: "api.search.brave.com", replies: [braveResults([post(id)])] },
        jinaOk,
      ],
    },
  });
  await fx.runJobs(["collect.tick"]);
  expect((await runReasons(fx)).some((reason) => reason.includes("限速，已重试 3 次，本轮跳过"))).toBe(true);
  expect((await fx.inspect("items")).count).toBe(1);
});

test("collect:search-quota 搜索额度用完时暂停并提醒一次", async ({ page, fx }) => {
  await fx.seed({
    rows: { topics: [topic(unique("额度课题"), { bounds: channels("exa", "sample") })] },
    mocks: { http: [{ url: "api.exa.ai", replies: [{ status: 402, json: { requestId: "req-3", error: "no credits", tag: "NO_MORE_CREDITS" } }] }] },
  });
  await fx.runJobs(["collect.tick"]);
  expect((await fx.inspect("items")).count).toBeGreaterThan(0);
  expect((await fx.inspect("alerts")).count).toBe(1);
  await fx.clock(new Date(Date.now() + 2 * 86_400_000));
  await fx.runJobs(["collect.tick"]);
  expect((await fx.inspect("alerts")).count).toBe(1);
  expect((await fx.adapterCalls()).filter((call) => call.service === "exa")).toHaveLength(1);

  await fx.login();
  await page.goto("/status");
  await expect(ui(page, "status.page.capabilities")).toContainText(label("status.capability.exaPaused"));
});

test("collect:brave-url-only 不保存 Brave 的摘要文字", async ({ fx }) => {
  const id = unique("brave");
  const snippet = `BRAVE-SNIPPET-${id}`;
  await fx.seed({
    rows: { topics: [topic(unique("摘要课题"), { bounds: channels("brave") })] },
    mocks: {
      http: [
        { url: "api.search.brave.com", replies: [braveResults([post(id)], false, { description: snippet, extra_snippets: [snippet] })] },
        jinaOk,
      ],
    },
  });
  await fx.runJobs(["collect.tick"]);
  const items = await fx.rows("items");
  expect(items).toHaveLength(1);
  expect(items[0]?.body_source).toBe("jina");
  expect(items[0]?.summary_source).not.toBe("brave");
  expect(JSON.stringify(items)).not.toContain(snippet);
});

test("collect:plan-effective 运行版本里份额为 0 的渠道被跳过", async ({ fx }) => {
  const subject = topic(unique("份额课题"), { bounds: channels("exa", "sample") });
  await fx.seed({
    rows: {
      topics: [subject],
      strategy_runtime: [
        { id: randomUUID(), topic_id: subject.id, version: 1, active: true, content: { channels: [{ adapter: "exa", share: 0 }, { adapter: "sample", share: 1 }] } },
      ],
    },
  });
  await fx.runJobs(["collect.tick"]);
  expect((await runReasons(fx)).some((reason) => /份额为 0，跳过/.test(reason))).toBe(true);
  expect((await fx.adapterCalls()).filter((call) => call.service === "exa")).toHaveLength(0);
});

test("collect:url-admission 跳转和解析到私网的链接被拒绝", async ({ fx }) => {
  const id = unique("admit");
  const redirecting = `https://redirect.example.test/${id}`;
  const privateHost = `https://private.example.test/${id}`;
  const fine = post(`${id}-fine`);
  await fx.seed({
    rows: { fetch_requests: [feedLink(redirecting), feedLink(privateHost), feedLink(fine)] },
    mocks: {
      dns: { "private.example.test": ["10.0.0.5"] },
      http: [{ url: redirecting, replies: [{ status: 302, headers: { location: "http://10.0.0.5/" } }] }, jinaOk],
    },
  });
  await fx.runJobs(["collect.ingest"]);
  const requests = await fx.rows("fetch_requests");
  const status = (url: string) => requests.find((row) => row.url === url)?.status;
  expect(status(redirecting)).toBe("rejected");
  expect(status(privateHost)).toBe("rejected");
  expect(status(fine)).toBe("done");
  expect((await runReasons(fx)).filter((reason) => reason.includes("地址不允许：私网"))).toHaveLength(2);
  expect((await fx.adapterCalls()).some((call) => call.url?.includes("10.0.0.5") || call.url?.includes("private.example.test"))).toBe(false);
  expect((await fx.rows("items")).map((row) => row.url)).toEqual([fine]);
});
