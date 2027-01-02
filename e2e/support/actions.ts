import { inflateRawSync } from "node:zlib";
import type { Browser, Locator, Page } from "@playwright/test";
import type { Fx } from "./fixtures";
import type { LabelKey } from "./labels";
import { ui } from "./ui";

// 含某段文字的那一条（结果、记录、行）。列表、表格或卡片都行，取最里层的那个。
export const entry = (scope: Page | Locator, text: string | RegExp): Locator =>
  scope.locator("article, li, tr").filter({ hasText: text }).last();

export async function chooseFile(page: Page, button: Locator, name: string, buffer: Buffer): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await button.click();
  await (await chooser).setFiles({ name, mimeType: "image/png", buffer });
}

// 下拉选择：原生 select 或组合框控件都支持。
export async function choose(page: Page, scope: Page | Locator, key: LabelKey, option: string): Promise<void> {
  const box = ui(scope, key);
  if ((await box.evaluate((element) => element.tagName)) === "SELECT") {
    await box.selectOption({ label: option });
    return;
  }
  await box.click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

// 开关没开就打开。
export async function ensureOn(toggle: Locator): Promise<void> {
  if (!(await toggle.isChecked())) await toggle.click();
}

export async function strangerContext(browser: Browser, fx: Fx) {
  const context = await browser.newContext();
  await fx.login("stranger", context);
  return context;
}

// 跑当前消费某种投喂的任务（collect 交付前是地基占位）。
export async function runFeedIngest(fx: Fx, kind: "text" | "link" | "file"): Promise<void> {
  const registry = await fx.registry();
  const queue = registry.queues.find((item) => item.name === `fetch_requests:${kind}`);
  if (!queue) throw new Error(`没有任务消费 fetch_requests:${kind}`);
  await fx.runJobs([queue.consumer]);
}

// 板块交付后才存在的模块，运行时动态导入（没交付时整份 spec 跳过，不会走到这里）。
export async function importBoard<T>(path: string): Promise<T> {
  return (await import(new URL(`../../src/${path}`, import.meta.url).href)) as T;
}

// 极简 zip 读取（中央目录 + stored/deflate），只为核对导出内容。
export function readZip(buffer: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("不是 zip 文件");
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  for (let index = 0; index < count; index += 1) {
    const method = buffer.readUInt16LE(offset + 10);
    const size = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(dataStart, dataStart + size);
    files.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

