// 环境文件预检，`.ai/bin/pool.sh prepare` 调用：node scripts/check-stage0.mjs --env-file <文件>
// 只打印变量名和怎么改，从不打印值。
import { readFileSync } from "node:fs";
import { parseDotenv } from "../.ai/bin/dotenv.mjs";
import { checkEnvFile } from "../src/lib/env/check.ts";

function fail(message) {
  console.error(message);
  process.exit(1);
}

const index = process.argv.indexOf("--env-file");
const file = index >= 0 ? process.argv[index + 1] : undefined;
if (!file) fail("用法：node scripts/check-stage0.mjs --env-file <环境文件>");

let text;
try {
  text = readFileSync(file, "utf8");
} catch {
  fail(`读不到 ${file}。怎么改：确认文件存在、当前用户有读权限。`);
}

const problems = checkEnvFile(Object.fromEntries(parseDotenv(text)));
if (problems.length === 0) {
  console.log("环境文件检查通过。");
  process.exit(0);
}
const LABEL = { missing: "缺", forbidden: "禁止", invalid: "不对" };
for (const problem of problems) {
  console.error(`${LABEL[problem.kind]} ${problem.name}：${problem.message}。怎么改：${problem.fix}`);
}
fail(`共 ${problems.length} 项。`);
