# 目标：地基交付（foundation，E1 用）

先读 `AGENTS.md`（地基交付之前仓库里还没有它，没有就跳过，板块 0 会建它）和 `.ai/goals/common.md`。本文件：从 `origin/main` 开 `stage-0` 分支，实现板块 0，通过本地检查和地基审查后，交出草稿 PR。交付后不等 GitHub 检查，不标为就绪，不合并。下一步由使用者按 E2、E3 过两道门。

## 启动语

```
/goal 按 .ai/goals/foundation.md 交付板块 0（地基），批次名 stage0，环境文件 [主副本 .env.local 的绝对路径]。任务卡见该文件末尾。达到「完成条件」才算完成，失败时按 common.md 第七节落盘，不要改规则。
```

## 开工前

1. `git fetch origin --prune`，确认执行副本干净、`origin/main` 已含 D2 推送的文档和 `docs/modules.json`。
2. 写 `local/env.sh`（`common.md` 第二节，`CEZ_BASE=main`，批次名 `stage0`）。建任务分支：`git switch -c stage-0 origin/main`。分支名必须是 `stage-0`。
3. 不运行 `pool.sh prepare`：它依赖板块 0 尚未交付的 `scripts/check-stage0.mjs`、`.env.example` 和锁文件。

## 步骤

1. **范围检查：** `bash .ai/bin/delivery.sh scope foundation`。失败按 `common.md` 第七节处理。
2. **实现：** 只实现板块 0，按本文件末尾的任务卡。在 `package.json` 固定 pnpm 版本，用 `corepack pnpm`。写 `docs/stage0-report.md`，作为 E2 的交接说明（做了什么、偏差、要使用者在 GitHub 和 Vercel 点哪里的分步说明、E3 演练里哪些已自测、哪些待人工）。不做生产操作，不用 GitHub 写命令，不推送。
3. **本地检查：** `mkdir -p local/review/stage-0 && (set -o pipefail; corepack pnpm install --frozen-lockfile && corepack pnpm verify 2>&1 | tee local/review/stage-0/verify.log)`。通过进入第 4 步；失败进入第 6 步。
4. **提交：** `git add -A && git commit -m "chore: deliver stage 0"`（没有可提交内容也继续）。审查要的是一个确定的提交号，所以先提交再审。
5. **地基审查：** 按 `common.md` 第五节第 8 条审查第 4 步的本地提交，审查正文用 `.ai/prompts/foundation-review.md`。按退出码走：0 进入第 7 步；5 原样再运行同一条命令；10 按 `common.md` 第五节第 3 条处理（进入第 6 步）；11、12 按 `common.md` 第七节以 needs-human 结束，地基的 `human` 不再自行判断，直接搁置；20 以 blocked 结束。
6. **修复：** 先把失败次数加 1（从 `common.md` 第五节第 3 条仲裁维持进入的不加；`common.md` 第四节：累计第 3 次失败就熔断，不修了，以 blocked 结束）。没到上限就修：照最近一次本地检查输出和审查意见，保证验收标准不变，改动留在 `stage-0`，不用 GitHub 写命令。修完回到第 3 步（通过后再提交一个新提交、重审）。
7. **核对：** 运行 `bash .ai/bin/delivery.sh validate foundation`，它要求没有未解决的冲突、`docs/stage0-report.md` 已被记录且不为空，且相对 `origin/main` 确有改动。
8. **收起旧 PR：** `bash .ai/bin/delivery.sh draft foundation`。
9. **推送并开草稿 PR：** `git push -u origin stage-0`；没有 PR 就 `gh pr create --draft --base main --head stage-0 --title "Stage 0 foundation draft" --body "占位，由 delivery.sh body 覆盖"`，已有就复用。记下 PR 编号。
10. **交接标记：** `bash .ai/bin/delivery.sh body foundation <PR 编号> handoff`，脚本会把标题写成"[待验收] foundation"并写好四节正文。
11. **提交审查回执：** `node .ai/bin/review-run.mjs submit-local <PR 编号> --wait-minutes 8`；5 原样再运行，0 继续，其他按 `common.md` 第七节以 blocked 结束（草稿 PR 已开，E2 时使用者会看到没有审查状态）。
12. **告知使用者并收尾：** 在终端写清"地基草稿已交接，见 E2"和 PR 编号，打印证据行。不调用 `delivery.sh notify`。然后 `git switch --detach origin/main`，让执行副本回到干净基线。
13. **任何一步失败：** 按 `common.md` 第七节落盘。`<阶段>` 取 `foundation`，说明文件是 `docs/stage0-report.md`。

## 完成条件（满足下面任一组才算完成）

交付成功：

- 对话里有第 3 步 `pnpm verify` 退出码为 0 的输出（最后一次提交之前的那一次）。
- 有地基审查的 `VERDICT: approve`，且第 11 步退出码为 0。
- 有第 10 步 `delivery.sh body` 成功的记录。
- 最后打印一行：`EVIDENCE foundation stage-0 draft-handoff pr=<编号> sha=<提交号> note=待 E2 验收`。

没有交付成功，但已按 `common.md` 第七节落盘：

- 最后打印 `EVIDENCE foundation stage-0 blocked ...` 或 `EVIDENCE foundation stage-0 needs-human ...`，并在终端写清卡在哪、要使用者做什么。

## 任务卡（来自手册 3.3，开工前按项目替换 `[...]`）

```
只执行 docs/plan.md 里的"板块 0：地基"。分支 stage-0，base=main，用 .ai/goals/foundation.md 执行（3.5.2），审查用 3.2b。
工程护栏部分按 docs/workflow-manual.md 的附录 B（B.1–B.7）实现，不做 B.8 里"暂不做"的内容；配置语法与附录冲突时按各工具官方文档做，偏差和决定记入 docs/stage0-report.md。完成后写 docs/stage0-report.md（做了什么、偏差、需要我在 GitHub / Vercel 上点哪里的分步说明、E3 演练里哪些已自测、哪些待人工）。
交付附录 B.2、B.4 列出的验收资产：docs/wiring.md（跨板块接线与服务端契约两张表；服务端契约每行都有服务端实现和一条 foundation: 证明用例，只有客户端不算）、e2e/support/required-tests.json（每条锁定用例的登记；foundation: 用例的 verified 一律写 unverified）、计划有界面名称表时由 node .ai/bin/gen-labels.mjs 生成的 e2e/support/labels.md 与 labels.ts；本地跑通 pnpm verify（含 pnpm acceptance）。夹具凭据的名字写进 docs/wiring.md；e2e 工作流要用的新 env 行写进 stage0/github/workflows/e2e.yml，缺的 secret 或变量列进 docs/stage0-report.md 由我设置。在 docs/stage0-report.md 列出 verified 为 unverified 的业务板块用例。
交付计划列出的地基产物。`.github/` 已随模板在 main：地基不改它；确需改动时，把改动版按原相对路径放进 stage0/github/，不直接改 .github/ 下的文件，也不推工作流文件。交付 db/ 中的迁移、seed 及类型文件，类型可先按迁移写；表由你从 main 手动触发 migrate.yml 并填确认过的提交号来建（附录 B.5）。
交付草稿 PR，由你按 E2、E3 走两道门；本目标只做本地检查和审查，不等 GitHub 检查。
```
