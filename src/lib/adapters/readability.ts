// 本地正文抽取（Jina 不行时的退路）。jsdom 默认不执行脚本、不加载外部资源。
import { Readability } from "@mozilla/readability";
import { JSDOM, VirtualConsole } from "jsdom";

export function extractReadable(html: string, url: string): { title: string | null; content: string | null } {
  // 页面里的样式和脚本报错不进日志。
  const dom = new JSDOM(html, { url, virtualConsole: new VirtualConsole() });
  try {
    const article = new Readability(dom.window.document).parse();
    const content = article?.textContent?.replace(/\n{3,}/g, "\n\n").trim() || null;
    return { title: article?.title?.trim() || dom.window.document.title.trim() || null, content };
  } finally {
    dom.window.close();
  }
}
