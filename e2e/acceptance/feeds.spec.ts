import { randomUUID } from "node:crypto";
import { entry } from "../support/actions";
import { bounds, topic, unique } from "../support/data";
import type { Fx, HttpReply, HttpRule, Row } from "../support/fixtures";
import { expect, skipUnlessDelivered, test } from "../support/test";
import { label, ui } from "../support/ui";

// feeds 板块锁定用例。约定：
// - 适配器 ID：rss（params.feeds 地址数组）、youtube（params.channels 频道 ID 数组）、x（params.handles）、bluesky（params.actors、params.keywords）。
// - 视频时长读订阅条目里的 media:content duration（没有时可按 countTokens 估）。
// - 资料的 intake_note 写处理说明（"只收标题和简介""今日视频额度已满，只收标题和简介"）。
skipUnlessDelivered("feeds");

const NOW = new Date("2027-01-15T02:00:00.000Z");
const rss = (items: string) => `<?xml version="1.0"?><rss version="2.0"><channel><title>示例订阅</title><link>https://example.com/</link><description>示例</description>${items}</channel></rss>`;
const rssItem = (title: string, link: string, extra = "") => `<item><title>${title}</title><link>${link}</link><description>合成内容</description>${extra}</item>`;
const atomFeed = (entries: string) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/"><title>示例</title>${entries}</feed>`;
const video = (id: string, seconds: number) =>
  `<entry><yt:videoId>${id}</yt:videoId><title>示例视频 ${id}</title><link rel="alternate" href="https://www.youtube.com/watch?v=${id}"/><published>2027-01-14T00:00:00+00:00</published><media:group><media:content url="https://www.youtube.com/v/${id}" duration="${seconds}"/><media:description>示例简介</media:description></media:group></entry>`;
