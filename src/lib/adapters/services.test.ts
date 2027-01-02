// 向量、搜索、正文、视频、X、实验模型的外部契约，用 src/lib/adapters/samples 的合成样例。
// 邮件（RS）在 alerts 的测试里，Claude 在 claude 的测试里。
import { describe, expect, it } from "vitest";
import { geminiVideoTokens, metaCostMicro, SERVICE_MONTHLY_CAPS, voyageCostMicro, xaiCostMicro } from "../budget/prices.ts";
import { checkValues, voyageConfigProblem } from "../env/check.ts";
import { offlineDeps, replyOf, sample } from "../testing/samples.ts";
import { brave } from "./brave.ts";
import { exa } from "./exa.ts";
import { gemini, GEMINI_MODEL } from "./gemini.ts";
import { jina } from "./jina.ts";
import { meta, META_MODEL } from "./meta.ts";
import { openAlexCostMicro } from "./openalex.ts";
import { jsonResponse, textResponse } from "./transport.ts";
import { EMBED_DIMENSIONS, EMBED_MODEL, voyage } from "./voyage.ts";
import { xai } from "./xai.ts";

const input = (service: string, name: string) => sample(service, name).input;
const reply = (service: string, name: string) => replyOf(input(service, name));
const vector = (index: number) => ({ object: "embedding", embedding: Array.from({ length: EMBED_DIMENSIONS }, () => 0.01), index });
const embedded = (usage?: unknown) => jsonResponse({ object: "list", data: [vector(0)], model: EMBED_MODEL, ...(usage ? { usage } : {}) });
const post = "https://x.com/example/status/1";
const xAnswer = (usage: unknown) =>
  textResponse(
    JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: "合成", annotations: [{ url: post }] }] }] }).replace(
      /}$/,
      `,"usage":${typeof usage === "string" ? usage : JSON.stringify(usage)}}\n`,
    ),
  );
const video = { url: "https://www.youtube.com/watch?v=example0001", prompt: "概括" };

describe("Voyage", () => {
  it("VO-01 入口和 key 前缀不配套就拒绝", () => {
    const ok = input("voyage", "vo-base-url-key-match").config as { base_url: string; key: string };
    const bad = input("voyage", "vo-key-prefix-mismatch").config as { base_url: string; key: string };
    expect(voyageConfigProblem(ok.base_url, ok.key)).toBeNull();
    expect(voyageConfigProblem(bad.base_url, bad.key)).toContain("不配套");
    const values = { VOYAGE_BASE_URL: bad.base_url, VOYAGE_API_KEY: bad.key };
    expect(checkValues(values).map((problem) => problem.name)).toContain("VOYAGE_API_KEY");
  });

  it("VO-03 带上和请求体一致的 X-Voyage-Model 头；400 不重试", async () => {
    const harness = offlineDeps([embedded({ total_tokens: 3 })]);
    await voyage(harness.deps).embed(["甲"], "document");
    expect(harness.requests[0]!.headers!["X-Voyage-Model"]).toBe(harness.body().model);
    const missing = offlineDeps([reply("voyage", "vo-header-missing-rejected")]);
    await expect(voyage(missing.deps).embed(["甲"], "document")).rejects.toMatchObject({ kind: "invalid" });
    expect(missing.requests).toHaveLength(1);
  });

  it("VO-05 用量缺了按预留结算（返回 null），有就按 total_tokens", async () => {
    const missing = await voyage(offlineDeps([embedded()]).deps).embed(["甲"], "document");
    expect(missing.totalTokens).toBeNull();
    const usage = (input("voyage", "vo-usage-snake-case").usage ?? {}) as unknown;
    expect((await voyage(offlineDeps([embedded(usage)]).deps).embed(["甲"], "document")).totalTokens).toBe(8);
  });

  it("VO-11 429 按 Retry-After 重试最多 3 次；400、422 不重试；401 停向量化", async () => {
    const limited = offlineDeps([reply("voyage", "vo-429")]);
    await expect(voyage(limited.deps).embed(["甲"], "document")).rejects.toMatchObject({ kind: "rate_limit" });
    expect(limited.requests).toHaveLength(3);
    expect(limited.waits).toEqual([2000, 2000]);
    const unlisted = offlineDeps([reply("voyage", "vo-422-unlisted")]);
    await expect(voyage(unlisted.deps).embed(["甲"], "document")).rejects.toMatchObject({ kind: "invalid" });
    expect(unlisted.requests).toHaveLength(1);
    const denied = offlineDeps([reply("voyage", "vo-401")]);
    await expect(voyage(denied.deps).embed(["甲"], "document")).rejects.toMatchObject({ kind: "auth" });
    expect(denied.refused).toEqual([["voyage", "auth"]]);
  });

  it("VO-14 免费额度不当成本 0，按标价记账", () => {
    const free = input("voyage", "vo-free-tokens-not-zero") as { model: string; tokens: number };
    expect(voyageCostMicro(free.model, free.tokens)).toBe(60_000);
  });
});

