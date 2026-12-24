# 本地 /goal 公共规则（四份目标文件共用）

> 来源：手册 3.5.2。本文件是 `smoke.md`、`foundation.md`、`module.md`、`final-report.md` 共用的规则：步骤、计数规则和终态。标【待验证】的点，按手册 3.5.5 在首次冒烟时核对，结果记进 `docs/field-notes.md`。
>
> 使用方式：每份目标文件开头都要求你先读本文件。启动语里的 `[...]` 由使用者换成实际值。

## 一、你在哪里，能做什么

- 你在"执行副本"里：专供 `/goal` 使用的仓库副本，不是使用者平时改文件的那一份。每个任务从 `origin/<base>` 新建分支，任务结束后回到干净的 `origin/<base>`。
- 只改本任务分配的目录和文件。受保护路径不碰（`.github/protected-paths.txt`，`AGENTS.md` 第 1 节）；本板块名下的追加迁移按 `AGENTS.md` 第 1 节"公共区域"一条可以新增。
- 只用测试环境。不碰 `main`、`production` 分支，不 rebase，不强推，不用 `--no-verify`。
- GitHub 写操作只用目标文件指定的 `.ai/bin/` 脚本，以及 `gh pr create`、`gh pr edit`；第四节网络类基础设施红时，还可以用 `gh run rerun <运行编号> --failed` 重跑一次。不要自己执行 `gh pr merge`（尤其不要带 `--admin`）、`gh api` 去改规则集、仓库设置或别人的 PR。
- 不打印、不写入任何令牌或密钥。不向 `main`、`production` 推送，也不修改它们的规则集。**本仓库默认公开**：决策文件、说明文件、PR 正文、报告里不写密钥、令牌、账号、服务器地址、真实域名和用户隐私，需要时写"见密码管理器"。
- 遇到未授权的命令、缺少的账号或权限、需要你亲手点网页的事：不要绕过，按第七节记录，该做的做完后停在这里告诉使用者。
- 开发档位以 `docs/tier.md` 为准（`AGENTS.md` 生成之前也一样）：开工前读"当前档位"，按手册第 3 节"三档对照"做，不改这个文件，改它的 PR 不自己合并。
- 授权范围以 `docs/ops/authorizations.md` 为准，按其中的判断顺序核对：先看"永远不允许"，再按删数据的三路分流（删表、删列、清表只经附录 B.5；测试环境的行数据先备份、读回核对再删，不用登记；生产行数据要有预授权的一行），再看"预授权"和"允许什么"的条目；没写、未生效、已到期、已撤销、超出范围或上限的，都按"必须你"问使用者；删数据先备份再删。

## 二、环境变量（写进 `local/env.sh`，每条脚本命令前都 `source` 它）

很多 AI 命令行每执行一条命令就是一个新的 shell，`export` 过的变量不会保留。所以变量写进文件 `local/env.sh`（被 Git 忽略），**每条调用 `.ai/bin/` 脚本的命令都写成 `source local/env.sh && bash .ai/bin/…`**。本文件和各目标文件里的脚本命令为了好读省略了这个前缀，实际执行时必须加上。`.ai/bin/` 里的脚本用这些变量名作入参：

```
export CEZ_BASE=[任务基线：integration / main / smoke-base]
export CEZ_BRANCH="$(git branch --show-current)"
export CEZAR_WORKTREE_ENV_FILE=[主副本的 .env.local 的绝对路径]
```

- `CEZ_BRANCH` 在 `source` 时现算，所以换分支后不用改文件；`CEZ_BASE` 随任务类型改（板块和返修 `integration`，地基 `main`，冒烟 `smoke-base`，报告 `integration`）。
- 批次名只含小写字母、数字和短横线，用在台账和摘要的文件名里。地基用 `stage0`，冒烟用 `smoke`。
- 脚本是 bash 脚本：Windows 上由 Git Bash 的 bash 运行（不需要 WSL2），`gh auth login` 也要在 Git Bash 里做一次（手册 3.5.1）。环境文件路径要写成 Git Bash 认得的形式（例如 `/e/Projects/<项目名>/.env.local`），不要写 `E:\…`。仓库放在普通 Windows 磁盘即可，路径尽量不含中文和空格。

