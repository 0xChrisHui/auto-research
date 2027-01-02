import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { importBoard } from "../support/actions";
import { unique } from "../support/data";
import type { Fx } from "../support/fixtures";
import { expect, skipUnlessDelivered, test } from "../support/test";
import { label, main, ui } from "../support/ui";

// member-sites 板块锁定用例。约定：
// - src/features/member-sites/demo-site.ts 导出 startDemoSite({ port, loggedOut? })，返回
//   { url, requests: { path, at }[], siteConfig({ name, paceSeconds }), close() }。
// - src/features/member-sites/reader.ts 导出 runReader({ configPath, profileDir, headless })，经地基 hubFetch 访问中枢
//   （凭据只从进程环境的 AR_BASE_URL、AR_TOKEN 读）；站点配置只能放在 local/member-sites/ 下。
skipUnlessDelivered("member-sites");

type DemoSite = {
  url: string;
  requests: { path: string; at: number }[];
  siteConfig: (options: { name: string; paceSeconds: number }) => unknown;
  close: () => Promise<void>;
};
type ReaderOptions = { configPath: string; profileDir: string; headless: boolean };
type DemoModule = { startDemoSite: (options: { port: number; loggedOut?: boolean }) => Promise<DemoSite> };
type ReaderModule = { runReader: (options: ReaderOptions) => Promise<unknown> };

const loadModules = async () => ({
  demo: await importBoard<DemoModule>("features/member-sites/demo-site.ts"),
  reader: await importBoard<ReaderModule>("features/member-sites/reader.ts"),
});

// 在 local/member-sites/<运行>/ 写一份指向合成站点的配置。
function writeConfig(run: string, site: DemoSite): string {
  const folder = path.resolve("local", "member-sites", run);
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "sites.json");
  writeFileSync(file, JSON.stringify(site.siteConfig({ name: "示例站点", paceSeconds: 1 })));
  return file;
}

// 起合成站点，读取器的凭据放进进程环境，结束时还原。
async function withSite(fx: Fx, loggedOut: boolean, baseUrl: string, check: (site: DemoSite, options: ReaderOptions, reader: ReaderModule) => Promise<void>): Promise<void> {
  const { demo, reader } = await loadModules();
  const site = await demo.startDemoSite({ port: 0, loggedOut });
  const profileDir = mkdtempSync(path.join(tmpdir(), "member-sites-"));
  const configPath = writeConfig(fx.run, site);
  const previous = { AR_BASE_URL: process.env.AR_BASE_URL, AR_TOKEN: process.env.AR_TOKEN };
  try {
    process.env.AR_BASE_URL = baseUrl;
    process.env.AR_TOKEN = await fx.token("ingest", "会员站点读取器");
    await check(site, { configPath, profileDir, headless: true }, reader);
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await site.close();
    rmSync(profileDir, { recursive: true, force: true });
    rmSync(path.dirname(configPath), { recursive: true, force: true });
  }
}

test("member-sites:read-pace 按节奏读完并标私有投喂", async ({ fx, baseURL }) => {
  await withSite(fx, false, baseURL!, async (site, options, reader) => {
    await reader.runReader(options);
    const articles = site.requests.filter((request) => request.path.startsWith("/articles/"));
    expect(articles).toHaveLength(3);
    for (let index = 1; index < articles.length; index += 1) expect(articles[index]!.at - articles[index - 1]!.at).toBeGreaterThanOrEqual(1000);
    const requests = await fx.rows("fetch_requests");
    expect(requests).toHaveLength(3);
    for (const row of requests) expect(row).toMatchObject({ source_name: "会员站点", private: true });
  });
});

test("member-sites:login-expired 登录失效只提醒一次且登录页不入库", async ({ page, fx, baseURL }) => {
  await withSite(fx, true, baseURL!, async (_site, options, reader) => {
    await reader.runReader(options);
    await reader.runReader(options);
    expect(await fx.rows("fetch_requests")).toHaveLength(0);
    await fx.login();
    await page.goto("/status");
    await expect(main(page).getByRole("listitem").filter({ hasText: "示例站点" }).first()).toContainText(label("status.capability.siteRelogin"));
    const alerts = ui(page, "status.page.alerts");
    await expect(alerts.getByRole("listitem").filter({ hasText: "需要重新登录：示例站点" })).toHaveCount(1);
  });
});

test("member-sites:no-config-in-repo 站点配置只能放在 local 下", async () => {
  const tracked = execFileSync("git", ["ls-files", "src/features/member-sites"], { encoding: "utf8" }).split("\n").filter((file) => file.endsWith(".json"));
  expect(tracked).toEqual(["src/features/member-sites/sites.example.json"]);
  const { reader } = await loadModules();
  const folder = mkdtempSync(path.join(tmpdir(), "member-sites-config-"));
  const configPath = path.join(folder, `${unique("sites")}.json`);
  writeFileSync(configPath, "{}");
  try {
    await expect(reader.runReader({ configPath, profileDir: folder, headless: true })).rejects.toThrow("站点配置只能放在 local/member-sites/");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