describe("xAI", () => {
  it("XS-02 只用写死的入口，不跟配置或 SDK 默认值", async () => {
    const config = input("xai", "xs-base-url-config") as { config_base_url: string };
    const harness = offlineDeps([xAnswer({ cost_in_usd_ticks: 1 })], { XAI_BASE_URL: config.config_base_url });
    await xai(harness.deps).xSearch({ prompt: "p", handles: ["@example"] });
    expect(harness.requests[0]!.url).toBe("https://api.x.ai/v1/responses");
  });

  it("XS-10 花费按回执算，不按每次调用估", async () => {
    const usage = { ...(input("xai", "xs-legacy-per-call-pricing").usage as object), input_tokens: 0, output_tokens: 0 };
    const result = await xai(offlineDeps([xAnswer(usage)]).deps).xSearch({ prompt: "p", handles: ["example"] });
    // 44 条帖子、3 个账号，和调用了 2 次无关。
    expect(result.costMicro).toBe(44 * 5_000 + 3 * 10_000);
  });

  it("XS-11 优先按 tick（大整数）结算；没有就自算；都缺按预留、停 X", async () => {
    const run = async (usage: unknown) => {
      const harness = offlineDeps([xAnswer(usage)]);
      return { result: await xai(harness.deps).xSearch({ prompt: "p", handles: ["example"] }), refused: harness.refused };
    };
    expect((await run(input("xai", "xs-cost-ticks").usage)).result.costMicro).toBe(250_000);
    const large = input("xai", "xs-cost-ticks-large") as { usage_raw_json: string };
    expect((await run(large.usage_raw_json)).result.costMicro).toBe(1_234_567_890_124);
    const own = await run(input("xai", "xs-cost-ticks-null").usage);
    expect(own.result.costMicro).toBe(xaiCostMicro({ posts: 10, users: 0, inputTokens: 3000, cachedTokens: 0, outputTokens: 500 }));
    const missing = await run(input("xai", "xs-cost-all-missing").usage);
    expect(missing.result.costMicro).toBeNull();
    expect(missing.refused).toEqual([["xai", "unbilled"]]);
  });

  it("XS-12 429 有 retry-after 就重试；401 停 X；错误体两种写法都按状态码认", async () => {
    const limited = offlineDeps([reply("xai", "xs-error-object")]);
    await expect(xai(limited.deps).xSearch({ prompt: "p", handles: [] })).rejects.toMatchObject({ kind: "rate_limit" });
    expect(limited.requests).toHaveLength(3);
    expect(limited.refused).toEqual([]);
    const denied = offlineDeps([reply("xai", "xs-error-string")]);
    await expect(xai(denied.deps).xSearch({ prompt: "p", handles: [] })).rejects.toMatchObject({ kind: "auth" });
    expect(denied.refused).toEqual([["xai", "auth"]]);
  });

  it("XS-13 没有 retry-after 的拒绝按额度用完：不重试、本月停 X", async () => {
    const harness = offlineDeps([reply("xai", "xs-credits-exhausted")]);
    await expect(xai(harness.deps).xSearch({ prompt: "p", handles: [] })).rejects.toMatchObject({ kind: "quota" });
    expect(harness.requests).toHaveLength(1);
    expect(harness.refused).toEqual([["xai", "month"]]);
  });

  it("XS-14 不发 search_parameters、不用 Chat Completions；410 记接口已变并停用", async () => {
    const legacy = input("xai", "xs-search-parameters");
    const harness = offlineDeps([xAnswer({ cost_in_usd_ticks: 1 })]);
    await xai(harness.deps).xSearch({ prompt: "p", handles: ["example"] });
    expect(harness.requests[0]!.url).not.toContain("chat/completions");
    for (const key of Object.keys(legacy).filter((key) => key === "search_parameters")) expect(harness.body()).not.toHaveProperty(key);
    const gone = offlineDeps([reply("xai", "xs-410")]);
    await expect(xai(gone.deps).xSearch({ prompt: "p", handles: [] })).rejects.toThrow("接口已变");
    expect(gone.refused).toEqual([["xai", "gone"]]);
  });
});

