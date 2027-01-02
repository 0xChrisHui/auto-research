// 把 docs/provider-variants.md 里的合成样例（C4）抽成 src/lib/adapters/samples/<服务>/<用例名>.json，
// 离线测试和 Mock 都读它。生成的文件不手改。
//   node scripts/gen-samples.mjs           重新生成
//   node scripts/gen-samples.mjs --check   核对和文档一致，不一致退出 1
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "src", "lib", "adapters", "samples");

// 章节标题开头 → 目录名。新增章节时在这里加一行。
const SERVICES = [
  ["Anthropic Claude API", "claude"],
  ["Claude Code 命令行", "claude-cli"],
  ["Voyage AI", "voyage"],
  ["xAI Grok API", "xai"],
  ["Google Gemini API", "gemini"],
  ["Meta Model API", "meta"],
  ["Neon Postgres", "neon"],
  ["Neon Auth", "neon-auth"],
  ["Vercel", "vercel"],
  ["Resend", "resend"],
  ["GitHub 部署密钥与规则集", "github-repo"],
  ["Playwright 持久浏览器上下文", "member-sites"],
  ["GPT Researcher", "gpt-researcher"],
  ["Exa", "exa"],
  ["Brave Search API", "brave"],
  ["Jina Reader", "jina"],
  ["GitHub REST + GraphQL", "github"],
  ["Hacker News Algolia API", "hacker-news"],
  ["arXiv API", "arxiv"],
  ["OpenAlex", "openalex"],
  ["Semantic Scholar Graph API", "semantic-scholar"],
  ["Hugging Face Hub API", "hugging-face"],
  ["Wayback Machine CDX API", "wayback"],
  ["Bluesky", "bluesky"],
  ["RSS/Atom", "rss"],
];

export function expectedFiles(markdown) {
  const files = new Map();
  for (const section of markdown.split(/^## /m).slice(1)) {
    const heading = section.split("\n", 1)[0] ?? "";
    const block = /### 合成样例\s*```json\s*([\s\S]*?)```/.exec(section);
    if (!block) continue;
    const service = SERVICES.find(([prefix]) => heading.startsWith(prefix))?.[1];
    if (!service) throw new Error(`没有给章节"${heading}"登记目录名，改 SERVICES。`);
    for (const sample of JSON.parse(block[1])) {
      if (!/^[a-z0-9-]+$/.test(sample.case)) throw new Error(`用例名不能做文件名：${sample.case}`);
      const path = join(service, `${sample.case}.json`);
      if (files.has(path)) throw new Error(`重复的样例：${path}`);
      files.set(path, `${JSON.stringify(sample, null, 2)}\n`);
    }
  }
  return files;
}

function existingFiles() {
  try {
    return readdirSync(OUT, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => join(entry.parentPath, entry.name).slice(OUT.length + 1));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

const files = expectedFiles(readFileSync(join(ROOT, "docs", "provider-variants.md"), "utf8"));
if (process.argv.includes("--check")) {
  const stale = existingFiles().filter((path) => !files.has(path));
  const different = [...files].filter(([path, text]) => {
    try {
      return readFileSync(join(OUT, path), "utf8") !== text;
    } catch {
      return true;
    }
  });
  if (stale.length || different.length) {
    console.error(`合成样例和文档不一致：多出 ${stale.length} 个，缺或不同 ${different.length} 个。怎么改：node scripts/gen-samples.mjs`);
    process.exit(1);
  }
  console.log(`合成样例一致（${files.size} 个）。`);
} else {
  rmSync(OUT, { recursive: true, force: true });
  for (const [path, text] of files) {
    mkdirSync(dirname(join(OUT, path)), { recursive: true });
    writeFileSync(join(OUT, path), text);
  }
  console.log(`写出 ${files.size} 个合成样例。`);
}
