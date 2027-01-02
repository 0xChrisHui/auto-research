import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { chooseFile, strangerContext } from "../support/actions";
import { expectHealthyPage } from "../support/checks";
import { CORE_TABLES, coreRows } from "../support/core-rows";
import { bounds, item, topic, unique } from "../support/data";
import { makePng, sha256 } from "../support/files";
import { FIXTURE_HEADER, type Fx } from "../support/fixtures";
import { groups } from "../support/labels";
import { enterWithTicket, issueTicket } from "../support/manual";
import { expect, test } from "../support/test";
import { escapeRe, label, labelThen, main, rowWith, ui } from "../support/ui";

// 地基锁定用例（计划 3.6）。夹具种子字段就是核心表列名；模拟脚本见 e2e/support/fixtures.ts。

const RUN_COOKIE = "ar_fixture_run";
const CAPABILITY_NAMES = ["Claude", "向量检索", "付费搜索", "正文抽取", "视频", "X", "邮件"];

const capability = (page: Page, name: string): Locator =>
  ui(page, "status.page.capabilities").getByRole("listitem", { name, exact: true });

test("foundation:home-shell 首页显示外壳和 11 项导航", async ({ page, pageErrors }, testInfo) => {
  await page.goto("/");
  expect(groups.nav).toHaveLength(11);
  for (const key of groups.nav) await expect(ui(page, key)).toBeVisible();
  await expectHealthyPage(page, testInfo, "home", pageErrors);
});

test("foundation:health 健康检查接口", async ({ request }) => {
  const basic = await request.get("/api/health");
  expect(basic.status()).toBe(200);
  expect(await basic.json()).toEqual({ status: "ok" });
  // 深查只在预览上开放；本机开发服务器关闭它，生产分支返回 404 由离线测试覆盖。
  if (process.env.BASE_URL) {
    const deep = await request.get("/api/health?deep=1");
    expect(deep.status()).toBe(200);
    expect(await deep.json()).toMatchObject({ status: "ok", previewSchemaMode: "shared" });
  }
});

test("foundation:login-gate 不登录跳登录页，陌生账号 403，维护者看得到", async ({ page, fx }) => {
  await page.goto("/status");
  await expect(page).toHaveURL(/\/login/);
  await expect(ui(page, "login.form.email")).toBeVisible();
  await expect(ui(page, "login.form.submit")).toBeVisible();

  await fx.login("stranger");
  const refused = await page.goto("/status");
  expect(refused?.status()).toBe(403);
  await expect(ui(page, "login.forbidden.message")).toBeVisible();

  await page.context().clearCookies();
  await fx.login("maintainer");
  await page.goto("/status");
  await expect(ui(page, "status.page.plan")).toBeVisible();
});

test("foundation:debug-page 调试页只给维护者", async ({ page, fx }) => {
  const anonymous = await page.goto("/debug");
  expect(anonymous?.status()).toBe(401);

  await fx.login();
  await page.goto("/debug");
  // 本机开发服务器如实显示"本机"；部署上必须是名称表里的"环境：preview"。
  await expect(main(page)).toContainText(process.env.BASE_URL ? label("debug.page.env") : /环境：(preview|本机)/);
  const runs = ui(page, "debug.page.runs");
  await expect(runs).toBeVisible();
  await expect(runs.locator("th")).toHaveText(["编号", "时间", "状态", "原因"]);
  await expect(ui(page, "debug.page.markerNone")).toBeVisible();
});

test("foundation:fixture-auth 夹具接口只认令牌", async ({ request, fx }) => {
  const body = { run: fx.run, rows: { topics: [topic(unique("示例课题"))] } };
  const missing = await request.post("/api/debug/fixtures/seed", { data: body });
  expect(missing.status()).toBe(401);
  const wrong = await request.post("/api/debug/fixtures/seed", { data: body, headers: { [FIXTURE_HEADER]: "wrong-token" } });
  expect(wrong.status()).toBe(401);
  expect((await fx.inspect("topics")).count).toBe(0);

  const seeded = await fx.seed({ rows: body.rows });
  expect(seeded.inserted.topics).toHaveLength(1);
});

test("foundation:fixture-cleanup 清理只删本次运行的行，可重复调用", async ({ newRun }) => {
  const a = newRun("a");
  const b = newRun("b");
  await a.seed({ rows: coreRows() });
  await b.seed({ rows: { topics: [topic(unique("另一个运行的课题"))] } });
  await a.runJobs(["foundation.sample-ingest"]);

  await a.cleanup();
  for (const table of CORE_TABLES) expect((await a.inspect(table)).count, table).toBe(0);
  expect(await a.rows("fixture_runs")).toEqual([expect.objectContaining({ run: a.run, status: "cleaned" })]);
  await a.cleanup();
  expect((await b.inspect("topics")).count).toBe(1);
});

