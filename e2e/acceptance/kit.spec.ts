import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pnpm } from "../support/process";
import { expect, skipUnlessDelivered, test } from "../support/test";

// kit 板块锁定用例。约定：
// - pnpm setup-check --offline [--env-file <文件>]：只查配置齐全和格式，逐项输出"<名称>：已配置|未开启"。
// - pnpm runner run topics.init-from-template --payload '{"targetDir": …}'：用 research/_template 生成课题文件夹。
skipUnlessDelivered("kit");

const fakeDatabase = "postgresql://user:placeholder@localhost:5432/placeholder";
const fakeKey = "sk-ant-placeholder";
const status = (name: string, value: string) => new RegExp(`^\\s*[-*]?\\s*${name}\\s*[:：]\\s*${value}`, "m");

test("kit:minimal-install 只配数据库和 Claude 就能跑最小安装", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "kit-"));
  try {
    const check = (lines: string[]) => {
      const file = path.join(folder, `env-${lines.length}`);
      writeFileSync(file, `${lines.join("\n")}\n`);
      return pnpm(["setup-check", "--offline", "--env-file", file], {}, { clean: true });
    };
    const ok = await check([`DATABASE_URL=${fakeDatabase}`, `ANTHROPIC_API_KEY=${fakeKey}`]);
    expect(ok.code, `${ok.stdout}${ok.stderr}`).toBe(0);
    for (const name of ["数据库", "Claude"]) expect(ok.stdout).toMatch(status(name, "已配置"));
    for (const name of ["向量检索", "付费搜索", "视频", "X", "邮件"]) expect(ok.stdout).toMatch(status(name, "未开启"));

    const targetDir = path.join(folder, "topic");
    const made = await pnpm(
      ["runner", "run", "topics.init-from-template", "--payload", JSON.stringify({ targetDir })],
      { DATABASE_URL: fakeDatabase, ANTHROPIC_API_KEY: fakeKey },
      { clean: true },
    );
    expect(made.code, `${made.stdout}${made.stderr}`).toBe(0);
    for (const file of ["strategy.json", "brief.md", "questionnaire.md"]) expect(existsSync(path.join(targetDir, file)), file).toBe(true);

    const missing = await check([`ANTHROPIC_API_KEY=${fakeKey}`]);
    expect(missing.code).toBe(1);
    expect(`${missing.stdout}${missing.stderr}`).toContain("缺 DATABASE_URL：在 .env.local 里填 Neon 连接串");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("kit:no-personal-config 仓库里没有个人配置", async () => {
  const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }).split("\n").filter(Boolean);
  const values = readFileSync(".env.example", "utf8")
    .split("\n")
    .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line));
  expect(values.length).toBeGreaterThan(0);
  expect(values.filter((line) => !/^[A-Z0-9_]+=\s*$/.test(line))).toEqual([]);
  expect(tracked.filter((file) => file.startsWith("research/") && !file.startsWith("research/_template/"))).toEqual([]);
  expect(tracked.filter((file) => /(^|\/)(sites\.json|\.env\.local)$/.test(file) || file.startsWith("local/"))).toEqual([]);
  expect(tracked.filter((file) => /(^|\/)sites[^/]*\.json$/.test(file))).toEqual(["src/features/member-sites/sites.example.json"]);
  for (const file of tracked.filter((name) => name.startsWith("kit/"))) {
    const text = readFileSync(file, "utf8");
    expect(text.match(/[A-Za-z0-9._%+-]+@(?!example\.)[A-Za-z0-9-]+\.[A-Za-z]{2,}/g), file).toBeNull();
    expect(text.match(/https?:\/\/[a-z0-9-]+\.(vercel\.app|neon\.tech)/gi), file).toBeNull();
  }
});
