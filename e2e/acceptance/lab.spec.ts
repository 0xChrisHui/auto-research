import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { ensureOn, entry } from "../support/actions";
import { claim, evidence, item, itemTopic, topic, unique } from "../support/data";
import type { Fx, HttpRule, Row } from "../support/fixtures";
import { pnpm } from "../support/process";
import { expect, skipUnlessDelivered, test } from "../support/test";
import { label, labelThen, main, ui } from "../support/ui";

// lab 板块锁定用例。约定：
// - 服务器任务 lab.baseline、lab.bakeoff（页面按钮登记一场实验，任务执行；按钮直接跑完也行）；本机任务 lab.gptr（读 AR_GPTR_URL）。
// - 夹具可种 lab_samples { id, topic_id, question }、lab_runs { id, kind, question, status }。
// - 模拟 Claude 路由 lab.bakeoff 按模型给：对照模型给整理结果，裁判（Opus）给 { controlScore, candidateScore }。
// - Meta 走 https://api.meta.ai/v1/chat/completions。
skipUnlessDelivered("lab");

// 我们流程的样本：3 条高价值（出处可核对）、1 条低价值（出处对不上），对照组能搜到那条低价值的。
function baselineSample() {
  const subject = topic(unique("评测课题"));
  const high = [1, 2, 3].map((n) => item(unique(`高价值资料${n}`), { state: "stored", credibility: "B2" }));
  const low = item(unique("低价值资料"), { state: "stored", credibility: "D4" });
  const records = [...high, low];
  const claims = records.map((record) => claim(subject.id, `${record.title} 的主张`, record === low ? { rating: "D4" } : {}));
  const rows = {
    topics: [subject],
    items: records,
    item_topics: records.map((record) => itemTopic(record.id, subject.id)),
    claims,
    claim_evidence: claims.map((statement, index) =>
      evidence(statement.id, records[index]!.id, records[index] === low ? "这句话不在正文里" : String(records[index]!.title)),
    ),
    lab_samples: [{ id: crypto.randomUUID(), topic_id: subject.id, question: "示例评测问题" }],
  };
  const exa: HttpRule = {
    url: "api.exa.ai/search",
    replies: [{ json: { results: [{ url: low.url, title: low.title }, { url: "https://example.com/control-only", title: "对照组资料" }], costDollars: { total: 0.005 } } }],
  };
  return { rows, exa };
}

async function runLab(fx: Fx, job: string): Promise<void> {
  await fx.runJobs([job]);
}

test("lab:public-only 实验样本只收公开资料", async ({ page, fx }) => {
  const subject = topic(unique("实验课题"));
  const open = [1, 2].map((n) => item(unique(`公开资料${n}`), { state: "stored" }));
  const member = item(unique("会员站点资料"), { state: "stored", visibility: "private", source_name: "会员站点" });
  const records = [...open, member];
  await fx.seed({
    rows: {
      topics: [subject],
      items: records,
      item_topics: records.map((record) => itemTopic(record.id, subject.id)),
      index_requests: [{ id: crypto.randomUUID(), source_kind: "note", source_id: unique("note"), version: 1, text: "示例私有日志", private: true }],
    },
  });
  await fx.login();
  await page.goto("/lab");
  await ui(page, "lab.page.buildSample").click();
  const sampled = async () => (await fx.rows("lab_samples")).map((row) => row.item_id).sort();
  await expect.poll(sampled).toEqual(open.map((record) => record.id).sort());

  await ui(entry(main(page), String(member.title)), "lab.sample.add").click();
  await expect(ui(page, "lab.sample.publicOnly")).toBeVisible();
  expect(await sampled()).toHaveLength(2);
});

test("lab:baseline-eval 对照评测的三项数字", async ({ page, fx, newRun }) => {
  const sample = baselineSample();
  await fx.seed({ rows: sample.rows, mocks: { http: [sample.exa] } });
  await fx.login();
  await page.goto("/lab");
  await ui(page, "lab.page.baseline").click();
  await runLab(fx, "lab.baseline");
  await page.reload();
  await expect(main(page)).toContainText(label("lab.report.baselineName"));
  await expect(main(page)).toContainText(labelThen("lab.report.uniqueCount", "3"));
  await expect(main(page)).toContainText(labelThen("lab.report.verifiable", "75%"));
  await expect(main(page)).toContainText(labelThen("lab.report.costPer", "\\$\\s*\\d"));

  const empty = newRun("empty");
  const subject = topic(unique("空样本课题"));
  await empty.seed({
    rows: { topics: [subject], lab_samples: [{ id: crypto.randomUUID(), topic_id: subject.id, question: "没有结果的问题" }] },
    mocks: { http: [{ url: "api.exa.ai/search", replies: [{ json: { results: [] } }] }] },
  });
  await empty.login();
  await page.goto("/lab");
  await ui(page, "lab.page.baseline").click();
  await runLab(empty, "lab.baseline");
  await page.reload();
  await expect(main(page)).toContainText(labelThen("lab.report.costPer", "—"));
});