## 三、状态写在文件里，不写在对话里

- **台账：** `local/batch/<批次>-ledger.md`，格式见 `module.md`。`local/` 被 Git 忽略，不进仓库。每次状态变化，先写台账，再做下一步。更新时写临时文件再替换，不要边写边读。
- **决策文件：** `docs/decisions/<板块ID>.md`，只写自己的板块，不共写同一文档。
- **任务名：** 板块用 `<板块ID>`，返修用 `<板块ID>-fix-<序号>`，不含空格，用在文件名、PR 标题、`local/review/<任务>/` 和证据行里。
- **`local/` 必须被忽略：** 开工第一件事运行 `git check-ignore -q local/`。不通过就停下，告诉使用者在主副本的 `.gitignore` 补上 `/local/`（它是受保护文件，不要自己改）：否则 `git add -A` 会把台账和审查材料提交进 PR。
- **证据行也写文件：** 每个终态的证据行，除了打印在对话里，也追加写进 `local/batch/<批次>-evidence.md`。完成判定前，把这个文件里的全部证据行在对话里重新打印一遍：上下文被压缩后，早先的证据行可能已不在对话里。
- **重读规则：** 每个任务开工前、上下文被压缩后、会话被中断又恢复后，先重读 `AGENTS.md`、本目标文件、本文件和台账，再继续。以文件为准，不凭对话里的记忆。

## 四、计数规则

| 计数 | 什么时候加 1 | 上限 | 到上限怎么办 |
|---|---|---|---|
| 失败 | 每次要进入"修复"步骤之前：本地检查失败、CI 红、审查要求修改、合基线冲突；以及合并后落后、冲突或合并没有被确认、要重新排队之前 | 累计第 3 次失败时熔断，不再修复也不再排队（手册各处写的"第 3 次失败即熔断"就是这一条，等于最多修复 2 轮） | 按第七节，以 blocked 结束该任务 |

- 第六节自行决定之后进入的修复，不占失败次数。
- 第五节第 3 条里没有一条复现、经仲裁维持之后进入的修复，也不占失败次数。失败次数只在"修复"段开头加，别处都不加。
- CI 只是超时没有出结果，或查询出错：不算失败，也不浪费失败次数，直接按第七节以 blocked 结束。
- 基础设施红：`ci-infra.sh` 按 `classify-failure.mjs` 的分类判定（类别在 `$(git rev-parse --git-path cezar-ci-class)`，最近的事件用 `node .ai/bin/classify-failure.mjs --show <PR 编号> <提交号>` 看）。额度类：不算失败，不改代码，按第六节第 2 步以 needs-human 结束（`.ai/prompts/must-human.md` 把它列为搁置）。槽位、网络类：不算失败，不改代码，按 `module.md` 第 11 步等待并重跑，每个任务最多 6 次，次数写在台账备注 `infra=<次数>`；用完也以 needs-human 结束。两种结束都在说明里写类别、检查名和运行编号（日志原文留在 Actions 里，要引用时去掉密钥、地址等敏感内容）。然后本批不再开新任务：这一行的备注写 `infra-paused`，其余"待开工"行保持原状，台账抬头记"因基础设施红暂停于 <UTC 时间>"，打印证据行 `EVIDENCE module <任务> needs-human pr=<编号> sha=<提交号> note=infra-paused`，在终端告诉使用者先查服务商后台的用量和配额，处理好后用同一批次名重新启动（`module.md` 第二节会在台账抬头补"恢复于"）；这是使用者中断之外唯一"没到完成条件就停下"的情形。集成全量 e2e 红（`module.md` 第二节）也先这样分类（集成头没有分类结果时按下面的兜底看日志），额度类不建返修任务。`Vercel` 这一项红时看 `gh pr checks` 给出的说明或链接（它不在自动分类范围）。迁移报 `SQLSTATE 57014`（语句超时：普通迁移每条语句 120 秒，破坏性迁移 600 秒；错误里常写 `canceling statement due to statement timeout`）不是基础设施红：脚本判为 `content`（原因码 `migration-timeout`），不算基础设施等待，不写 `infra=<次数>`，不重跑，也不适用下面"连接超时"的兜底（这是迁移太慢，不是网络），按手册附录 B.5 的排错条目处理（整笔已回滚、业务表一行没删、没留备份，拆开重做）。脚本判为其他类别、但你在失败日志或预览响应里看到额度、资源用尽、连接超时一类的报错原文时，同样不改代码、按额度类处理（脚本判不出的兜底，沿用原规则；`SQLSTATE 57014` 除外）。拿不准是不是基础设施问题的，按普通失败算。
- 失败次数写进台账对应的列，恢复会话后以台账为准。