describe("Gemini", () => {
  it("GM-01 显式传 key；两个变量都设了拒绝启动；要手机验证就停用", async () => {
    const harness = offlineDeps([jsonResponse({ candidates: [] })]);
    await gemini(harness.deps).describeVideo(video);
    expect(harness.requests[0]!.headers).toHaveProperty("x-goog-api-key");
    const problems = (name: string) => {
      const names = input("gemini", name).env_names_present as string[];
      return checkValues(Object.fromEntries(names.map((n) => [n, "example"]))).map((p) => p.name);
    };
    expect(problems("gm-two-env-vars")).toContain("GOOGLE_API_KEY");
    expect(problems("gm-one-env-var")).not.toContain("GOOGLE_API_KEY");
    const verify = offlineDeps([reply("gemini", "gm-verification-required")]);
    await expect(gemini(verify.deps).describeVideo(video)).rejects.toMatchObject({ kind: "auth" });
    expect(verify.refused).toEqual([["gemini", "precondition"]]);
  });

  it("GM-04 入口固定 v1beta；接口不支持就降级并停用", async () => {
    const harness = offlineDeps([jsonResponse({ candidates: [] })]);
    await gemini(harness.deps).describeVideo(video);
    expect(harness.requests[0]!.url).toBe(input("gemini", "gm-v1beta-url").url);
    expect(harness.requests[0]!.url).toContain(`/v1beta/models/${GEMINI_MODEL}:generateContent`);
    const unsupported = offlineDeps([reply("gemini", "gm-endpoint-unsupported")]);
    await expect(gemini(unsupported.deps).describeVideo(video)).rejects.toMatchObject({ kind: "invalid" });
    expect(unsupported.refused).toEqual([["gemini", "gone"]]);
  });

  it("GM-07 按每秒 300 token 预留", () => {
    const budget = input("gemini", "gm-reserve-300-per-sec") as { video_seconds: number };
    expect(geminiVideoTokens(budget.video_seconds)).toBe(180_000);
  });

  it("GM-08 不按每秒 263 估，仍取 300", () => {
    expect(geminiVideoTokens(Number(input("gemini", "gm-tokens-263").video_seconds))).toBe(180_000);
  });

  it("GM-09 不按每帧 70 估，仍取 300", () => {
    expect(geminiVideoTokens(Number(input("gemini", "gm-tokens-70-per-frame").video_seconds))).toBe(180_000);
  });

  it("GM-12 429 重试最多 3 次；单条视频的 402 只影响这一条；前置条件不满足就停用", async () => {
    const limited = offlineDeps([reply("gemini", "gm-429")]);
    await expect(gemini(limited.deps).describeVideo(video)).rejects.toMatchObject({ kind: "rate_limit" });
    expect(limited.requests).toHaveLength(3);
    const single = offlineDeps([reply("gemini", "gm-402")]);
    await expect(gemini(single.deps).describeVideo(video)).rejects.toMatchObject({ kind: "quota" });
    expect(single.requests).toHaveLength(1);
    expect(single.refused).toEqual([]);
    const blocked = offlineDeps([reply("gemini", "gm-failed-precondition")]);
    await expect(gemini(blocked.deps).describeVideo(video)).rejects.toMatchObject({ kind: "invalid" });
    expect(blocked.refused).toEqual([["gemini", "precondition"]]);
  });
});