const xml = (text: string): HttpReply => ({ text, headers: { "content-type": "application/xml; charset=utf-8" } });
const geminiOk = (summary: string): HttpReply => ({
  json: {
    candidates: [{ content: { role: "model", parts: [{ text: summary }] }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, totalTokenCount: 1100 },
  },
});
const gemini429: HttpReply = { status: 429, json: { error: { code: 429, message: "合成", status: "RESOURCE_EXHAUSTED" } } };
const countTokens: HttpRule = { url: ":countTokens", replies: [{ json: { totalTokens: 360_000 } }] };
const youtubeTopic = (channel: string) =>
  topic(unique("视频课题"), { bounds: bounds([{ adapter: "youtube", share: 1, params: { channels: [channel] } }]) });
const geminiCalls = async (fx: Fx) => (await fx.adapterCalls()).filter((call) => call.service === "gemini" && call.operation === "generateContent").length;

test("feeds:rss-atom RSS 和 Atom 入库去重并标注日期", async ({ fx }) => {
  const id = unique("rss");
  const link = (n: string) => `https://example.com/${id}-${n}`;
  const dated = "<pubDate>Thu, 14 Jan 2027 00:00:00 GMT</pubDate>";
  await fx.seed({
    rows: { topics: [topic(unique("订阅课题"), { bounds: bounds([{ adapter: "rss", share: 1, params: { feeds: ["https://feeds.example.test/rss.xml", "https://feeds.example.test/atom.xml"] } }]) })] },
    mocks: {
      http: [
        { url: "feeds.example.test/rss.xml", replies: [xml(rss(rssItem("甲", link("a"), `<guid>${link("a")}</guid>${dated}`) + rssItem("乙", link("b"))))] },
        {
          url: "feeds.example.test/atom.xml",
          replies: [xml(atomFeed(`<entry><id>${link("c")}</id><title>丙</title><link href="${link("c")}"/><updated>2027-01-14T00:00:00Z</updated></entry><entry><id>${link("a")}</id><title>甲</title><link href="${link("a")}"/><updated>2027-01-14T00:00:00Z</updated></entry>`))],
        },
      ],
    },
  });
  await fx.runJobs(["collect.tick"]);
  await fx.clock(new Date(Date.now() + 2 * 86_400_000));
  await fx.runJobs(["collect.tick"]);
  const items = await fx.rows("items");
  expect(items.map((row) => row.url).sort()).toEqual([link("a"), link("b"), link("c")]);
  expect(items.find((row) => row.url === link("b"))?.date_uncertain).toBe(true);
});

test("feeds:youtube-gemini 视频读不了时只收标题和简介，下一轮补读", async ({ fx }) => {
  const channel = unique("UC");
  const first = unique("vid1");
  const second = unique("vid2");
  await fx.clock(NOW);
  await fx.seed({
    rows: { topics: [youtubeTopic(channel)] },
    mocks: {
      http: [
        { url: "youtube.com/feeds/videos.xml", replies: [xml(atomFeed(video(first, 600) + video(second, 600)))] },
        countTokens,
        { url: ":generateContent", replies: [geminiOk("视频内容摘要：示例一"), gemini429] },
      ],
    },
  });
  await fx.runJobs(["collect.tick"]);
  const byVideo = async (id: string) => (await fx.rows("items")).find((row) => String(row.url).includes(id));
  expect(String((await byVideo(first))?.summary)).toContain("视频内容摘要");
  expect(String((await byVideo(second))?.intake_note)).toContain("只收标题和简介");

  await fx.seed({ mocks: { http: [{ url: ":generateContent", replies: [geminiOk("视频内容摘要：示例二")] }] } });
  await fx.clock(new Date(NOW.getTime() + 2 * 86_400_000));
  await fx.runJobs(["collect.tick"]);
  expect(String((await byVideo(second))?.summary)).toContain("示例二");
});

test("feeds:video-daily-cap 每天最多送 7 小时视频", async ({ fx }) => {
  const channel = unique("UC");
  const videos = Array.from({ length: 8 }, (_, index) => unique(`hour${index}`));
  await fx.clock(NOW);
  await fx.seed({
    rows: { topics: [youtubeTopic(channel)] },
    mocks: {
      http: [
        { url: "youtube.com/feeds/videos.xml", replies: [xml(atomFeed(videos.map((id) => video(id, 3600)).join("")))] },
        countTokens,
        { url: ":generateContent", replies: [geminiOk("视频内容摘要")] },
      ],
    },
  });
  await fx.runJobs(["collect.tick"]);
  expect(await geminiCalls(fx)).toBe(7);
  const held = (await fx.rows("items")).filter((row) => String(row.intake_note).includes("今日视频额度已满"));
  expect(held).toHaveLength(1);

  await fx.clock(new Date(NOW.getTime() + 2 * 86_400_000));
  await fx.runJobs(["collect.tick"]);
  expect(await geminiCalls(fx)).toBe(8);
});

test("feeds:x-gate X 要先过小额实测，花费到顶即停", async ({ page, newRun }) => {
  const status = "https://x.com/example/status/1800000000000000001";
  const answer = (ticks: number): HttpReply => ({
    json: {
      id: "resp-1",
      output: [
        {
          type: "message",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: `合成内容 [[1]](${status})`,
              annotations: [
                { type: "url_citation", url: status, title: "1", start_index: 0, end_index: 4 },
                { type: "url_citation", url: "https://x.com/example", title: "2", start_index: 0, end_index: 4 },
              ],
            },
          ],
        },
      ],
      usage: { input_tokens: 100, output_tokens: 50, cost_in_usd_ticks: ticks },
    },
  });
  const xTopic = () => topic("AI 数字分身", { bounds: bounds([{ adapter: "x", share: 1, params: { handles: ["example"] } }]) });
  const xCalls = async (fx: Fx) => (await fx.adapterCalls()).filter((call) => call.service === "xai").length;
  const spent = (micro: number): Row => ({ id: randomUUID(), service: "xai", kind: "api", period: "2027-01", settled_micro: micro, state: "settled" });

  const closed = newRun("closed");
  await closed.clock(NOW);
  await closed.seed({ rows: { topics: [xTopic()] }, mocks: { http: [{ url: "api.x.ai/", replies: [answer(1_000_000_000)] }] } });
  await closed.login();
  await page.goto("/status");
  await expect(ui(page, "status.page.capabilities")).toContainText(label("status.capability.xOff"));
  await closed.runJobs(["collect.tick"]);
  expect(await xCalls(closed)).toBe(0);

  await closed.seed({ gates: { x_smoke_passed: true } });
  await closed.clock(new Date(NOW.getTime() + 2 * 86_400_000));
  await closed.runJobs(["collect.tick"]);
  expect(await xCalls(closed)).toBe(1);
  const urls = (await closed.rows("items")).map((row) => row.url);
  expect(urls).toContain(status);
  expect(urls).not.toContain("https://x.com/example");

  const capped = newRun("capped");
  await capped.clock(NOW);
  await capped.seed({
    rows: { topics: [xTopic()], budget_ledger: [spent(14_900_000)] },
    gates: { x_smoke_passed: true },
    reserveEstimate: { xai: 200_000 },
    mocks: { http: [{ url: "api.x.ai/", replies: [answer(1_000_000_000)] }] },
  });
  await capped.runJobs(["collect.tick"]);
  expect(await xCalls(capped)).toBe(0);
  await capped.login();
  await page.goto("/status");
  await expect(ui(page, "status.page.alerts")).toContainText(label("status.alerts.xCap"));

  const edge = newRun("edge");
  await edge.clock(NOW);
  await edge.seed({
    rows: { topics: [xTopic()], budget_ledger: [spent(14_900_000)] },
    gates: { x_smoke_passed: true },
    reserveEstimate: { xai: 100_000 },
    mocks: { http: [{ url: "api.x.ai/", replies: [answer(1_000_000_000)] }] },
  });
  await edge.runJobs(["collect.tick"]);
  expect(await xCalls(edge)).toBe(1);
  await edge.clock(new Date(NOW.getTime() + 2 * 86_400_000));
  await edge.runJobs(["collect.tick"]);
  expect(await xCalls(edge)).toBe(1);
});

test("feeds:bluesky-author 关键词搜索要登录时关闭，作者动态照收", async ({ page, fx }) => {
  const did = "did:plc:exampleauthor";
  await fx.seed({
    rows: { topics: [topic(unique("蓝天课题"), { bounds: bounds([{ adapter: "bluesky", share: 1, params: { actors: [did], keywords: ["design"] } }]) })] },
    mocks: {
      http: [
        {
          url: "app.bsky.feed.getAuthorFeed",
          replies: [{ json: { feed: [{ post: { uri: `at://${did}/app.bsky.feed.post/3kexample`, cid: "cid1", author: { did, handle: "example.test" }, record: { $type: "app.bsky.feed.post", text: "合成帖子", createdAt: "2027-01-14T00:00:00Z" }, indexedAt: "2027-01-14T00:00:00Z" } }] } }],
        },
        { url: "app.bsky.feed.searchPosts", replies: [{ status: 401, json: { error: "AuthMissing", message: "合成" } }] },
      ],
    },
  });
  await fx.runJobs(["collect.tick"]);
  expect((await fx.rows("items")).map((row) => row.url)).toContain(`https://bsky.app/profile/${did}/post/3kexample`);
  await fx.login();
  await page.goto("/status");
  const capabilities = ui(page, "status.page.capabilities");
  await expect(entry(capabilities, label("status.capability.blueskySearchOff"))).toBeVisible();
});