## 五、独立审查

审查是阻塞关卡：结论由 `.ai/bin/review-run.mjs` 产出，交给 `main` 上的 `independent-review` 工作流核对，工作流在 PR 当前头提交上发 `independent-review` 状态；`merge-pr.sh` 合并前只认这个状态（手册 3.2"审查回执"）。审查者必须是另一个上下文：脚本非交互、只读地调用另一家命令行（本机有 Codex 和 Claude Code 两款、且另一家已试通，手册 A2）；只有一款时按第 6 条。回执用你的 GitHub 登录提交，"审查者是谁"由脚本如实记录，是约定。

1. **审查：** `node .ai/bin/review-run.mjs review <PR 编号> --author <本会话的家族> --wait-minutes 8`。家族：Codex 写 `openai`，Claude Code 写 `anthropic`。脚本核对被审提交（`HEAD` 必须等于 PR 当前提交和 `wait-checks.sh` 记下的提交、工作区干净），备好材料和提示词，在后台调用审查命令行，提交回执并核对签发结果，最后一行打印 `VERDICT: …`。
2. **按退出码走：**
   - 0：`approve`，状态已为成功，进入合并步骤。
   - 5：审查还在后台运行。原样再运行同一条命令，不加失败次数；累计 60 分钟仍是 5，按第七节以 blocked 结束。
   - 10：`changes`，按第 3 条处理。
   - 11：`human`，按第六节判断。
   - 12：改护栏或认不出的大改动，更严清单在两个不同的提交上都要求修改，这一轮仍不通过：按第七节以 needs-human 结束，原因写"更严审查两轮修复后仍未通过"。
   - 20：审查做不了（没有合规的审查者、调用两次都失败、作者家族对不上、工作区不符）：按第七节以 blocked 结束。不要因此换成"自己审自己"。
   - 21：回执提交失败或签发结果不符：按第七节以 blocked 结束。
3. **`changes` 之后先核对复现：** 运行 `node .ai/bin/review-run.mjs repro <PR 编号> --wait-minutes 8`（地基用 `--local-commit` 代替 PR 编号）。脚本在被审提交的独立工作树里逐条运行必修项的 `repro`，只运行 `pnpm vitest run`、`pnpm test`、`pnpm typecheck`、`pnpm lint`、`pnpm exec tsc --noEmit`、`node --test` 这几类且文件在仓库里的，其余记"无法自动核对"。
   - 退出码 0（至少一条复现了）：进入修复，按"修复"段计一次失败。
   - 退出码 10（没有一条复现）：不计失败次数，运行 `node .ai/bin/review-run.mjs arbitrate <PR 编号> --author <本会话的家族> --wait-minutes 8`，由另一次独立的只读调用仲裁。它的退出码 0（至少一条维持）进入修复，**不计失败次数**；10（全部驳回）回到第 1 条在同一提交上重审，驳回的意见会写进下一轮提示词的"已仲裁"一节；11（这个任务已仲裁两次）按第七节以 needs-human 结束；其他按第七节以 blocked 结束。
   - 退出码 5：原样再运行同一条命令（不计失败次数）。
   - 其他退出码：按第七节以 blocked 结束。
