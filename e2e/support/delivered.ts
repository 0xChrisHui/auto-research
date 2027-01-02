import { readFileSync } from "node:fs";
import { test } from "@playwright/test";

// 板块交付开关：e2e/acceptance/delivered/<板块ID>.json。交付时只把本板块改成 true。
export function isDelivered(moduleId: string): boolean {
  const url = new URL(`../acceptance/delivered/${moduleId}.json`, import.meta.url);
  const value = JSON.parse(readFileSync(url, "utf8")) as { delivered?: unknown };
  return value.delivered === true;
}

// 每份非地基的锁定 spec 在文件顶部调用一次：本板块还没交付时跳过整份 spec。
export function skipUnlessDelivered(moduleId: string): void {
  test.skip(!isDelivered(moduleId), `板块 ${moduleId} 还没交付`);
}
