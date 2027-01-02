import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabase, type TestDatabase } from "../src/lib/testing/database.ts";
import { entryUrl, openCommand, preflight, Refused, run } from "./manual-ticket.ts";

// pnpm manual-ticket（计划 3.5）：本机核对不过就不写；输出里没有入场码。

let db: TestDatabase;
beforeAll(async () => {
  db = await testDatabase();
});
afterAll(() => db.close());

const deps = (overrides: { env?: Record<string, string> } = {}) => {
  const lines: string[] = [];
  const opened: string[] = [];
  return {
    lines,
    opened,
    db: db.web,
    env: overrides.env ?? { NODE_ENV: "test" },
    print: (line: string) => void lines.push(line),
    open: async (url: string) => void opened.push(url),
  };
};

describe("manual-ticket", () => {
  it("签发：链接只进浏览器，输出只有运行编号；列出和清理", async () => {
    const d = deps();
    expect(await run(["issue", "--target", "https://preview.example.invalid", "--open"], d)).toBe(0);
    const url = new URL(d.opened[0]!);
    expect(url.pathname).toBe("/login");
    const code = url.searchParams.get("ticket")!;
    expect(d.lines.join("\n")).not.toContain(code);
    const id = /manual-[0-9a-f]+/.exec(d.lines[0]!)![0];

    await run(["list"], d);
    expect(d.lines.at(-1)).toContain(id);
    expect(await run(["cleanup", id], d)).toBe(0);
    expect(await run(["cleanup", id], d)).toBe(1);
    await run(["list"], d);
    expect(d.lines.at(-1)).toBe("没有未清理的人工验收运行。");
  });

  it("环境不对就停下：部署环境、真实适配器、正式环境；目标只认 https 或本机", async () => {
    for (const env of [{ VERCEL_ENV: "preview" }, { NODE_ENV: "production" }, { ADAPTER_MODE: "sandbox" }] as Record<string, string>[]) {
      await expect(preflight(db.web, env)).rejects.toThrow(Refused);
    }
    await expect(preflight(db.worker, {})).rejects.toThrow("web 角色");
    expect(() => entryUrl("http://preview.example.invalid", "/login")).toThrow(Refused);
    expect(entryUrl("http://127.0.0.1:3000", "/login?ticket=x")).toBe("http://127.0.0.1:3000/login?ticket=x");
    expect(openCommand("win32", "https://a.example.invalid/login?ticket=x")[0]).toBe("rundll32");
    // 没带 --open 不签发，免得入场码要从输出里拿。
    const d = deps();
    expect(await run(["issue", "--target", "https://preview.example.invalid"], d)).toBe(2);
    expect(d.opened).toEqual([]);
  });
});
