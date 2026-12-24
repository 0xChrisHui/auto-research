// 用法：node .ai/bin/integration-proof.mjs <上游板块的合并提交号> [...]
// 在执行副本的仓库根目录运行。读取 origin/integration 的最新提交（tip），
// 核对它是否含这些合并提交，并给出该提交上的全量 e2e 结论。
// 输出一行 JSON：{ "tip": "<40位>", "fullE2e": null | { "sha", "outcome", "workflowRun" }, "contains": ["<40位>", ...] }
//   fullE2e 为 null：还没有可核对的结果，继续等。
//   outcome 为 green：通过；red：失败，按 .ai/goals/module.md 第二节处理。
// 退出码 0：已输出结论。非 0：读取或核对失败，不要当作通过。
import { openForge } from './batch-io.mjs';

try {
  const forge = openForge(process.cwd());
  console.log(JSON.stringify(forge.integrationProof(process.argv.slice(2))));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
