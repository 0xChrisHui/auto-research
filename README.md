由 auto-dev-for-novice 自动生成，请勿直接修改
<!--@local-->

# 新项目模板（本地 `/goal` 版）
<!--@/local-->

<!--@cloud-->
# 新项目模板
<!--@/cloud-->
<!--@local-->
**第一次用，先看 [START.md](START.md)**：解压、改文件夹名、五步开工。
<!--@/local-->

<!--@cloud-->
这是 `auto-dev-for-novice` 的新项目模板。它由源仓库的 `template/` 目录自动同步而来，**只改源仓库里的 `template/`，不要直接改本仓库**。
<!--@/cloud-->
<!--@local-->
开发直接在你自己的电脑上进行，用支持 `/goal` 的 AI 命令行（已知 Codex、Claude Code）连续推进。需求到计划、两道门、GitHub 规则集和 CI 守卫、独立审查、自行决定与搁置、熔断、附录 B 护栏都在。适合相对简单的 Web 项目：板块不多、不涉及大量支付、不交付给客户（手册第 0 节）。只是页面、脚本、小工具的话，不需要这套模板，见 START.md 的"适合做什么"。
<!--@/local-->

<!--@unset-->
## 开发方式：到 C2 末尾再定

这份模板同时带着两种执行方式：**云端版**（云服务器 + Cezar，无人值守，适合板块多、涉及支付、要连续多晚的项目）和**本地版**（你的电脑 + `/goal`，适合相对简单、你能在旁边的项目）。

**不用一开始就选。** 取到模板、配好身份、在对话里说出需求原话（AI 替你写进 `docs/requirements.md`）之后，直接从 C1 做起。到 C2 末尾技术方案定下来了，AI 按 `prompts/P-C2-executor.md` 看方案推荐一种，说理由和你要准备什么；你回"好"（或点名另一种）它才定型、提交，已有远程仓库才推送；回得不清楚它会再问。已经想好了的，随时说"我要云端版"或"我要本地版"可以提前定。GitHub 仓库默认先不建，取模板时不问：解压得到的模板到 D1 之前再用选择题定私有还是公开，再建并推送；用 Use this template 建项目，或用本机工具 `new-project` 建项目，仓库在这之前就有了，但都不会替你选开发方式。

定型时运行一次 `node .ai/bin/set-executor.mjs cloud` 或 `node .ai/bin/set-executor.mjs local`（项目的第一个提交要是模板原样，解压来的先 `git init` 并提交，原件包从那个提交取）：删掉另一边独有的文件，剔除另一边的手册和提示词段落，写下 `.ai/executor`，也会把 `prompts/P-C2-executor.md` 清空成一行说明。定好后想换，运行 `node .ai/bin/set-executor.mjs switch <cloud 或 local>`，见手册 B1"切换开发方式"。

执行器和开发档位是两回事：开发档位在 C1 开头用 `prompts/P-C1-tier.md` 和 AI 对话选，记在 `docs/tier.md`，以后可以由你主动调整。

<!--@/unset-->
## 里面有什么