test("foundation:table-rw 每张核心表只读写本次运行的行", async ({ page, newRun }) => {
  const a = newRun("a");
  const b = newRun("b");
  const name = unique("只属于运行A的课题");
  await a.seed({ rows: coreRows(name) });
  for (const table of CORE_TABLES) expect((await a.inspect(table)).count, table).toBe(1);
  for (const table of CORE_TABLES) expect((await b.inspect(table)).count, table).toBe(0);

  // 只带维护者会话、不带运行编号：看不到夹具行。
  await a.login();
  await page.context().clearCookies({ name: RUN_COOKIE });
  await page.goto("/status");
  await expect(ui(page, "status.page.plan")).toBeVisible();
  await expect(main(page)).not.toContainText(name);

  await a.cleanup();
  await b.cleanup();
  for (const table of CORE_TABLES) {
    expect((await a.inspect(table)).count, table).toBe(0);
    expect((await b.inspect(table)).count, table).toBe(0);
  }
});

test("foundation:registry-collect 注册表八类登记和样板来源", async ({ newRun }) => {
  const a = newRun("a");
  const registry = await a.registry();
  for (const key of ["jobs", "sourceAdapters", "api", "mcpTools", "cliCommands", "capabilities", "queues", "fixtures"] as const) {
    expect(Array.isArray(registry[key]), key).toBe(true);
    const names = registry[key].map((entry) => entry.name);
    expect(new Set(names).size, `${key} 有重名`).toBe(names.length);
  }
  expect(registry.jobs.map((entry) => entry.name)).toContain("foundation.sample-ingest");
  expect(registry.sourceAdapters.map((entry) => entry.name)).toContain("sample");

  // 地基占位要么标"占位"，要么已被某个板块替换。
  for (const entry of [...registry.api, ...registry.mcpTools]) {
    if (["search", "ask", "ingest", "local-report"].includes(entry.name)) {
      expect(entry.placeholder === true || entry.module !== "foundation", entry.name).toBe(true);
    }
  }
  for (const job of registry.jobs.filter((entry) => entry.name === "foundation.placeholder-ingest")) {
    expect(job.placeholder).toBe(true);
  }
  const consumers = new Map<string, string[]>();
  for (const queue of registry.queues) consumers.set(queue.name, [...(consumers.get(queue.name) ?? []), queue.module]);
  for (const [queue, modules] of consumers) expect(modules, queue).toHaveLength(1);
  expect(consumers.get("fetch_requests:sample")).toEqual(["foundation"]);

  await a.runJobs(["foundation.sample-ingest"]);
  expect(await a.rows("items")).toEqual([expect.objectContaining({ source_name: "样板" })]);

  const b = newRun("b");
  await b.seed({ mocks: { http: [{ url: "sample.invalid/candidates", replies: [{ json: { candidates: [{ title: "没有链接的候选" }] } }] }] } });
  await b.runJobs(["foundation.sample-ingest"]);
  expect(await b.rows("items")).toHaveLength(0);
  expect((await b.rows("runs")).some((run) => String(run.reason).includes("候选缺链接"))).toBe(true);
});

test("foundation:effective-strategy 采集计划按边界、运行版本和屏蔽算", async ({ page, fx }) => {
  const subject = topic(unique("示例课题"), {
    bounds: bounds([
      { adapter: "channel-a", share: 1 },
      { adapter: "channel-b", share: 1 },
    ]),
  });
  await fx.seed({
    rows: {
      topics: [subject],
      strategy_runtime: [
        {
          id: randomUUID(),
          topic_id: subject.id,
          version: 1,
          active: true,
          content: {
            channels: [
              { adapter: "channel-a", share: 0.6 },
              { adapter: "channel-b", share: 0.25 },
              { adapter: "channel-c", share: 0.15 },
            ],
          },
        },
      ],
      blocklist: [{ id: randomUUID(), topic_id: subject.id, kind: "source", value: "channel-b" }],
    },
  });
  await fx.login();
  await page.goto("/status");
  const plan = ui(page, "status.page.plan").getByRole("article").filter({ hasText: String(subject.name) });
  const channel = (name: string) => plan.getByRole("listitem").filter({ hasText: name });
  await expect(channel("channel-a")).toBeVisible();
  await expect(channel("channel-a")).not.toContainText(label("status.plan.outOfBounds"));
  await expect(channel("channel-a")).not.toContainText(label("status.plan.blocked"));
  await expect(channel("channel-c")).toContainText(label("status.plan.outOfBounds"));
  await expect(channel("channel-b")).toContainText(label("status.plan.blocked"));
  await expect(plan).toContainText("边界 1 / 运行版本 1");
});