test("lab:model-bakeoff 模型实测按测试成本下结论", async ({ page, fx, newRun }) => {
  const meta = (status: number, body: unknown): HttpRule => ({ url: "api.meta.ai/v1/chat/completions", replies: [{ status, json: body }] });
  const candidate = {
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1_796_000_000,
    model: "muse-ember-1.1",
    choices: [{ index: 0, message: { role: "assistant", content: '{"relevant":true,"quality":0.8,"summary":"合成"}', refusal: null }, finish_reason: "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
  };
  const claude = {
    "lab.bakeoff": {
      byModel: {
        "claude-sonnet-5-6": { output: { relevant: true, quality: 0.8, summary: "合成" }, usage: { inputTokens: 200_000, outputTokens: 20_000 } },
        "claude-opus-5-6": { output: { controlScore: 90, candidateScore: 88 }, usage: { inputTokens: 1000, outputTokens: 100 } },
      },
    },
  };
  const billing = { error: { message: "Billing account issue.", type: "billing_error", param: null, code: "billing_not_configured" } };

  const bakeoff = async (run: Fx, reply: HttpRule) => {
    const sample = baselineSample();
    await run.seed({ rows: sample.rows, mocks: { claude, http: [reply] } });
    await run.login();
    await page.goto("/lab");
    await ensureOn(ui(page, "lab.page.switch"));
    await ui(page, "lab.page.bakeoff").click();
    await runLab(run, "lab.bakeoff");
    await page.reload();
  };

  await bakeoff(fx, meta(200, candidate));
  await expect(main(page)).toContainText(label("lab.report.suggestSwitch"));
  for (const column of ["测试实付", "正式现金支出", "订阅用量"]) await expect(main(page)).toContainText(column);

  const broken = newRun("payment");
  await bakeoff(broken, meta(402, billing));
  await expect(main(page)).toContainText(label("lab.report.paymentFail"));
  const results = await broken.runJobs(["library.index"]);
  expect(results.map((result) => result.outcome)).not.toContain("failed");
});

test("lab:switch-off 关掉实验开关后实验不排程", async ({ page, fx }) => {
  const sample = baselineSample();
  await fx.seed({ rows: sample.rows, mocks: { http: [sample.exa] } });
  await fx.login();
  await page.goto("/lab");
  const toggle = ui(page, "lab.page.switch");
  await ensureOn(toggle);
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.goto("/status");
  await expect(ui(page, "status.page.capabilities")).toContainText(label("status.capability.labOff"));

  await runLab(fx, "lab.bakeoff");
  const calls = await fx.adapterCalls();
  expect(calls.filter((call) => call.route?.startsWith("lab.") || call.service === "meta")).toHaveLength(0);
  const results = await fx.runJobs(["library.index"]);
  expect(results.map((result) => result.outcome)).not.toContain("failed");
});

// 起一个模拟的 GPT Researcher（POST /report/），用完关掉。
async function withResearcher(body: Row, check: (url: string) => Promise<void>): Promise<void> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await check(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.close();
  }
}

test("lab:gptr-response 三种返回分别记失败、无效和完成", async ({ page, newRun, baseURL }) => {
  const report = (sources: string[]) => ({
    research_id: "task_0001",
    research_information: { source_urls: sources, research_costs: 0.12, visited_urls: sources, research_images: [] },
    report: "# 合成报告",
  });
  const cases = [
    { body: { message: "Report not found." }, status: "lab.report.noReport" },
    { body: report([]), status: "lab.report.noSources" },
    { body: report(["https://example.com/a"]), status: "lab.report.done" },
  ] as const;
  for (const [index, reply] of cases.entries()) {
    const run = newRun(`gptr${index}`);
    const question = unique("示例深挖问题");
    await run.seed({ rows: { lab_runs: [{ id: crypto.randomUUID(), kind: "gptr", question, status: "queued" }] } });
    const token = await run.token("ingest", "实验本机任务");
    await withResearcher(reply.body, async (url) => {
      const done = await pnpm(["runner", "run", "lab.gptr"], { AR_BASE_URL: baseURL, AR_TOKEN: token, AR_GPTR_URL: url });
      expect(done.code, done.stderr).toBe(0);
    });
    await run.login();
    await page.goto("/lab");
    const row = entry(main(page), question);
    await expect(row).toContainText(label(reply.status));
    if (reply.status === "lab.report.done") await expect(row).not.toContainText("未完成");
  }
});