describe("Meta", () => {
  const chat = (deps: Parameters<typeof meta>[0]) => meta(deps).chat({ system: "s", user: "u", maxTokens: 10 });
  const ok = () => jsonResponse({ model: META_MODEL, choices: [{ message: { content: "好" }, finish_reason: "stop" }] });

  it("MM-02 用 Chat Completions，显式 store:false", async () => {
    const harness = offlineDeps([ok()]);
    await chat(harness.deps);
    const expected = input("meta", "mm-request-store-false") as { url: string; body: { store: boolean } };
    expect(harness.requests[0]!.url).toBe(expected.url);
    expect(harness.body().store).toBe(expected.body.store);
    expect(harness.body()).toHaveProperty("store", false);
  });

  it("MM-07 缓存部分按缓存价，推理算在输出里", () => {
    const usage = input("meta", "mm-cost-calc").usage as { prompt_tokens: number; completion_tokens: number; prompt_tokens_details: { cached_tokens: number } };
    expect(metaCostMicro(usage.prompt_tokens, usage.completion_tokens, usage.prompt_tokens_details.cached_tokens)).toBe(9_140);
  });

  it("MM-08 不靠外部上限：预算闸在 10 美元硬停", () => {
    const state = input("meta", "mm-internal-stop") as { internal_cap_micro_usd: number };
    expect(SERVICE_MONTHLY_CAPS.meta).toBe(state.internal_cap_micro_usd);
  });

  it("MM-10 错误体按文本读；5xx 按 Retry-After 重试最多 3 次，其余不重试", async () => {
    const empty = offlineDeps([reply("meta", "mm-404-empty-body")]);
    await expect(chat(empty.deps)).rejects.toMatchObject({ kind: "invalid" });
    const text = offlineDeps([reply("meta", "mm-text-400")]);
    await expect(chat(text.deps)).rejects.toMatchObject({ kind: "invalid" });
    expect([empty.requests.length, text.requests.length]).toEqual([1, 1]);
    const busy = offlineDeps([reply("meta", "mm-503-retry")]);
    await expect(chat(busy.deps)).rejects.toMatchObject({ kind: "unavailable" });
    expect(busy.waits).toEqual([60_000, 60_000]);
  });

  it("MM-11 不认识的 type 按状态码和 code 处理", async () => {
    const billing = offlineDeps([reply("meta", "mm-billing-error-type")]);
    await expect(chat(billing.deps)).rejects.toMatchObject({ kind: "quota" });
    expect(billing.refused).toEqual([["meta", "month"]]);
  });
});