test("foundation:budget-reserve 预算预留、跳过、80% 提醒和超预留停用", async ({ page, newRun }) => {
  const a = newRun("a");
  await a.seed({ budgetShare: 1 });
  await Promise.all([
    a.runJobs(["foundation.budget-probe"], { reserveMicroUsd: 600_000 }),
    a.runJobs(["foundation.budget-probe"], { reserveMicroUsd: 600_000 }),
  ]);
  expect((await a.rows("runs")).filter((run) => String(run.reason).includes("预算不足，已跳过"))).toHaveLength(1);
  expect((await a.adapterCalls()).filter((call) => call.service === "claude")).toHaveLength(1);

  await a.login();
  await page.goto("/budget");
  const share = rowWith(ui(page, "budget.page.table"), "份额");
  await expect(share).toContainText("$0.60");
  await expect(share).toContainText("$1.00");

  await a.runJobs(["foundation.budget-probe"], { reserveMicroUsd: 250_000 });
  await a.runJobs(["foundation.budget-probe"], { reserveMicroUsd: 10_000 });
  await page.goto("/status");
  await expect(ui(page, "status.page.alerts")).toContainText(label("status.alerts.budget80"));
  expect((await a.rows("alerts")).filter((alert) => String(alert.title).includes("80%"))).toHaveLength(1);

  const b = newRun("b");
  await b.seed({ budgetShare: 1 });
  await b.runJobs(["foundation.budget-probe"], { reserveMicroUsd: 100_000, actualMicroUsd: 150_000 });
  expect(await b.rows("budget_ledger")).toEqual([expect.objectContaining({ settled_micro: 150_000 })]);
  await b.runJobs(["foundation.budget-probe"], { reserveMicroUsd: 10_000 });
  expect((await b.adapterCalls()).filter((call) => call.service === "claude")).toHaveLength(1);
  expect(await b.rows("alerts")).toHaveLength(1);
});

test("foundation:batch-resume 批次提交、续取、重提和找回", async ({ newRun }) => {
  const a = newRun("a");
  const items = [item("批次一"), item("批次二"), item("批次三")];
  const [first, second, third] = items.map((record) => record.id);
  const ok = { output: { relevant: true } };
  await a.seed({
    rows: { items },
    mocks: { claude: { "assess.triage": { byItem: { [first!]: ok, [second!]: ok, [third!]: { error: "errored" } } } } },
  });
  const ids = [first, second, third];
  await a.runJobs(["foundation.batch-probe"], { itemIds: ids });
  expect((await a.rows("runs")).some((run) => String(run.reason).includes("已提交批次"))).toBe(true);
  expect(await a.rows("batches")).toHaveLength(1);

  await a.runJobs(["foundation.batch-probe"], { itemIds: ids });
  const batches = await a.rows("batches");
  expect(batches.map((batch) => batch.item_count).sort()).toEqual([1, 3]);
  expect((await a.rows("items")).map((record) => record.state).sort()).toEqual(["new", "triaged", "triaged"]);

  // 对方收到了、本地没记批次号：时间窗里恰好一个候选就认领。
  const b = newRun("b");
  const lone = item("批次号丢失");
  await b.seed({ rows: { items: [lone] }, mocks: { claude: { "assess.triage": { byItem: { [lone.id]: ok } } } } });
  await b.runJobs(["foundation.batch-probe"], { itemIds: [lone.id], simulate: "lose-batch-id" });
  await b.runJobs(["foundation.batch-probe"], { itemIds: [lone.id] });
  const claimed = await b.rows("batches");
  expect(claimed).toHaveLength(1);
  expect(claimed[0]?.batch_id).toBeTruthy();
  expect((await b.adapterCalls()).filter((call) => call.operation === "batches.create")).toHaveLength(1);

  // 两个候选：挂起、提醒一次、不自动重提。
  const c = newRun("c");
  const ambiguous = item("批次号丢失且有两个候选");
  await c.seed({ rows: { items: [ambiguous] } });
  await c.runJobs(["foundation.batch-probe"], { itemIds: [ambiguous.id], simulate: "lose-batch-id-twice" });
  await c.runJobs(["foundation.batch-probe"], { itemIds: [ambiguous.id] });
  await c.runJobs(["foundation.batch-probe"], { itemIds: [ambiguous.id] });
  expect(await c.rows("batches")).toEqual([expect.objectContaining({ status: "held" })]);
  expect(await c.rows("alerts")).toHaveLength(1);
  expect((await c.adapterCalls()).filter((call) => call.operation === "batches.create")).toHaveLength(2);
});

