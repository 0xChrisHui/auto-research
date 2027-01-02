import { strangerContext } from "../support/actions";
import { claim, evidence, item, itemTopic, topic, unique } from "../support/data";
import type { Fx, Row } from "../support/fixtures";
import { expect, skipUnlessDelivered, test } from "../support/test";
import { label, labelThen, main, ui } from "../support/ui";

// assess 板块锁定用例。约定的模拟输出结构：
// - assess.triage：{ relevant, quality（0–1）, summary }，按资料编号给。
// - assess.deep-read：{ summary, claims: [{ text, quote?, confidence: "high"|"low" }], conflicts: [{ claimId, quote, strength: "medium"|"strong" }] }。
// - assess.recheck：{ verdict: "support"|"refute"|"uncertain", confidence: "high"|"low" }。
// 任务：assess.triage、assess.deep-read、assess.recheck；主张页 /claims/[claimId]；标错走 POST /claims/[claimId]/corrections { reason }。
skipUnlessDelivered("assess");

const triage = (relevant: boolean) => ({ output: { relevant, quality: relevant ? 0.8 : 0.1, summary: "合成初筛摘要" } });
type Draft = { text: string; quote?: string; confidence?: "high" | "low" };
const deepRead = (claims: Draft[], conflicts: Row[] = []) => ({
  output: { summary: "合成摘要", claims: claims.map((draft) => ({ confidence: "high", ...draft })), conflicts },
});
const toRead = (title: string, overrides: Row = {}) => item(unique(title), { state: "triaged", relevance: 0.9, ...overrides });
const states = async (fx: Fx) => (await fx.rows("items")).map((row) => row.state).sort();
const claudeCalls = async (fx: Fx) => (await fx.adapterCalls()).filter((call) => call.service === "claude");
// API 通道批量接口：一次提交、下一轮收结果。
const submitAndCollect = async (fx: Fx, job: string) => {
  await fx.runJobs([job]);
  await fx.runJobs([job]);
};

test("assess:triage-batch 批次提交、下一轮只重提失败的那条", async ({ fx }) => {
  const subject = topic(unique("理解课题"));
  const items = Array.from({ length: 5 }, (_, index) => item(unique(`初筛资料${index}`)));
  const byItem = Object.fromEntries(items.map((row, index) => [row.id, index === 4 ? { error: "errored" as const } : triage(index !== 3)]));
  await fx.seed({
    claudeBackend: "api",
    rows: { topics: [subject], items, item_topics: items.map((row) => itemTopic(row.id, subject.id)) },
    mocks: { claude: { "assess.triage": { byItem } } },
  });

  await fx.runJobs(["assess.triage"]);
  expect((await fx.rows("runs")).some((run) => String(run.reason).includes("已提交批次"))).toBe(true);
  expect(await states(fx)).toEqual(["new", "new", "new", "new", "new"]);

  await fx.runJobs(["assess.triage"]);
  expect(await states(fx)).toEqual(["hidden", "new", "triaged", "triaged", "triaged"]);
  expect((await fx.rows("batches")).map((row) => row.item_count).sort()).toEqual([1, 5]);
});

test("assess:triage-subscription 订阅通道初筛和深读", async ({ fx }) => {
  const subject = topic(unique("订阅理解课题"));
  const items = Array.from({ length: 5 }, (_, index) => item(unique(`订阅资料${index}`)));
  await fx.seed({
    claudeBackend: "subscription",
    rows: { topics: [subject], items, item_topics: items.map((row) => itemTopic(row.id, subject.id)) },
    mocks: {
      claude: {
        "assess.triage": { byItem: Object.fromEntries(items.map((row, index) => [row.id, triage(index !== 0)])) },
        "assess.deep-read": { byItem: Object.fromEntries(items.map((row) => [row.id, deepRead([{ text: `${row.title} 的主张`, quote: String(row.title) }])])) },
      },
    },
  });

  await fx.runJobs(["assess.triage"]);
  expect(await states(fx)).toEqual(["hidden", "triaged", "triaged", "triaged", "triaged"]);
  await fx.runJobs(["assess.deep-read"]);
  expect((await fx.rows("claims")).length).toBeGreaterThan(0);
  const quotes = (await fx.rows("claim_evidence")).map((row) => String(row.quote));
  expect(quotes.length).toBeGreaterThan(0);
  expect(quotes.every((quote) => quote.length > 0)).toBe(true);

  const calls = await claudeCalls(fx);
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) expect(call).toMatchObject({ backend: "subscription", model: "claude-sonnet-5-6" });
  const tasks = await fx.rows("claude_tasks");
  expect(new Set(tasks.map((row) => row.task_key)).size).toBe(tasks.length);
  expect(tasks.every((row) => row.status === "done")).toBe(true);
  expect((await fx.rows("budget_ledger")).filter((row) => row.kind === "subscription")).toHaveLength(calls.length);

  const later = item(unique("排队资料"));
  await fx.seed({
    rows: { items: [later], item_topics: [itemTopic(later.id, subject.id)] },
    fakeBridge: [{ error: "usage_limit", nextEligibleInSeconds: 3600 }],
  });
  await fx.runJobs(["assess.triage"]);
  expect((await fx.rows("items")).find((row) => row.id === later.id)).toMatchObject({ state: "new", processing: "queued" });
  const afterLimit = (await claudeCalls(fx)).length;
  await fx.runJobs(["assess.triage"]);
  const final = await claudeCalls(fx);
  expect(final).toHaveLength(afterLimit);
  expect(final.filter((call) => call.backend === "api")).toHaveLength(0);
});

