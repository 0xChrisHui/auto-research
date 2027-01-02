import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// e2e 之后核对交付开关（附录 B.4"开关核对脚本"）：每个 delivered=true 的板块，对应 spec 至少 1 条通过、0 条跳过。
type JsonTest = { status?: string };
type JsonSpec = { title?: string; tests?: JsonTest[] };
type JsonSuite = { file?: string; specs?: JsonSpec[]; suites?: JsonSuite[] };

export type ModuleCount = { passed: number; skipped: number; failed: number };

export function countByModule(report: { suites?: JsonSuite[] }): Map<string, ModuleCount> {
  const counts = new Map<string, ModuleCount>();
  const visit = (suite: JsonSuite, moduleId: string | null): void => {
    const file = suite.file ?? "";
    const match = /(?:^|\/)acceptance\/([a-z0-9-]+)\.spec\.ts$/.exec(file) ?? /^([a-z0-9-]+)\.spec\.ts$/.exec(file);
    const current = match?.[1] ?? moduleId;
    for (const spec of suite.specs ?? []) {
      if (!current) continue;
      const count = counts.get(current) ?? { passed: 0, skipped: 0, failed: 0 };
      for (const run of spec.tests ?? []) {
        if (run.status === "expected" || run.status === "flaky") count.passed += 1;
        else if (run.status === "skipped") count.skipped += 1;
        else count.failed += 1;
      }
      counts.set(current, count);
    }
    for (const child of suite.suites ?? []) visit(child, current);
  };
  for (const suite of report.suites ?? []) visit(suite, null);
  return counts;
}

export function checkDelivered(delivered: string[], counts: Map<string, ModuleCount>): string[] {
  const problems: string[] = [];
  for (const id of delivered) {
    const count = counts.get(id);
    if (!count || count.passed === 0) problems.push(`${id}：没有通过的用例`);
    else if (count.skipped > 0) problems.push(`${id}：有 ${count.skipped} 条跳过`);
    else if (count.failed > 0) problems.push(`${id}：有 ${count.failed} 条失败`);
  }
  return problems;
}

export function deliveredModules(root: string): string[] {
  const dir = join(root, "e2e/acceptance/delivered");
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .filter((name) => (JSON.parse(readFileSync(join(dir, name), "utf8")) as { delivered?: unknown }).delivered === true)
    .map((name) => name.slice(0, -".json".length))
    .sort();
}

function main(): number {
  const root = process.cwd();
  const reportPath = join(root, "test-results/report.json");
  if (!existsSync(reportPath)) {
    console.log("DELIVERED 读不到 test-results/report.json");
    return 1;
  }
  const counts = countByModule(JSON.parse(readFileSync(reportPath, "utf8")) as { suites?: JsonSuite[] });
  const delivered = deliveredModules(root);
  const sha = process.env.DEPLOYMENT_SHA ?? "local";
  for (const id of delivered) {
    const count = counts.get(id) ?? { passed: 0, skipped: 0, failed: 0 };
    console.log(`DELIVERED sha=${sha} module=${id} passed=${count.passed} skipped=${count.skipped}`);
  }
  const problems = checkDelivered(delivered, counts);
  for (const problem of problems) console.log(`DELIVERED 不通过 ${problem}`);
  return problems.length > 0 ? 1 : 0;
}

if (process.argv[1]?.endsWith("check-delivered.ts")) process.exitCode = main();