test("foundation:claude-sub-roundtrip 订阅通道一次带完、幂等、迟到、超时和切换", async ({ newRun }) => {
  const probe = (run: Fx, ids: string[]) => run.runJobs(["foundation.claude-sub-probe"], { itemIds: ids });
  const replies = (ids: string[]) => ({
    "assess.triage": { byItem: Object.fromEntries(ids.map((id) => [id, { output: { relevant: true, relevance: 0.8, quality: 0.8 } }])) },
  });
  const statuses = async (run: Fx) => (await run.rows("claude_tasks")).map((task) => task.status);
  const claudeCalls = async (run: Fx, backend: string) =>
    (await run.adapterCalls()).filter((call) => call.service === "claude" && call.backend === backend).length;
  const ledger = async (run: Fx, kind: string) => (await run.rows("budget_ledger")).filter((row) => row.kind === kind).length;

  const a = newRun("a");
  const items = [item("公开一"), item("公开二"), item("私有三", { visibility: "private" })];
  const ids = items.map((record) => record.id);
  await a.seed({ rows: { items }, claudeBackend: "subscription", fakeBridge: [{ ok: true }], mocks: { claude: replies(ids) } });
  await probe(a, ids);
  expect(await statuses(a)).toEqual(["done", "done", "done"]);
  expect(await claudeCalls(a, "subscription")).toBe(1);
  expect(await claudeCalls(a, "api")).toBe(0);
  expect(await ledger(a, "subscription")).toBe(1);
  await probe(a, ids);
  expect(await claudeCalls(a, "subscription")).toBe(1);

  // 迟到结果：桥在租约过期后才返回。
  const late = newRun("late");
  const slow = item("迟到");
  await late.seed({ rows: { items: [slow] }, claudeBackend: "subscription", fakeBridge: [{ ok: true, advanceClockSeconds: 1860 }], mocks: { claude: replies([slow.id]) } });
  await probe(late, [slow.id]);
  expect(await statuses(late)).not.toContain("done");
  expect((await late.rows("runs")).some((run) => String(run.reason).includes("迟到结果已丢弃"))).toBe(true);

  // 结果不明：先超时后成功，只落库一次。
  const retry = newRun("retry");
  const flaky = item("超时一次");
  await retry.seed({ rows: { items: [flaky] }, claudeBackend: "subscription", fakeBridge: [{ error: "timeout" }, { ok: true }], mocks: { claude: replies([flaky.id]) } });
  await probe(retry, [flaky.id]);
  await probe(retry, [flaky.id]);
  expect(await statuses(retry)).toEqual(["done"]);

  const stuck = newRun("stuck");
  const never = item("连续超时");
  await stuck.seed({ rows: { items: [never] }, claudeBackend: "subscription", fakeBridge: [{ error: "timeout" }, { error: "timeout" }, { error: "timeout" }] });
  await probe(stuck, [never.id]);
  await probe(stuck, [never.id]);
  await probe(stuck, [never.id]);
  expect(await statuses(stuck)).toEqual(["held"]);

  // 在途时切到 API：在途那条不交给 API，等它结束后排队的才交。
  const switching = newRun("switch");
  const inFlight = item("在途");
  const queued = item("排队");
  await switching.seed({
    rows: { items: [inFlight, queued] },
    claudeBackend: "subscription",
    fakeBridge: [{ error: "timeout" }, { ok: true }],
    mocks: { claude: replies([inFlight.id, queued.id]) },
  });
  await probe(switching, [inFlight.id]);
  await switching.seed({ claudeBackend: "api" });
  await probe(switching, [queued.id]);
  expect(await claudeCalls(switching, "api")).toBe(0);
  await probe(switching, [inFlight.id, queued.id]);
  await probe(switching, [inFlight.id, queued.id]);
  await probe(switching, [inFlight.id, queued.id]);
  expect(await statuses(switching)).toEqual(["done", "done"]);
  expect(await claudeCalls(switching, "api")).toBeGreaterThan(0);
  expect(await claudeCalls(switching, "subscription")).toBe(2);

  // 另一个运行走 API 模拟：两个运行各查各的通道、任务行和账本。
  const api = newRun("api");
  const other = item("API 通道");
  await api.seed({ rows: { items: [other] }, claudeBackend: "api", mocks: { claude: replies([other.id]) } });
  await probe(api, [other.id]);
  await probe(api, [other.id]);
  expect(await statuses(api)).toEqual(["done"]);
  expect(await claudeCalls(api, "subscription")).toBe(0);
  expect(await ledger(api, "subscription")).toBe(0);
  expect(await claudeCalls(a, "api")).toBe(0);
});

test("foundation:release-switch 版本切换判断和记录", async ({ fx }) => {
  const commit = (digit: string) => digit.repeat(40);
  const release = (commitSha: string, migrationOk: boolean, smokeOk: boolean) =>
    fx.runJobs(["foundation.release-probe"], { commit: commitSha, migrationOk, smokeOk });
  await release(commit("a"), false, true);
  await release(commit("b"), true, false);
  await release(commit("c"), true, true);
  await release(commit("c"), true, true);
  const rows = await fx.rows("releases");
  expect(rows.map((row) => [row.commit_sha, row.status])).toEqual([
    [commit("a"), "kept_migration"],
    [commit("b"), "kept_smoke"],
    [commit("c"), "switched"],
    [commit("c"), "already_current"],
  ]);
  expect((await fx.rows("alerts")).filter((alert) => String(alert.title).includes("迁移"))).toHaveLength(1);
});

