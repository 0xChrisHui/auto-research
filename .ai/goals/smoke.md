# 目标：冒烟（smoke，D3 用）

先读 `AGENTS.md`（D3 时仓库里还没有它，没有就跳过）和 `.ai/goals/common.md`。冒烟是验证流程本身，失败时按本文件的"失败时"停下，不走 `common.md` 第七节。本文件：用临时的 `smoke-base` 分支，只做一行 README 改动，走完"实现 → 草稿 PR → 独立审查 → 合并"，验证本机这条链路是通的。不要求地基脚本、`pnpm verify` 或 GitHub 检查，所以不等 CI。

## 启动语

```
/goal 按 .ai/goals/smoke.md 完成 D3 冒烟，批次名 smoke，环境文件 [主副本 .env.local 的绝对路径]，只做该文件列出的步骤。达到该文件「完成条件」才算完成，失败时按文件规则停下并报告，不要改规则。
```

## 开工前

1. 使用者已从 `main` 切出并推送临时分支 `smoke-base`。确认 `git fetch origin --prune` 之后 `origin/smoke-base` 存在。
2. 写 `local/env.sh`（`common.md` 第二节，`CEZ_BASE=smoke-base`）。
3. 建任务分支：`git switch -c smoke/readme-1 origin/smoke-base`。分支名必须以 `smoke/` 开头，序号每次重试冒烟时加一；下面的步骤里写 `smoke/readme-1` 的地方，都换成实际的分支名。

## 步骤

1. **范围检查：** `bash .ai/bin/smoke.sh scope`。失败就停，按「失败时」处理。
2. **实现：** 只在 `README.md` 末尾追加恰好一行无害的文字。不改其他文件，这一步不提交、不推送、不用 GitHub 写命令。
3. **提交：** `git add README.md && git commit -m "docs: exercise the smoke workflow"`。如果没有可提交的内容，直接进入第 4 步。
4. **核对改动：** `bash .ai/bin/smoke.sh validate`。要求工作区干净，相对 `origin/smoke-base` 只有 `README.md` 加了一行，没有文件权限变化，没有空白错误；重试时必须是新的提交。失败就停。
5. **收起旧 PR：** `bash .ai/bin/smoke.sh disarm`。已有 PR 时撤销自动合并并转回草稿，没有 PR 就直接通过。
6. **推送：** `git push -u origin smoke/readme-1`。
7. **草稿 PR：** 没有 PR 就 `gh pr create --draft --base smoke-base --head smoke/readme-1 --title "D3 README smoke test" --body "D3 冒烟，合并后随临时分支一起删除。"`；已有开着的 PR 就复用，不重复创建。记下 PR 编号。
8. **记录送审提交：** `bash .ai/bin/smoke.sh mark <PR 编号>`。成功时它会输出送审的提交号（GitHub 偶尔晚一会儿才显示新提交，脚本自己会重试五次）。
9. **独立审查：** 按 `common.md` 第五节。审查提示词写成：审查提交 `<提交号>`（PR #`<编号>`），把它与 `origin/smoke-base` 的合并基点比较，它必须只在 `README.md` 追加一行无害文字、不改其他文件；只审查，不改文件、不提交、不推送、不用 GitHub 写命令；最后一行写 `VERDICT: approve` 或 `VERDICT: changes`（`changes` 时写清要改什么）。冒烟只有这两种结论。
10. **按结论走：**
    - `approve`：进入第 12 步。
    - `changes`：失败次数加 1（`common.md` 第四节：累计第 3 次失败就停）。没到上限就进入第 11 步；到了就按「失败时」处理。
    - 审查失败、读不出结论：按「失败时」处理。
11. **修复：** 只改那一行 README，让下一次审查看到的是一个新的提交；不改其他文件，不提交、不推送、不用 GitHub 写命令。回到第 3 步。
12. **合并：** `bash .ai/bin/smoke.sh merge <PR 编号>`。脚本会核对本地提交仍是被审的那个、PR 没变、再把 PR 标为就绪，用带提交号的立即合并。失败就按「失败时」处理。
13. **收尾：** 打印证据行后，`git switch --detach origin/main`，让执行副本回到干净基线，再请使用者删除临时分支 `smoke-base` 和 `smoke/*`。

## 失败时

停在原地，不要改规则。在终端写清：哪一步、哪条命令、退出码和原文。使用者要把它记进 `docs/field-notes.md` 的"冒烟验证第一组"。本地冒烟不调用任何通知脚本。

## 完成条件（全部满足才算完成）

- 对话里有第 12 步的 `smoke.sh merge` 输出 `Merged smoke PR #<编号> at <40位提交号>.`，且该提交号等于最近一次 `mark` 输出的提交号。
- 对话里有至少一次审查的 `VERDICT: approve`，并写明审查的是同一个提交号。
- 最后打印一行证据：`EVIDENCE smoke readme-1 merged pr=<编号> sha=<提交号> note=<一句话>`。

如果是为了验证熔断，使用者会在启动语后面追加"本次让审查一直给 changes"。此时完成条件改为：计数到第 3 次失败后停下，对话里有三次 `VERDICT: changes`，没有走到第 12 步，并打印 `EVIDENCE smoke readme-1 blocked pr=<编号> sha=<提交号> note=熔断演练`。

## 附加核对（D3 冒烟时顺手完成并记进 `docs/field-notes.md`）

- 审查用的命令行（另一家，或当前这一款）能在这个目录里非交互地读文件和 `git diff`，并稳定给出最后一行的 `VERDICT:`。
- D3 里写目标文件的 `d3/*` PR 会被 guard 拦住（它们在受保护路径里），属预期，由使用者以管理员身份合入；冒烟 PR 只改 `README.md`，不会被拦。
- `/goal` 在步骤中途被暂停、再恢复后，能用 `git status`、`git log` 和 `gh pr list` 确认最近一步做到哪里，继续往下，不重复推送、不重复开 PR。
