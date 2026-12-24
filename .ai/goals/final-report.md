# 目标：批次总报告（final-report，F1 批次收尾用）

先读 `AGENTS.md` 和 `.ai/goals/common.md`。本文件：从交付分支（`node .ai/bin/delivery-base.mjs` 的输出）新建 `report/<日期>` 分支，读本批摘要和各 PR，写 `docs/run-report.md`，交一个草稿 PR。你的唯一产物是 `docs/run-report.md`。不改任何别的文件，不合并别的 PR；本报告 PR 只在第 8 步经 `merge-pr.sh` 合并。

通常由 `module.md` 的批次收尾调用；也可以单独启动。

## 启动语

```
/goal 按 .ai/goals/final-report.md 交批次 [批次名] 的总报告，日期 [YYYY-MM-DD]。达到「完成条件」才算完成；失败时批次摘要必须原样保留，不要改规则。
```

## 步骤

1. **准备：** `git fetch origin --prune`，写 `local/env.sh`（`common.md` 第二节，`CEZ_BASE` 写成 `node .ai/bin/delivery-base.mjs` 的输出，退出 1 就停下告诉使用者），`git switch -c report/<日期> origin/$CEZ_BASE`。分支名必须是 `report/YYYY-MM-DD`。运行 `bash .ai/bin/delivery.sh scope report`。失败就按 `common.md` 第七节处理（`<阶段>` 取 `report`）。
2. **写报告：** 先 `bash .ai/bin/report-facts.sh install --from local/batch/<批次>-facts-v<N>.md`（`N` 取最大的那个；没有事实表文件就先按 `module.md` 第五节生成）。再严格按 `.ai/prompts/final-report.md` 写叙述，事实表那一段原样保留。`install` 会记下此刻的提交作为起始提交。写完运行 `bash .ai/bin/report-facts.sh check --from <同一个文件>`；不通过（包括你自己执行过 `git commit`、起始提交之后有改动 `docs/run-report.md` 以外文件的提交），或你写不出叙述，就运行 `bash .ai/bin/report-facts.sh reset --from <同一个文件>`（回到起始提交，只交事实表）。不改其他文件，不用 GitHub 写命令，写叙述时不提交（提交是第 3 步）。
3. **提交：** `git add docs/run-report.md && git commit -m "docs: deliver unattended run report"`。
4. **核对：** `bash .ai/bin/delivery.sh validate report`。它要求变更只有 `docs/run-report.md` 一个文件，起始提交之后的每个提交都只动这个文件，已提交的事实块与 `install` 存下的一致。
5. **收起旧 PR：** `bash .ai/bin/delivery.sh draft report`。
6. **推送并开草稿 PR：** `git push -u origin report/<日期>`；没有 PR 就 `gh pr create --draft --base "$CEZ_BASE" --head report/<日期> --title "Draft unattended run report" --body "占位，由 delivery.sh body 覆盖"`。记下 PR 编号。
7. **交接标记：** `bash .ai/bin/delivery.sh body report <PR 编号> handoff`。
8. **等检查并合并：** `bash .ai/bin/wait-checks.sh <PR 编号> 8`（AI 命令行单条命令有时限，同 `module.md` 第四节第 11 步：每次最多 8 分钟，结果文件第一个词是 `timeout` 且累计不到 40 分钟就再跑一次）；退出 0 后运行 `bash .ai/bin/merge-pr.sh <PR 编号>`。0：终端写"总报告已合入 <交付分支>，PR #<编号>，请看 docs/run-report.md"。5：等 1 分钟原样重跑，累计 20 次仍是 5 按下一种处理。其他退出码，或 `wait-checks.sh` 没通过：终端写"总报告已交，PR #<编号>，没能自动合并：<merge-pr.sh 打印的 next，或检查没过>"，不重试、不改规则，报告仍算交付成功。不调用 `delivery.sh notify`。
9. **任何一步失败：** 按 `common.md` 第七节落盘（`<阶段>` 取 `report`，没有说明文件，原因记入台账备注和 `delivery.sh log`）。**`local/batch/<批次>-summary.md` 必须原样保留**，`local/batch/<批次>-facts-v*.md` 同样保留，终端里指向它，使用者靠它也能完成 F2。
10. 完成后切回干净的 `origin/$CEZ_BASE`：`git switch --detach origin/$CEZ_BASE`。

## 完成条件

交付成功：

- 对话里有第 4 步 `delivery.sh validate report` 成功、第 7 步 `delivery.sh body report` 成功的记录，以及 `report-facts.sh check` 或 `reset` 成功的记录。
- 最后打印：`EVIDENCE report <日期> merged pr=<编号> sha=<合并提交号> note=已自动合入`；没能自动合并时打印 `EVIDENCE report <日期> draft-handoff pr=<编号> sha=<提交号> note=没能自动合并：<原因>`。

没有交付成功，但批次摘要完好：

- 对话里有失败的那一步和原因，并打印 `EVIDENCE report <日期> blocked pr=none sha=none note=批次摘要在 local/batch/<批次>-summary.md`。