test("foundation:alert-dedupe 提醒去重、收件名单和重试", async ({ page, fx }) => {
  const notify = (payload: Record<string, unknown>) => fx.runJobs(["foundation.notify-probe"], payload);
  const repeated = { key: unique("dedupe"), title: unique("示例故障提醒") };
  await notify(repeated);
  await notify(repeated);
  await fx.login();
  await page.goto("/status");
  const alerts = ui(page, "status.page.alerts");
  await expect(alerts.getByRole("listitem").filter({ hasText: repeated.title })).toHaveCount(1);
  expect((await fx.inspect("outbox")).count).toBe(1);

  const refused = { key: unique("refused"), title: unique("名单外收件人"), to: "nobody@example.invalid" };
  await notify(refused);
  await page.goto("/status");
  await expect(alerts.getByRole("listitem").filter({ hasText: refused.title })).toContainText(label("status.alerts.recipientRefused"));
  expect((await fx.inspect("outbox")).count).toBe(1);

  await fx.seed({ mocks: { http: [{ url: "api.resend.com/emails", replies: [{ timeout: true }, { status: 200, json: { id: "mail-1" } }] }] } });
  const slow = { key: unique("timeout"), title: unique("发信超时") };
  await notify(slow);
  await notify(slow);
  expect((await fx.inspect("outbox")).count).toBe(2);
  const sends = (await fx.inspect<{ rows: { service: string; idempotencyKey?: string }[] }>("adapter-calls")).rows.filter(
    (call) => call.service === "resend" && call.idempotencyKey === slow.key,
  );
  expect(sends).toHaveLength(2);

  await fx.runJobs(["foundation.local-report-probe"]);
  await page.goto("/status");
  await expect(alerts).toContainText(`${label("status.alerts.relogin")}示例站点`);
});

test("foundation:upload-chunked 8 MiB 分片上传、读回和拒绝", async ({ page, browser, fx }) => {
  await fx.login();
  await page.goto("/debug/sample");
  const file = makePng(8_388_608, fx.run);
  const created = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/uploads");
  await chooseFile(page, ui(page, "sample.page.upload"), "sample.png", file);
  const upload = (await (await created).json()) as { id: string; partSize: number };
  await expect(ui(page, "sample.page.progress")).toBeVisible();
  await expect(ui(page, "sample.page.done")).toBeVisible({ timeout: 60_000 });

  const meta = await page.request.get(`/api/uploads/${upload.id}/meta`);
  expect(await meta.json()).toMatchObject({ size: 8_388_608, sha256: sha256(file) });
  const downloaded = await page.request.get(`/api/uploads/${upload.id}`);
  expect(sha256(await downloaded.body())).toBe(sha256(file));
  await page.reload();
  await expect(ui(page, "sample.page.image")).toBeVisible();

  const binary = { "content-type": "application/octet-stream" };
  const again = await page.request.put(`/api/uploads/${upload.id}/parts/0`, { data: file.subarray(0, upload.partSize), headers: binary });
  expect(again.status()).toBe(200);
  const done1 = await page.request.post(`/api/uploads/${upload.id}/complete`, { data: { sha256: sha256(file) } });
  const done2 = await page.request.post(`/api/uploads/${upload.id}/complete`, { data: { sha256: sha256(file) } });
  expect(done2.status()).toBe(200);
  expect(await done2.json()).toEqual(await done1.json());

  const second = makePng(6_000_000);
  const draft = await page.request.post("/api/uploads", { data: { filename: "b.png", contentType: "image/png", size: second.length } });
  const partial = (await draft.json()) as { id: string; partSize: number };
  await page.request.put(`/api/uploads/${partial.id}/parts/0`, { data: second.subarray(0, partial.partSize), headers: binary });
  const missing = await page.request.post(`/api/uploads/${partial.id}/complete`, { data: { sha256: sha256(second) } });
  expect(missing.status()).toBe(422);
  expect(await missing.text()).toContain("缺分片");
  await page.request.put(`/api/uploads/${partial.id}/parts/1`, { data: second.subarray(partial.partSize), headers: binary });
  const mismatch = await page.request.post(`/api/uploads/${partial.id}/complete`, { data: { sha256: sha256("其他内容") } });
  expect(mismatch.status()).toBe(422);
  expect(await mismatch.text()).toContain("校验不一致");
  expect((await fx.rows("runs")).some((run) => run.status === "failed" && String(run.reason).includes("校验不一致"))).toBe(true);

  const tooLarge = await page.request.post("/api/uploads", { data: { filename: "c.png", contentType: "image/png", size: 21 * 1024 * 1024 } });
  expect(tooLarge.status()).toBe(413);

  const stranger = await strangerContext(browser, fx);
  const forbidden = await stranger.request.get(`/api/uploads/${upload.id}`);
  expect(forbidden.status()).toBe(403);
  await stranger.close();
});

