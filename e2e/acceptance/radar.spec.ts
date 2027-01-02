import { claim, evidence, item, itemTopic, topic, unique } from "../support/data";
import type { Fx, Mocks, SeedInput } from "../support/fixtures";
import { expect, skipUnlessDelivered, test } from "../support/test";
import { label, main, ui } from "../support/ui";

// radar 板块锁定用例。约定：
// - 模拟 Claude 路由 radar.weekly 输出 { issues: [{ title, who, views, heat: "up"|"down"|"flat", relevance, major? }], insufficient }。
// - /radar 上每个议题是一个 article；提醒页 /alerts 每条提醒是一个列表项。
// - radar.digest 参数 { topicId, to? }（不带 to 时发给 ALERT_RECIPIENTS）；样式编号 a、b、c，去重键 digest:<课题>:<周>:<样式>。
skipUnlessDelivered("radar");

const issues = (count: number, major = false) =>
  Array.from({ length: count }, (_, index) => ({
    title: `示例前沿问题 ${index + 1}`,
    who: "示例团队甲和乙",
    views: "一方认为可行，另一方认为证据不足",
    heat: "up",
    relevance: "和你的课题直接相关",
    major: major && index === 0,
  }));
const weekly = (count: number, major = false): Mocks => ({
  claude: { "radar.weekly": { default: { output: { issues: issues(count, major), insufficient: count < 5 } } } },
});

// 一个带几条主张的课题，作为本周的证据。
function pool(extra: SeedInput) {
  const subject = topic(unique("雷达课题"));
  const records = [1, 2, 3].map((n) => item(unique(`雷达资料${n}`), { state: "stored", credibility: "B2" }));
  const claims = records.map((record) => claim(subject.id, `${record.title} 的主张`));
  const rows = {
    topics: [subject],
    items: records,
    item_topics: records.map((record) => itemTopic(record.id, subject.id)),
    claims,
    claim_evidence: claims.map((statement, index) => evidence(statement.id, records[index]!.id, String(records[index]!.title))),
  };
  return { subject, input: { ...extra, rows } };
}

const run = (fx: Fx) => fx.runJobs(["radar.weekly"]);
const nextWeek = () => new Date(Date.now() + 7 * 86_400_000);
const resendCalls = async (fx: Fx) => (await fx.adapterCalls()).filter((call) => call.service === "resend");

test("radar:weekly-once 每周一份雷达，证据不足不硬凑", async ({ page, fx, newRun }) => {
  await fx.seed(pool({ claudeBackend: "api", mocks: weekly(6) }).input);
  for (let round = 0; round < 3; round += 1) await run(fx);
  await fx.login();
  await page.goto("/radar");
  const cards = main(page).getByRole("article");
  await expect(cards).toHaveCount(6);
  for (const index of [0, 5]) {
    for (const key of ["radar.issue.who", "radar.issue.views", "radar.issue.heat", "radar.issue.relevance"] as const) {
      await expect(cards.nth(index)).toContainText(label(key));
    }
  }

  const sparse = newRun("sparse");
  await sparse.seed(pool({ claudeBackend: "api", mocks: weekly(2) }).input);
  await run(sparse);
  await run(sparse);
  await sparse.login();
  await page.goto("/radar");
  await expect(main(page).getByRole("article")).toHaveCount(2);
  await expect(ui(page, "radar.page.insufficient")).toBeVisible();

  const channel = newRun("subscription");
  await channel.seed(pool({ claudeBackend: "subscription", mocks: weekly(6) }).input);
  await run(channel);
  await run(channel);
  await channel.login();
  await page.goto("/radar");
  await expect(main(page).getByRole("article")).toHaveCount(6);
  const calls = (await channel.adapterCalls()).filter((call) => call.route === "radar.weekly");
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) expect(call.backend).toBe("subscription");
});

test("radar:my-directions 标记我的方向和补充议题", async ({ page, fx }) => {
  await fx.seed(pool({ claudeBackend: "subscription", mocks: weekly(6) }).input);
  await run(fx);
  await fx.login();
  await page.goto("/radar");
  const first = main(page).getByRole("article").first();
  await ui(first, "radar.issue.direction").click();
  await expect(first).toContainText(label("radar.issue.directionTag"));
  await ui(page, "radar.known.add").click();
  await ui(page, "radar.known.text").fill("示例议题");
  await ui(page, "radar.known.save").click();
  await expect(main(page)).toContainText("示例议题");

  await fx.clock(nextWeek());
  await run(fx);
  await page.goto("/radar");
  const known = main(page).getByRole("article").filter({ hasText: "示例议题" });
  await expect(known).toContainText(label("radar.known.tag"));
});

test("radar:major-alert-dedupe 重大进展同一周期只提醒一次", async ({ page, fx }) => {
  await fx.seed(pool({ claudeBackend: "subscription", mocks: weekly(6, true) }).input);
  await run(fx);
  await fx.login();
  await page.goto("/alerts");
  const alert = main(page).getByRole("listitem").filter({ hasText: issues(1)[0]!.title });
  await expect(alert).toHaveCount(1);
  expect((await fx.inspect("outbox")).count).toBe(1);
  await run(fx);
  await page.reload();
  await expect(alert).toHaveCount(1);
  expect((await fx.inspect("outbox")).count).toBe(1);
});

test("radar:mail-fallback 发件身份未配好时只在页面提醒", async ({ page, fx }) => {
  const rejected = { statusCode: 403, name: "validation_error", message: "You can only send testing emails to your own email address." };
  await fx.seed(pool({ claudeBackend: "subscription", mocks: { ...weekly(6, true), http: [{ url: "api.resend.com/", replies: [{ status: 403, json: rejected }] }] } }).input);
  await run(fx);
  await run(fx);
  await fx.login();
  await page.goto("/alerts");
  const alert = main(page).getByRole("listitem").filter({ hasText: issues(1)[0]!.title });
  await expect(alert).toContainText(label("alerts.list.mailFailed"));
  expect(await resendCalls(fx)).toHaveLength(1);
});

test("radar:digest-styles 挑中样式之前不推送周报", async ({ page, fx }) => {
  const { subject, input } = pool({ claudeBackend: "subscription", mocks: weekly(6) });
  await fx.seed(input);
  await run(fx);
  await fx.login();
  await page.goto("/radar");
  await ui(page, "radar.digest.styles").click();
  await expect(page).toHaveURL(/\/radar\/digest/);
  for (const key of ["radar.digest.chooseA", "radar.digest.chooseB", "radar.digest.chooseC"] as const) await expect(ui(page, key)).toBeVisible();

  const digest = (to?: string) => fx.runJobs(["radar.digest"], { topicId: subject.id, ...(to ? { to } : {}) });
  await digest();
  expect((await fx.inspect("outbox")).count).toBe(0);
  await ui(page, "radar.digest.chooseB").click();
  await digest();
  await digest();
  expect((await fx.inspect("outbox")).count).toBe(1);
  const sent = await resendCalls(fx);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.idempotencyKey).toMatch(new RegExp(`^digest:${subject.id}:.+:b$`));

  await fx.clock(nextWeek());
  await run(fx);
  await digest("nobody@example.invalid");
  expect((await fx.inspect("outbox")).count).toBe(1);
  await page.goto("/alerts");
  await expect(ui(main(page), "status.alerts.recipientRefused").first()).toBeVisible();
});