4. 审查之后 `HEAD` 或 PR 提交号只要变了，之前的批准就作废，回到第 1 条重审。
5. **材料：** 审查者不联网、不用 GitHub 命令，只读脚本备好的 `materials.md`（PR 描述、各检查状态、改动、预演、同一提交的 e2e 报告）和仓库文件；e2e 报告取不到时材料里写明，清单第 9 条按"无法核对"处理。
6. **同家族审查：** 只有一款命令行、或另一家调用两次都失败时，脚本自动用同一款另起一次全新的非交互调用（回执里两个家族相同），范围按手册第 3 节"同家族审查的适用范围"：标准档的普通板块 PR（标准清单）、非高保障档的地基；改护栏、地基修订、发布、D1 清单、要更严清单的板块 PR 和高保障档的任何 PR 都不行，不满足时退出码 20。回执里出现高风险意见的同家族审查不算数，脚本改找另一家。台账备注标"同家族审查"，总报告照列。
7. **手动审查：** 审查命令被沙箱拒绝时，可以请使用者放行，或改成使用者手动审查：运行 `node .ai/bin/review-run.mjs prepare-manual <PR 编号> --author <本会话的家族>`，把它打印的提示词路径和提交命令原样告诉使用者，请使用者新开一个会话审查、保存回复，并**由使用者自己**运行那条 `submit-manual` 命令。你不替审查者写结论，也不替使用者运行提交命令；台账备注标"手动审查"。使用者告诉你提交完成后，从第 1 条重跑（脚本会认出已签发的批准，直接返回 0）。
8. **地基（`foundation.md`）的特例：** 地基审查时还没有 PR。被审对象是 `foundation.md` 第 4 步的本地提交，运行 `node .ai/bin/review-run.mjs review --local-commit --author <本会话的家族> --wait-minutes 8`，退出码同第 2 条；材料是相对 `origin/main` 的改动、`docs/stage0-report.md` 和第 3 步存下的 `local/review/stage-0/verify.log`；档位不是高保障时允许同家族（本地版的地基，M2 的范围表）。修复追加新提交，提交号变了就重审。草稿 PR 开好后，按 `foundation.md` 的步骤用 `submit-local` 把回执交给签发工作流。
9. **冒烟（`smoke.md`）不用这个脚本**，按 `smoke.md` 第 9 步手工调用、只读最后一行 `VERDICT:`：当前会话是 Codex 且有 Claude Code 时 `claude -p --allowedTools "Read,Grep,Glob,Bash(git diff:*),Bash(git show:*),Bash(git log:*),Bash(git status:*)" --disallowedTools "Edit,Write" < local/review/<任务>/prompt.md > local/review/<任务>/result.md`；当前会话是 Claude Code 且有 Codex 时 `codex exec --sandbox read-only - < local/review/<任务>/prompt.md > local/review/<任务>/result.md`；只有一款就用它自己的那一条。缺失、读不出或格式不对，等于审查失败。参数写法以所装版本的 `--help` 为准【待验证】，实际可用的命令记进 `docs/field-notes.md`。

## 六、需要决定的事：自己选，或搁置

实现、修复或审查（`human` 结论）里出现要决定的事，不要猜，也不要另起一次调用让别人判断，按下面处理。

1. 读 `docs/plan.md`、`docs/questionnaire.md` 和 `.ai/prompts/must-human.md`。本任务需要地基修订或改护栏的，仍按"做不了"搁置，人工单类别写 A 或 B；3.1c 的 A、B 类说的是另开的 PR 由谁放行，不是本任务能自己做的。
2. 如果这件事属于"必须你"清单，或属于两种"做不了"（改数据库结构——本板块为计划明确归给自己的表追加迁移除外——和缺共享契约），或 `must-human.md` 另列要搁置的情形（`spec_suspect`、基础设施红）：按第七节以 needs-human 结束该任务，写明要使用者决定什么、你的推荐，以及"如果你选不做，后面怎么继续"。
3. 否则，且这件事**可撤回、只对测试环境生效**：按计划和问卷的意图，自己选推荐的方案。把这条决定写进 `docs/decisions/<板块ID>.md`，标"AI 代决"，写明问题、选择、理由、备选方案、怎么撤回。然后照决定继续修复。
4. 拿不准属于哪一边，按第 2 步处理（搁置），不要硬选。

## 七、失败落盘（blocked 或 needs-human）