test("assess:claim-quote 没有原句的主张不入库", async ({ page, fx }) => {
  const subject = topic(unique("引用课题"));
  const source = toRead("深读资料");
  const quote = `${source.title}。这是一段合成正文`;
  await fx.seed({
    claudeBackend: "subscription",
    rows: { topics: [subject], items: [source], item_topics: [itemTopic(source.id, subject.id)] },
    mocks: { claude: { "assess.deep-read": { byItem: { [source.id]: deepRead([{ text: "示例主张甲", quote }, { text: "示例主张乙" }]) } } } },
  });
  await fx.runJobs(["assess.deep-read"]);
  const claims = await fx.rows("claims");
  expect(claims).toHaveLength(1);
  expect((await fx.rows("runs")).some((run) => String(run.reason).includes("主张缺原句，已丢弃"))).toBe(true);

  await fx.login();
  await page.goto(`/claims/${claims[0]!.id}`);
  await expect(main(page)).toContainText("示例主张甲");
  await expect(ui(page, "claim.detail.quote")).toContainText(quote);
  await expect(main(page).locator(`a[href="${source.url}"]`).first()).toBeVisible();
  await expect(main(page)).toContainText(labelThen("claim.detail.rating", "[A-F][1-6]"));
});

test("assess:low-confidence 拿不准先复核，仍拿不准标可信度低", async ({ page, fx }) => {
  const subject = topic(unique("复核课题"));
  const source = toRead("拿不准资料");
  await fx.seed({
    claudeBackend: "subscription",
    rows: { topics: [subject], items: [source], item_topics: [itemTopic(source.id, subject.id)] },
    mocks: {
      claude: {
        "assess.deep-read": { byItem: { [source.id]: deepRead([{ text: "示例存疑主张", quote: String(source.title), confidence: "low" }]) } },
        "assess.recheck": { default: { output: { verdict: "uncertain", confidence: "low" } } },
      },
    },
  });
  await fx.runJobs(["assess.deep-read"]);
  await fx.runJobs(["assess.recheck"]);
  const calls = await claudeCalls(fx);
  const deep = calls.find((call) => call.route === "assess.deep-read");
  const recheck = calls.find((call) => call.route === "assess.recheck");
  expect(recheck?.model).toBeDefined();
  expect(recheck?.model).not.toBe(deep?.model);

  const [stored] = await fx.rows("claims");
  expect(stored?.status).toBe("low_confidence");
  await fx.login();
  await page.goto(`/claims/${stored!.id}`);
  await expect(main(page)).toContainText(label("claim.state.lowConfidence"));
});

test("assess:independent-corroboration 转载不算独立印证", async ({ page, fx }) => {
  const subject = topic(unique("印证课题"));
  const original = item(unique("原始报道"), { content_hash: "a".repeat(64) });
  const reprint = item(unique("转载报道"), { content_hash: "a".repeat(64) });
  const separate = item(unique("独立报道"), { content_hash: "b".repeat(64) });
  const statement = claim(subject.id, "示例被多处支持的主张");
  await fx.seed({
    rows: {
      topics: [subject],
      items: [original, reprint, separate],
      claims: [statement],
      claim_evidence: [original, reprint, separate].map((row) => evidence(statement.id, row.id, String(row.title))),
    },
  });
  await fx.login();
  await page.goto(`/claims/${statement.id}`);
  await expect(main(page)).toContainText(labelThen("claim.detail.corroboration", "2"));
});

