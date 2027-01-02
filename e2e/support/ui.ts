import type { Locator, Page } from "@playwright/test";
import { labels, type LabelKey } from "./labels";

// 界面名称一律从名称表取（附录 B.4）。控件按角色加精确名称找；"text" 角色按子串找，
// 因为"固定名称加动态值"的状态在表里只写固定部分。
type Scope = Page | Locator;

export const label = (key: LabelKey): string => labels[key].name.zh;

export function ui(scope: Scope, key: LabelKey): Locator {
  const role = labels[key].role;
  if (role === "text") return scope.getByText(label(key));
  return scope.getByRole(role, { name: label(key), exact: true });
}

// 页面唯一的主区域。
export const main = (page: Page): Locator => page.locator("main");

// 表格里、列表里含某段文字的那一行。
export const rowWith = (scope: Scope, text: string): Locator => scope.getByRole("row").filter({ hasText: text });
export const itemWith = (scope: Scope, text: string): Locator => scope.getByRole("listitem").filter({ hasText: text });

// 把名称里的正则元字符转义，用来拼"名称 + 值"的断言。
export const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const labelThen = (key: LabelKey, value: string): RegExp => new RegExp(`${escapeRe(label(key))}\\s*[:：]?\\s*${value}`);