| 位置 | 内容 |
|---|---|
<!--@cloud-->
| `.gitignore` | 忽略 `.env*`（保留 `.env.example`）、`*.local`、依赖、构建产物、本机工具状态；`/local/` 也忽略，参考资料放 `local/materials/`（不会提交） |
| `docs/workflow-manual.md` | 瘦身版手册：行动清单、阶段视图、正文 §0～§4、§7、附录 B、附录 C（实战教训索引） |
<!--@/cloud-->
<!--@local-->
| `START.md` | 解压改名后的五步开工、常见卡点 |
| `.gitignore` | 忽略 `.env*`（保留 `.env.example`）、`*.local`、依赖、构建产物、本机工具状态；`/local/` 放台账、审查材料等本机运行产物，参考资料放 `local/materials/`（不会提交） |
| `docs/workflow-manual.md` | 瘦身版手册：行动清单、阶段视图、正文第 0～4 节、第 7 节、附录 B、附录 C（实战教训索引） |
<!--@/local-->
| `docs/design-references/` | 随模板提供 Apple 设计分析、Ant Design 官方规范和来源说明，按页面类型读取 |
| `docs/field-notes.md` | 实测记录：第一、二节已按手册 3.5.5 列好要验的项，每行都要写结果或到期点；手册里所有"记进 `docs/field-notes.md`"都指向它 |
| `docs/review-risks.md` | C2、C3 评审预警的风险登记：每条落到一条演练或验收，关闭要有证据 |
| `docs/tier.md` | 开发档位记录：C1 开头选档时填写，以后调档也记在这里 |
| `docs/reply-style.md` | AI 回复规范：结论先行、不暴露内部过程、只列要你做的事、决定做成选择题、自动推进；AI 开工第一件事读它 |
| `docs/explain/` | 选档位（`tier.md`）、定开发方式（`executor.md`）的技术细节，对话里只给前两层，你追问才给第三层 |
<!--@cloud-->
| `docs/requirements.md` | 粘贴你需求原话的地方（别写隐私） |
| `docs/intake-checklist.*` | 接入清单的格式说明、JSON Schema 和样例（`.sample.json` 及由它生成的 `.sample.md`）；项目里的清单只手写 `intake-checklist.json`，`.md` 由 `.ai/bin/intake_md.py` 生成 |
<!--@/cloud-->
<!--@local-->
| `docs/requirements.md` | 粘贴你需求原话的地方（本仓库默认公开，别写隐私） |
| `docs/intake-checklist.*` | 接入清单的格式说明、JSON Schema 和样例（`.sample.json` 及由它生成的 `.sample.md`）；项目里的清单只手写 `intake-checklist.json`，`.md` 由 `.ai/bin/intake_md.py` 生成 |
<!--@/local-->
| `docs/fix-entry.md` | 验收后"说一句问题就返修"的入口说明（不是提示词） |
| `docs/waivers.md` | 豁免登记：被跳过或暂时放宽的门项、理由、到期和批准人（只由你批准；本版只是记录，不改变任何检查） |
| `docs/changes.md` | C3 定稿后的需求变更单：先登记、你批准，再并回 `docs/plan.md` |
| `docs/ops/authorizations.md` | 授权清单：允许什么、永远不允许什么、预授权、盯批次时可以不问就做的降级动作；只由你写，AI 每个会话开头读 |
| `prompts/` | 手册里的 22 条提示词，加 3 条自拟提示词，见 `prompts/README.md` |
<!--@local-->
| `.ai/goals/` | **核心**：`/goal` 读取的目标文件（公共规则、冒烟、地基、板块与返修、总报告） |
| `.ai/bin/` | 检查与交付脚本（bash）：等检查、合并、冒烟、集成测试核对等；另有 `open-file.mjs`（自动打开要你读的文件）、`questionnaire-html.mjs`（把带"我的想法："的 md 做成浏览器里的填写页，填写内容写回 md）、`file-perm.mjs`（核对 `.env.local` 只有你能读，Windows 用 icacls）、`secret-paste.mjs`（要你填密钥时开一个只要粘贴的文本文件，填完写进 `.env.local`）、`slim.mjs`（计划定下不走模板 D～G 流程时，清掉用不上的模板文件） |
| `.ai/prompts/` | 审查提示词、"必须你"清单、总报告提示词 |
| `.github/` | 受保护路径清单、CI 工作流和守卫脚本（GitHub 上的硬关卡） |
<!--@/local-->

## 只有模板，能走到哪一步

不需要源仓库，也不需要 `tools/` 下的本机工具：用 GitHub 的 Use this template（或 `gh repo create --template`）建项目，说出需求后从 C1 走到 C5（C2 末尾 AI 按方案推荐开发方式，你回"好"后定型），接入清单用模板自带的 `.ai/bin/validate_intake.py` 校验通过。

开始前（B1 就要）：GitHub 账号（走 `gh` 命令行建仓还要 `gh` 已登录）、Git、Node 20 以上（本地版要 24.13 以上的 24.x）、Python 3.10 以上、一款 AI 命令行。

从 D 阶段起要用你自己的账号和服务，模板给不了：

