import { randomUUID } from "node:crypto";
import { expectHealthyPage } from "../../support/checks";
import { bounds, item, topic, unique } from "../../support/data";
import { enterWithTicket, issueTicket } from "../../support/manual";
import { expect, test } from "../../support/test";
import { label, ui } from "../../support/ui";

// 地基的后台页在桌面和手机上都要过公共断言（附录 B.4）：带一批长内容的数据，查横向溢出和 axe。

test("foundation 后台页：状态、预算、样板、调试", async ({ page, fx, pageErrors }, testInfo) => {
  const subject = topic(unique("名字很长的示例课题用来检查手机上的换行"), {
    bounds: bounds([{ adapter: "a-very-long-adapter-identifier-for-layout-check", share: 1 }]),
  });
  await fx.seed({
    budgetShare: 1,
    claudeBackend: "subscription",
    rows: {
      topics: [subject],
      items: [item(unique("示例资料"), { url: `https://example.com/${"long-path-segment-".repeat(12)}` })],
      claude_sub_status: [{ id: randomUUID(), state: "auth_failed", used_today: 3, daily_cap: 150, queued: 2, updated_at: new Date().toISOString() }],
      claude_tasks: [{ id: randomUUID(), task_key: unique("ctask"), route: "assess.deep-read", item_id: randomUUID(), status: "held" }],
    },
  });
  await fx.runJobs(["foundation.notify-probe"], { key: unique("health"), title: unique("一条标题比较长的示例提醒") });
  await fx.login();

  await page.goto("/status");
  await expect(ui(page, "status.page.alerts")).toBeVisible();
  await expect(ui(page, "status.page.capabilities")).toContainText(label("status.capability.subAuthFailed"));
  await expectHealthyPage(page, testInfo, "status", pageErrors);

  await page.goto("/budget");
  await expect(ui(page, "budget.page.table")).toBeVisible();
  await expectHealthyPage(page, testInfo, "budget", pageErrors);

  await page.goto("/debug/sample?q=example.com");
  await expect(ui(page, "sample.page.search")).toBeEnabled();
  await expectHealthyPage(page, testInfo, "sample", pageErrors);

  await page.goto("/debug");
  await expect(ui(page, "debug.page.runs")).toBeVisible();
  await expectHealthyPage(page, testInfo, "debug", pageErrors);
});

test("foundation 人工验收：入场页和带后台任务区的调试页", async ({ page, request, newRun, pageErrors }, testInfo) => {
  const ticket = await issueTicket(request);
  newRun("manual", ticket.run);
  await page.goto(ticket.url);
  await expect(ui(page, "login.mock.enter")).toBeVisible();
  await expectHealthyPage(page, testInfo, "login-ticket", pageErrors);

  await enterWithTicket(page, ticket.url);
  await page.goto("/debug");
  await expect(ui(page, "debug.jobs.region")).toContainText("foundation.sample-ingest");
  await expectHealthyPage(page, testInfo, "debug-manual", pageErrors);
});