两种模式：`blocked` 是熔断或出错；`needs-human` 是搁置，等使用者决定，**不是终态**：批次不因它收尾，依赖它的任务继续等，不跳过。`<阶段>` 取 `foundation`、`module`、`report` 之一（返修与板块同为 `module`）。阶段 `report` 没有说明文件和草稿，任何一步失败都只做第 8、9、10 步。如果连任务分支都还没建成（范围检查就失败），没有可提交、可推送的东西，也直接做第 8、9、10 步。

1. 记录模式：`bash .ai/bin/delivery.sh mode <阶段> blocked` 或 `needs-human`。
2. 写说明文件（板块：`docs/decisions/<板块ID>.md`；地基：`docs/stage0-report.md`；报告：直接记入台账）。`blocked`：写错误、已经尝试过的办法和下一步。`needs-human`：写要使用者决定什么、你的推荐，以及"如果你选不做，后面怎么继续"；另在说明文件末尾加"## 人工单"一节，八行照手册 3.5.4 的格式写。保持当前工作区原样，不打印凭据。
3. 保留现场并提交：`git add -A && git commit -m "docs: record the delivery blocker"`（说明文件连同已有的改动一起提交，没有可提交的内容也继续），再运行 `bash .ai/bin/delivery.sh validate <阶段> blocker`。`validate` 只看已提交的内容，所以必须先提交。
4. `bash .ai/bin/delivery.sh draft <阶段>`：已有 PR 时先撤销自动合并，转回草稿；没有 PR 就直接通过。
5. 推送：`git push -u origin <分支>`。
6. 没有 PR 就开草稿 PR：`gh pr create --draft --base <base> --head <分支> --title "[未通过] <任务>" --body "占位，由 delivery.sh body 覆盖"`（没有终端时 `gh pr create` 缺 `--body` 会报错）。
7. 运行 `bash .ai/bin/delivery.sh body <阶段> <PR 编号>`，由脚本按模式写好标题和四节正文。
8. 上面任何一步失败，不再重试：运行 `bash .ai/bin/delivery.sh log <阶段>`，把一行记录追加进 `local/batch/blocker-log.md`，并在终端和台账备注里写清失败的那一步。
9. 不调用 `delivery.sh notify`（它依赖云服务器的转发脚本）。本地的"通知"就是：把状态写进台账，并在终端明确告诉使用者"哪个任务、停在哪、要你做什么"。
10. 台账改成"熔断"或"搁置"（搁置不是终态，见第八节），写明原因。切回干净的基线：`git switch --detach origin/<base>`（没提交的改动已在第 5 步提交）。然后回到所属目标文件，继续下一个与它无关的任务。依赖熔断任务的任务标"跳过"，备注"上游未完成：<板块ID>"；依赖搁置任务的任务保持"待开工"，备注"等上游：<板块ID>"。（第四节额度类基础设施红例外：依赖它的行保持"待开工"，回到目标文件后按 `module.md` 第二节"先看暂停"停批。）有认领的，熔断时运行 `node .ai/bin/claim.mjs release --id <claimId> --reason blocked`；搁置时标准、高保障档同样释放，极简档不释放（名额留给它，处理后续做）。

## 八、证据行（`/goal` 的完成判定靠它）

完成判定只看得到对话里出现过的内容，所以每到一个终态，都要在对话里原样打印一行证据，不要只写"已完成"：

```
EVIDENCE <阶段> <任务> <终态> pr=<PR编号或none> sha=<40位提交号或none> note=<一句话>
```

- 板块和返修合并时，另在 `sha=` 前加 `head=<审查批准的提交号>`；`sha=` 填合并提交号（squash 之后它不等于被审的提交号）。其他阶段 `sha=` 填本次推送的提交号。
- 终态取：`merged`、`draft-handoff`、`blocked`、`needs-human`、`skipped`、`reconcile`（台账和 GitHub 对不上，等你处理）。目标文件末尾的「完成条件」逐条引用这些证据行。其中 `needs-human` 和 `reconcile` 是"等你"，不是终态；`module.md` 的完成条件允许会话停在它们上面，你处理后用同一个批次名续做。
