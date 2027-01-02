import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// 附录 B.4。BASE_URL 有值时测那个部署，没有就自动起本机开发服务器；项目名 desktop、mobile 供验收登记使用。
// 本机跑时读 .env.local，让测试进程和开发服务器用同一套夹具令牌；已经在环境里的变量不覆盖。
if (!process.env.BASE_URL && existsSync(".env.local")) process.loadEnvFile(".env.local");
const port = Number(process.env.PORT || 3000);
const baseURL = process.env.BASE_URL || `http://127.0.0.1:${port}`;
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;

// 写测试数据的唯一前缀：没给就生成一个，所有 worker 进程继承同一个值。
process.env.E2E_RUN_ID ||= `e2e-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;

export default defineConfig({
  testDir: "./e2e",
  outputDir: "test-results",
  globalSetup: "./e2e/support/global-setup.ts",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
    // 不放进 playwright-report：HTML 报告器写盘时会先清空那个目录。
    ["json", { outputFile: "test-results/report.json" }],
  ],
  use: {
    baseURL,
    trace: "retain-on-failure",
    ...(bypass ? { extraHTTPHeaders: { "x-vercel-protection-bypass": bypass } } : {}),
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 } },
  ],
  ...(process.env.BASE_URL
    ? {}
    : {
        webServer: {
          // 只绑回环地址，本机开发服务器不对外开放。
          command: `corepack pnpm dev -H 127.0.0.1 -p ${port}`,
          url: `${baseURL}/api/health`,
          reuseExistingServer: false,
          timeout: 180_000,
        },
      }),
});