test("foundation:sample-chain 样板投喂链接和截图后能搜到", async ({ page, fx }) => {
  await fx.login();
  await page.goto("/debug/sample");
  const id = unique("sample");
  const link = `https://example.com/${id}`;
  await ui(page, "sample.page.link").fill(link);
  await ui(page, "sample.page.submit").click();
  await expect(ui(page, "sample.page.done")).toBeVisible();

  await page.goto("/debug/sample");
  const uploaded = page.waitForResponse((response) => response.url().endsWith("/complete"));
  await chooseFile(page, ui(page, "sample.page.upload"), `${id}.png`, makePng(100_000, id));
  await uploaded;
  await expect(ui(page, "sample.page.done")).toBeVisible();

  await fx.runJobs(["foundation.sample-ingest"]);
  const search = async () => {
    await ui(page, "sample.page.query").fill(id);
    await ui(page, "sample.page.search").click();
    await expect(main(page)).toContainText(link);
    await expect(main(page)).toContainText(`${id}.png`);
  };
  await page.goto("/debug/sample");
  await search();
  await page.reload();
  await search();
});

test("foundation:url-guard 私网地址和非 http 协议不入队、不外呼", async ({ page, fx }) => {
  await fx.login();
  const submit = async (url: string) => {
    await page.goto("/debug/sample");
    await ui(page, "sample.page.link").fill(url);
    await ui(page, "sample.page.submit").click();
  };
  for (const url of ["http://127.0.0.1/x", "http://169.254.169.254/latest"]) {
    await submit(url);
    await expect(ui(page, "sample.page.rejected")).toBeVisible();
  }
  await submit("ftp://example.com/a");
  await expect(ui(page, "sample.page.schemeRejected")).toBeVisible();
  expect((await fx.inspect("fetch_requests")).count).toBe(0);
  expect(await fx.adapterCalls()).toHaveLength(0);
});

test("foundation:real-chain-guard 没开最小真实链路时端点不存在", async ({ request }) => {
  const plain = await request.get("/api/debug/real-chain?op=revision");
  expect(plain.status()).toBe(404);
  const withToken = await request.get("/api/debug/real-chain?op=revision", { headers: { "x-real-chain-token": "any-token" } });
  expect(withToken.status()).toBe(404);
});

test("foundation:capability-flags 能力开关和 X 闸门", async ({ page, fx }) => {
  await fx.login();
  await page.goto("/status");
  for (const name of CAPABILITY_NAMES) await expect(capability(page, name)).toContainText(label("status.capability.mock"));

  await fx.seed({ capabilities: { vector: "unconfigured" } });
  await page.reload();
  await expect(capability(page, "向量检索")).toContainText(label("status.capability.vectorOff"));
  await expect(capability(page, "X")).toContainText(label("status.capability.xOff"));
  await expect(ui(capability(page, "X"), "status.page.xGate")).toBeVisible();
});

