import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { FIXTURE_HEADER, fixtureToken } from "./fixtures";
import { ui } from "./ui";

// 人工验收入口（计划 3.5，CR-001）。锁定用例签的是"自动测试"运行，结束时自己清理。
export type Ticket = { run: string; url: string; expiresAt: string };

export async function issueTicket(request: APIRequestContext, run?: string): Promise<Ticket> {
  const response = await request.post("/api/debug/fixtures/manual-ticket", {
    data: { purpose: "e2e", run, ciRun: `${process.env.GITHUB_RUN_ID ?? "local"}-${process.env.GITHUB_RUN_ATTEMPT ?? "1"}` },
    headers: { [FIXTURE_HEADER]: fixtureToken() },
  });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as Ticket;
}

// 打开入场链接并进入工作台。
export async function enterWithTicket(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await ui(page, "login.mock.enter").click();
  await expect(ui(page, "nav.status")).toBeVisible();
}
