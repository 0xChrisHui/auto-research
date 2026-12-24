# .ai/：执行层

整套说明见 `docs/workflow-manual.md` 的 3.5。受保护路径（`.github/protected-paths.txt` 的 `^\.ai/`）：日常板块不改这里的任何文件。

| 目录 | 内容 | 谁读 |
|---|---|---|
| `goals/` | `/goal` 读取的目标文件：`common.md`（公共规则）、`smoke.md`（D3 冒烟）、`foundation.md`（E1 地基）、`module.md`（F1 整批、F2 返修）、`final-report.md`（总报告） | `/goal` 会话 |
| `bin/` | 检查与交付脚本（bash）：`pool.sh`（`prepare` 准备环境，其余子命令管主副本的池位）、`wait-checks.sh`、`ci-red.sh`、`automerge.sh`、`wait-merged.sh`、`integration-pr.sh`、`delivery.sh`、`smoke.sh`、`integration-proof.mjs`、`integration-head.mjs`、`real-chain.mjs`、`classify-failure.mjs`、`health-probe.mjs`（判红前的健康探针）、`ci-infra.sh`、`infra-wait.sh`、`review-run.mjs`、`run-report.mjs`、`report-facts.sh`、`trusted-export.mjs`（可信副本导出，审查脚本与合并前核对用）、`status.mjs`（一行状态，3.5.4）、`debt.mjs`（审查遗留台账，F2、G2 的门用）、`approvals.mjs`（预审摘要与批量决定）、`failure-title.sh`、`claim.mjs`（认领看板）、`merge-pr.sh`（合并入口）、`delivery-base.mjs`、`trusted-run.sh`、`waivers-check.mjs`（F1 开跑前的豁免核对）、`session-prompt.mjs`（生成会话提示词）、`gen-labels.mjs`、`acceptance-lib.mjs`、`required-tests.mjs`、`spec-lint.mjs`、`contract-matrix.mjs`、`ref-verify.mjs`；`batch-state.mjs`、`batch-io.mjs` 是公用函数库，被 GitHub 守卫、`check-modules.mjs`、`approvals.mjs`、`status.mjs`、`integration-proof.mjs`、`integration-head.mjs`、`real-chain.mjs` 等引用，不能删（详见手册 3.5.2） | `/goal` 会话、GitHub 守卫 |
| `prompts/` | 审查提示词（`module-review.md`、`foundation-review.md`、`review-output.md`、`strict-review.md`、`maintainer-review.md`、`review-arbitrate.md`）、会话提示词模板（`session-module-fix.md`、`session-foundation-fix.md`、`session-reviewer.md`，由 `session-prompt.mjs` 填写）、"必须你"清单（`must-human.md`）、总报告提示词（`final-report.md`） | 审查用的 AI 命令行；写总报告和判断"必须你"的会话；人另开的会话（经 `session-prompt.mjs` 生成） |

脚本里的 `CEZ_` 前缀变量只是脚本入参，由目标文件设置（见 `goals/common.md` 第二节）；`delivery.sh` 的 `notify` 操作本地不用。