test("foundation:claude-sub-status 订阅通道状态、上限、认证失败和折合金额", async ({ page, browser, baseURL, newRun }) => {
  const a = newRun("a");
  const now = new Date("2027-01-15T02:00:00.000Z");
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  const status = {
    id: randomUUID(),
    state: "ok",
    used_today: 3,
    daily_cap: 150,
    queued: 2,
    oldest_queued_at: minutesAgo(90),
    token_issued_on: "2026-12-30",
    last_success_at: minutesAgo(5),
    updated_at: now.toISOString(),
  };
  await a.clock(now);
  await a.seed({
    claudeBackend: "subscription",
    rows: {
      claude_sub_status: [status],
      budget_ledger: [{ id: randomUUID(), service: "claude-subscription", kind: "subscription", period: "2027-01", settled_micro: 1_234_567, state: "settled" }],
      claude_tasks: [{ id: randomUUID(), task_key: unique("ctask"), route: "assess.triage", item_id: randomUUID(), status: "held" }],
    },
  });
  await a.login();
  await page.goto("/status");
  const channel = capability(page, label("status.page.claudeSub"));
  await expect(channel).toContainText(label("status.capability.subMock"));
  await expect(channel).toContainText(labelThen("status.capability.subUsedToday", "3\\s*/\\s*150"));
  await expect(channel).toContainText(labelThen("status.capability.subQueue", "2"));
  await expect(channel).toContainText(labelThen("status.capability.subOldest", "1 小时 30 分钟"));
  await expect(channel).toContainText(labelThen("status.capability.subTokenIssued", "2026-12-30"));
  await expect(channel).toContainText(new RegExp(`${escapeRe(label("status.capability.subLastOk"))}[^\\n]*01:55`));
  await expect(channel).toContainText(labelThen("status.capability.subHeld", "1"));

  await a.seed({ rows: { claude_sub_status: [{ ...status, updated_at: minutesAgo(31) }] } });
  await page.reload();
  await expect(channel).toContainText(label("status.capability.subStale"));

  await page.goto("/budget");
  await expect(rowWith(ui(page, "budget.page.table"), label("budget.page.subscription"))).toContainText("$1.24");
  await expect(rowWith(ui(page, "budget.page.table"), "份额")).toContainText("$0.00");

  // 到订阅上限：恢复时间是本运行时钟的 2 小时后，新任务排队、不外呼，提醒一次。
  const limited = newRun("limit");
  const first = item("上限前的任务");
  const later = item("上限后的任务");
  await limited.clock(now);
  await limited.seed({ rows: { items: [first, later] }, claudeBackend: "subscription", fakeBridge: [{ error: "usage_limit", nextEligibleInSeconds: 7200 }] });
  await limited.runJobs(["foundation.claude-sub-probe"], { itemIds: [first.id] });
  await limited.runJobs(["foundation.claude-sub-probe"], { itemIds: [later.id] });
  await limited.login();
  await page.goto("/status");
  await expect(channel).toContainText(label("status.capability.subLimit"));
  await expect(channel).toContainText("04:00");
  expect((await limited.adapterCalls()).filter((call) => call.backend === "subscription")).toHaveLength(1);
  expect((await limited.adapterCalls()).filter((call) => call.backend === "api")).toHaveLength(0);
  expect(await limited.rows("alerts")).toHaveLength(1);

  // 认证失败：显示恢复按钮；点两次只有一条请求；核对通过后恢复。
  const auth = newRun("auth");
  const blocked = item("认证失败的任务");
  await auth.seed({
    rows: { items: [blocked] },
    claudeBackend: "subscription",
    fakeBridge: [{ error: "auth_failed" }, { ok: true }],
    mocks: { claude: { "assess.triage": { byItem: { [blocked.id]: { output: { relevant: true } } } } } },
  });
  await auth.runJobs(["foundation.claude-sub-probe"], { itemIds: [blocked.id] });
  await auth.login();
  await page.goto("/status");
  await expect(channel).toContainText(label("status.capability.subAuthFailed"));
  expect((await auth.adapterCalls()).filter((call) => call.backend === "api")).toHaveLength(0);
  await ui(channel, "status.capability.subResume").dblclick();
  await expect.poll(async () => (await auth.inspect("claude_sub_resume_requests")).count).toBe(1);

  const stranger = await strangerContext(browser, auth);
  const refused = await stranger.request.post("/status/claude-sub/resume", { headers: { origin: new URL(baseURL!).origin } });
  expect(refused.status()).toBe(403);
  await stranger.close();

  await auth.runJobs(["foundation.claude-sub-probe"], { itemIds: [blocked.id] });
  await page.goto("/status");
  await expect(channel).toContainText(label("status.capability.subMock"));
  await expect(channel).not.toContainText(label("status.capability.subAuthFailed"));
});

test("foundation:claude-check 检查 Claude 连接", async ({ page, browser, baseURL, fx }) => {
  await fx.login();
  await page.goto("/status");
  await ui(page, "status.page.claudeCheck").click();
  await expect(ui(page, "status.page.claudeOk")).toBeVisible();
  const checks = (await fx.rows("runs")).filter((run) => run.kind === "external_roundtrip");
  expect(checks).toHaveLength(1);
  expect(checks[0]?.ref).toBeTruthy();
  expect((await fx.rows("budget_ledger")).filter((row) => row.state === "settled")).toHaveLength(1);

  const stranger = await strangerContext(browser, fx);
  const strangerPage = await stranger.newPage();
  const response = await strangerPage.goto("/status");
  expect(response?.status()).toBe(403);
  await expect(ui(strangerPage, "status.page.claudeCheck")).toHaveCount(0);
  const posted = await stranger.request.post("/status/claude-check", { headers: { origin: new URL(baseURL!).origin } });
  expect(posted.status()).toBe(403);
  await stranger.close();
  expect((await fx.rows("runs")).filter((run) => run.kind === "external_roundtrip")).toHaveLength(1);
});