test("assess:conflict-new-evidence 新证据按强度改旧主张", async ({ page, fx }) => {
  const subject = topic(unique("冲突课题"));
  const old = item(unique("旧资料"), { state: "stored" });
  const mild = claim(subject.id, "示例旧主张甲");
  const strong = claim(subject.id, "示例旧主张乙");
  const mildSource = toRead("中等反证", { credibility: "C3" });
  const strongSource = toRead("强反证", { credibility: "B2" });
  const conflict = (claimId: string, quote: unknown, strength: "medium" | "strong") => ({ claimId, quote: String(quote), strength });
  await fx.seed({
    claudeBackend: "subscription",
    rows: {
      topics: [subject],
      items: [old, mildSource, strongSource],
      item_topics: [old, mildSource, strongSource].map((row) => itemTopic(row.id, subject.id)),
      claims: [mild, strong],
      claim_evidence: [evidence(mild.id, old.id, String(old.title)), evidence(strong.id, old.id, String(old.title))],
    },
    mocks: {
      claude: {
        "assess.deep-read": {
          byItem: {
            [mildSource.id]: deepRead([], [conflict(mild.id, mildSource.title, "medium")]),
            [strongSource.id]: deepRead([], [conflict(strong.id, strongSource.title, "strong")]),
          },
        },
      },
    },
  });
  await fx.runJobs(["assess.deep-read"]);
  const statuses = new Map((await fx.rows("claims")).map((row) => [row.id, row.status]));
  expect(statuses.get(mild.id)).toBe("new_evidence");
  expect(statuses.get(strong.id)).toBe("overturned");

  await fx.login();
  await page.goto(`/claims/${mild.id}`);
  await expect(main(page)).toContainText(label("claim.state.newEvidence"));
  await page.goto(`/claims/${strong.id}`);
  await expect(main(page)).toContainText(label("claim.state.overturned"));
});

test("assess:mark-wrong 维护者标错并传播，陌生人不行", async ({ page, browser, fx }) => {
  const subject = topic(unique("标错课题"));
  const record = item(unique("引用资料"));
  const statement = claim(subject.id, "示例待标错主张");
  await fx.seed({
    rows: { topics: [subject], items: [record], claims: [statement], claim_evidence: [evidence(statement.id, record.id, String(record.title))] },
  });
  await fx.login();
  await page.goto(`/claims/${statement.id}`);
  await ui(page, "claim.detail.markWrong").click();
  await ui(page, "claim.detail.reason").fill("示例：数字写错了");
  await ui(page, "claim.detail.confirm").click();
  await expect(main(page)).toContainText(label("claim.state.wrong"));
  const corrections = await fx.rows("corrections");
  expect(corrections).toHaveLength(1);
  expect(corrections[0]).toMatchObject({ claim_id: statement.id });
  expect(corrections[0]!.item_ids).toContain(record.id);

  const stranger = await strangerContext(browser, fx);
  const other = await stranger.newPage();
  await other.goto(`/claims/${statement.id}`);
  await expect(ui(other, "claim.detail.markWrong")).toHaveCount(0);
  const response = await stranger.request.post(`/claims/${statement.id}/corrections`, { data: { reason: "越权" } });
  expect(response.status()).toBe(403);
  expect(await fx.rows("corrections")).toHaveLength(1);
  await stranger.close();
});

test("assess:refusal-degrade 拒答和截断都不存半截结果", async ({ fx }) => {
  const subject = topic(unique("拒答课题"));
  const refused = toRead("被拒资料");
  const truncated = toRead("截断资料");
  await fx.seed({
    claudeBackend: "api",
    rows: { topics: [subject], items: [refused, truncated], item_topics: [refused, truncated].map((row) => itemTopic(row.id, subject.id)) },
    mocks: { claude: { "assess.deep-read": { byItem: { [refused.id]: { stop: "refusal" }, [truncated.id]: { stop: "max_tokens" } } } } },
  });
  await submitAndCollect(fx, "assess.deep-read");
  const tasks = await fx.rows("claude_tasks");
  expect(tasks).toHaveLength(2);
  for (const task of tasks) expect(String(task.reason)).toContain("整理失败，下轮重排");
  expect(await fx.rows("claims")).toHaveLength(0);
  expect(await states(fx)).toEqual(["triaged", "triaged"]);
});