<!--@cloud-->
- Vercel、数据库服务的测试项目；私有仓库要 GitHub Pro（规则集才生效）；
- 一个机器账号：极简、标准档它会进规则集的越过名单，用只授权这个仓库、带到期日的细粒度令牌；高保障档它不能合 `main`；
- 一台云服务器，装好 Cezar（手册 A1、3.5.1）；一个通知渠道（如 Telegram bot）。
<!--@/cloud-->
<!--@local-->
- Vercel、数据库服务的测试项目；GitHub 仓库公开免费，私有仓库要 GitHub Pro；
- 一台能长时间开着的电脑，和支持 `/goal` 的 AI 命令行（手册 A1、3.5.1）；
- 选高保障档时，给 AI 单独开一个 GitHub 账号，否则"AI 不能合 `main`"只是约定。
<!--@/local-->

<!--@cloud-->
开跑前体检 `preflight --pre-run` 是源仓库 `tools/` 下的可选工具，要读你本机的 SSH 配置去查服务器；没有它就照手册 D1 门禁和 F1 离开前的清单逐条人工核对。
<!--@/cloud-->
<!--@local-->
源仓库 `tools/` 下的 `preflight` 目前按云端版写（要 SSH 到服务器），本地版用不上；照手册 D1 门禁和 F1 离开前的清单人工核对。
<!--@/local-->

<!--@cloud-->
## 怎么用
<!--@/cloud-->
<!--@local-->
## 已知限制
<!--@/local-->

<!--@cloud-->
用 GitHub 的模板功能建新项目（把尖括号里的内容换成你自己的）：

```
gh repo create <新项目名> --template <模板仓库所有者>/auto-dev-for-novice-template --private --clone
```

先读 `docs/workflow-manual.md` 的行动清单，再在对话里说出需求原话（AI 替你写进 `docs/requirements.md`），然后从 C1 开始（模板已经带好盘点 `docs/template-inventory.md`，不用现场盘点）。

## 哪些东西还没有实跑过

下面这些已经在模板里，但**本版没有在真实项目里跑过**。用之前按手册 A2、D3 核对，实跑结果记进项目的 `docs/field-notes.md`；各产物的实跑登记见手册 3.10"实跑状态"：

- `.ai/cezar/workflows/`：四张工作流图
- `.ai/bin/`：检查与提交脚本（含池位与环境准备脚本 `pool.sh`）
- `.ai/prompts/`：审查提示词、`must-human.md`
- `.github/workflows/` 和 `.github/protected-paths.txt`：受保护路径与 CI 工作流
<!--@/cloud-->
<!--@local-->
- **整套没有实跑验证过**；`.ai/bin/` 的大部分脚本在 Ubuntu 上跑过，但用 `/goal` 在本机驱动是第一次。冒烟和验证顺序见手册 3.5.5，结果记进 `docs/field-notes.md`。各产物的实跑登记见手册 3.10"实跑状态"。
- 目标文件靠模型自觉遵守；GitHub 规则集和 CI 守卫是唯一的硬关卡（手册 3.5"已知代价"）。AI 用的是你自己的 GitHub 登录，防直推 `main` 靠规则集的"仅限 PR"绕过模式。
- 会话和你是同一个系统用户，隔离较弱（手册 3.5.1"隔离"）。
- 脚本是 bash：Windows 用 Git for Windows 自带的 Git Bash（另装 `jq`），不需要 WSL2，整条流程在 Git Bash 下还没有实跑验证【待验证】；macOS 需要 GNU coreutils。
<!--@/local-->

## 不在这里的

本机工具不在模板里：开跑前体检 `preflight`、建项目工具 `new-project` 和模板发布工具在源仓库 `auto-dev-for-novice`（和模板仓库同一个所有者）的 `tools/` 下，都是可选的。没有它们也能走完全流程：建项目用 GitHub 的 Use this template，开发方式到 C2 末尾定（运行 `set-executor.mjs`），体检照手册 D1 门禁和 F1 离开前的清单逐条人工核对。接入清单的校验、生成和排程脚本例外，它们随模板放在 `.ai/bin/`。模板里不含任何令牌、登录态或个人信息。