describe("Exa、Brave、Jina、OpenAlex", () => {
  const search = (deps: Parameters<typeof exa>[0]) => exa(deps).search({ query: "q" });

  it("EXA-01 只依赖 results；没有 costDollars 按预留结算；warnings 单独带出", async () => {
    const paid = await search(offlineDeps([reply("exa", "exa-search-with-cost")]).deps);
    expect(paid.costMicro).toBe(5_000);
    const free = await search(offlineDeps([reply("exa", "exa-search-no-cost")]).deps);
    expect(free.costMicro).toBeNull();
    expect(free.results).toHaveLength(1);
    const odd = await search(offlineDeps([reply("exa", "exa-resolved-search-type")]).deps);
    expect(odd.warnings).toEqual(["合成警告"]);
  });

  it("EXA-05 429 没有 Retry-After 指数退避最多 3 次；503 重试；403 不重试、不停服务", async () => {
    const limited = offlineDeps([reply("exa", "exa-429-no-retry-after")]);
    await expect(search(limited.deps)).rejects.toMatchObject({ kind: "rate_limit" });
    expect(limited.waits).toEqual([1000, 2000]);
    const busy = offlineDeps([reply("exa", "exa-503"), reply("exa", "exa-search-with-cost")]);
    expect((await search(busy.deps)).results).toHaveLength(1);
    const banned = offlineDeps([reply("exa", "exa-403-prohibited")]);
    await expect(search(banned.deps)).rejects.toMatchObject({ kind: "invalid" });
    expect([banned.requests.length, banned.refused.length]).toEqual([1, 0]);
  });

  it("EXA-06 402 停到下个周期；付款挑战按缺 key 处理，不做支付", async () => {
    for (const name of ["exa-402-no-credits", "exa-402-key-budget"]) {
      const harness = offlineDeps([reply("exa", name)]);
      await expect(search(harness.deps)).rejects.toMatchObject({ kind: "quota" });
      expect(harness.refused).toEqual([["exa", "month"]]);
    }
    const x402 = offlineDeps([reply("exa", "exa-402-x402")]);
    await expect(search(x402.deps)).rejects.toThrow();
    expect(x402.refused).toEqual([["exa", "auth"]]);
    expect(x402.requests).toHaveLength(1);
  });

  it("BRV-04 只重试限速（等 X-RateLimit-Reset 第一个值）；额度用完停到下个周期", async () => {
    const web = (deps: Parameters<typeof brave>[0]) => brave(deps).search({ query: "q" });
    const limited = offlineDeps([reply("brave", "brv-rate-limited")]);
    await expect(web(limited.deps)).rejects.toMatchObject({ kind: "rate_limit" });
    expect(limited.waits).toEqual([1000, 1000]);
    for (const name of ["brv-quota-limited", "brv-402"]) {
      const harness = offlineDeps([reply("brave", name)]);
      await expect(web(harness.deps)).rejects.toMatchObject({ kind: "quota" });
      expect([harness.requests.length, harness.refused]).toEqual([1, [["brave", "month"]]]);
    }
  });

  it("JNA-05 429 按 body 的 retryAfter 退避；402 停 Jina；451 只让这个网址走兜底", async () => {
    const read = (deps: Parameters<typeof jina>[0]) => jina(deps).read("https://example.com/a", 20_000);
    const limited = offlineDeps([reply("jina", "jna-429-retry-after")]);
    await expect(read(limited.deps)).rejects.toMatchObject({ kind: "rate_limit" });
    expect(limited.waits).toEqual([5000, 5000]);
    const broke = offlineDeps([reply("jina", "jna-402")]);
    await expect(read(broke.deps)).rejects.toMatchObject({ kind: "quota" });
    expect(broke.refused).toEqual([["jina", "month"]]);
    const harmful = offlineDeps([reply("jina", "jna-451")]);
    await expect(read(harmful.deps)).rejects.toMatchObject({ kind: "invalid" });
    expect([harmful.requests.length, harmful.refused.length]).toEqual([1, 0]);
  });

  it("JNA-07 每次带 X-Token-Budget；超预算的网址走兜底", async () => {
    const harness = offlineDeps([reply("jina", "jna-budget-exceeded")]);
    await expect(jina(harness.deps).read("https://example.com/a", 20_000)).rejects.toMatchObject({ kind: "invalid" });
    expect(harness.requests[0]!.headers!["x-token-budget"]).toBe((input("jina", "jna-token-budget").request_headers as Record<string, string>)["X-Token-Budget"]);
  });

  it("OA-02 花费读 meta.cost_usd 或 meta.cost，都没有就读响应头", () => {
    const cost = (name: string) => {
      const data = input("openalex", name) as { meta?: unknown; headers?: Record<string, string>; body?: unknown };
      return openAlexCostMicro(jsonResponse(data.body ?? data, 200, data.headers));
    };
    expect(["oa-cost-usd", "oa-cost-alt-name", "oa-cost-header-only"].map(cost)).toEqual([100, 100, 100]);
  });
});
