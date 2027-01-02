import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo } from "@playwright/test";

// 关键页面的公共断言（附录 B.4）：没有未捕获错误、没有横向溢出、axe 没有 serious 或 critical，整页截图进报告。
export async function expectHealthyPage(page: Page, testInfo: TestInfo, name: string, errors: readonly string[]): Promise<void> {
  await page.waitForLoadState("load");
  expect(errors, "页面有未捕获错误").toEqual([]);

  const width = page.viewportSize()?.width ?? 0;
  const scrollWidth = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
  expect(scrollWidth, `横向溢出（视口 ${width}）`).toBeLessThanOrEqual(width);

  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = result.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({ id: violation.id, targets: violation.nodes.slice(0, 3).map((node) => node.target.join(" ")) }));
  expect(serious, "axe 有 serious 或 critical 问题").toEqual([]);

  await testInfo.attach(`${name}-${testInfo.project.name}.png`, {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
}