test("foundation:manual-enter 人工验收入场链接", async ({ page, request, browser, baseURL, newRun }) => {
  const first = await issueTicket(request);
  const manual = newRun("manual", first.run);
  const entry = await request.get(first.url);
  expect(entry.headers()["cache-control"]).toContain("no-store");
  expect(entry.headers()["referrer-policy"]).toBe("no-referrer");

  await enterWithTicket(page, first.url);
  expect(page.url()).not.toContain("ticket");
  const listed = await manual.inspect<{ rows: { run: string }[] }>("manual-runs");
  expect(listed.rows.map((row) => row.run)).toContain(first.run);

  // 同一个链接再用一次。
  const reuse = await browser.newContext();
  const reusePage = await reuse.newPage();
  await reusePage.goto(first.url);
  const reused = reusePage.waitForResponse((response) => new URL(response.url()).pathname === "/api/debug/manual/enter");
  await ui(reusePage, "login.mock.enter").click();
  expect((await reused).status()).toBe(403);
  await expect(ui(reusePage, "login.mock.invalid")).toBeVisible();
  await reuse.close();

  // 两个上下文同时提交同一个新入场码，只进得去一个。
  const shared = await issueTicket(request, first.run);
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  const origin = new URL(baseURL!).origin;
  const code = new URL(shared.url, origin).searchParams.get("ticket");
  const attempts = await Promise.all(
    contexts.map((context) =>
      context.request.post("/api/debug/manual/enter", { data: { ticket: code }, headers: { origin }, maxRedirects: 0 }),
    ),
  );
  expect(attempts.map((attempt) => attempt.status()).sort()).toEqual([303, 403]);
  for (const context of contexts) await context.close();

  // 第一次进入后投喂，同一运行的另一台设备看得到。
  const link = `https://example.com/${unique("manual")}`;
  await page.goto("/debug/sample");
  await ui(page, "sample.page.link").fill(link);
  await ui(page, "sample.page.submit").click();
  await expect(ui(page, "sample.page.done")).toBeVisible();
  await manual.runJobs(["foundation.sample-ingest"]);
  const phone = await issueTicket(request, first.run);
  const device = await browser.newContext();
  const devicePage = await device.newPage();
  await enterWithTicket(devicePage, phone.url);
  await devicePage.goto("/debug/sample");
  await ui(devicePage, "sample.page.query").fill(link);
  await ui(devicePage, "sample.page.search").click();
  await expect(main(devicePage)).toContainText(link);
  await device.close();

  await page.context().clearCookies({ name: RUN_COOKIE });
  await page.goto("/status");
  await expect(page).toHaveURL(/\/login/);
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(ui(page, "login.mock.enter")).toHaveCount(0);

  const crossSite = await request.post("/api/debug/manual/enter", { data: { ticket: code }, headers: { origin: "https://evil.example.invalid" } });
  expect(crossSite.status()).toBe(403);
});

test("foundation:manual-run-jobs 在调试页跑后台任务", async ({ page, request, baseURL, newRun }) => {
  const ticket = await issueTicket(request);
  const a = newRun("manual", ticket.run);
  await enterWithTicket(page, ticket.url);
  await page.goto("/debug/sample");
  await ui(page, "sample.page.link").fill(`https://example.com/${unique("manual")}`);
  await ui(page, "sample.page.submit").click();
  await expect(ui(page, "sample.page.done")).toBeVisible();
  const b = newRun("b");
  await b.seed({ rows: { fetch_requests: [{ id: randomUUID(), kind: "sample", url: "https://example.com/other-run", status: "queued" }] } });

  await page.goto("/debug");
  const jobs = ui(page, "debug.jobs.region");
  const ingest = rowWith(jobs, "foundation.sample-ingest");
  await ui(ingest, "debug.jobs.run").click();
  await expect.poll(async () => (await a.rows("runs")).filter((run) => run.status === "success").length).toBe(1);
  expect((await a.rows("fetch_requests")).map((row) => row.status)).toEqual(["done"]);
  expect((await b.rows("fetch_requests")).map((row) => row.status)).toEqual(["queued"]);

  const local = rowWith(jobs, label("debug.jobs.localOnly")).first();
  await expect(ui(local, "debug.jobs.run")).toBeDisabled();

  const origin = new URL(baseURL!).origin;
  const disabled = await page.request.post("/api/debug/manual/run-job", {
    data: { job: "foundation.upload-reaper", invocationId: randomUUID() },
    headers: { origin },
  });
  expect(disabled.status()).toBe(403);
  expect(await disabled.json()).toMatchObject({ error: "job_not_manual" });
  const runsAfterRefusal = (await a.rows("runs")).length;
  expect(runsAfterRefusal).toBe(1);

  await page.reload();
  await ui(rowWith(jobs, "foundation.sample-ingest"), "debug.jobs.run").click();
  await expect.poll(async () => (await a.rows("runs")).filter((run) => run.status === "nothing_to_do").length).toBe(1);
  await expect(ui(page, "debug.page.runs")).toContainText(label("debug.jobs.nothingToDo"));

  const invocationId = randomUUID();
  const call = () =>
    page.request.post("/api/debug/manual/run-job", { data: { job: "foundation.sample-ingest", invocationId }, headers: { origin } });
  const once = await (await call()).json();
  const count = (await a.rows("runs")).length;
  const twice = await (await call()).json();
  expect(twice).toEqual(once);
  expect((await a.rows("runs")).length).toBe(count);
});
