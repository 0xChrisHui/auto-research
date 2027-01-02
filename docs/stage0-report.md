# 地基（stage-0）交接报告

## 现状

**地基代码写完，`verify`、密钥扫描、构建和地基端到端测试在本机通过（模板自测有失败，见"已知问题"）；另一模型家族还没审，CI 和预览上的检查也还没跑。**

- 本次实现步骤到了 4 小时时限被终止，图走了"受阻"分支。经过见 [stage0-fixes/2027-01-02-1.md](stage0-fixes/2027-01-02-1.md)。
- 本步之后由工作流推送 `stage-0` 并开草稿 PR（标题带"[未通过]"）。
- 测试库里还没有地基的表。

## 接下来（按顺序）

1. **先处理一项只在驾驶舱里说明的安全事项**（不写进公开仓库）：见本任务 Assets 里的说明和最后一条消息。
2. **加两个仓库变量**（下文第 1 步）。不加，审查回执会因为认不出提交者被拒，返修任务会再次停下。
3. **把地基改过的 CI 文件合进 `main`**（下文第 2 步）。不做，建表时演练库没有 pgvector，会失败。
4. **发一次地基返修任务拿审查**（下文第 3 步）。
5. 审查过了，按标准档走 E1b、E1c，再走 E2、E3。

## GitHub、Vercel 上点哪里

授权清单 A6～A10 的 E 阶段托管开着：第 1、4、5 步里不带"只能你"的项可以交给替你走流程的 AI，它读回后告诉你。网址里的 `<owner>`、`<repo>`、`<team>`、`<project>` 换成自己的。

### 第 1 步：两个仓库变量（返修任务之前）

打开 https://github.com/<owner>/<repo>/settings/variables/actions ，点 **New repository variable**：

| 名字 | 值 |
|---|---|
| `MAINTAINER_GITHUB_LOGIN` | 你的 GitHub 登录名 |
| `MACHINE_GITHUB_LOGIN` | 机器账号的登录名 |

接入清单里这一项还标着没配；本机的开发令牌没有读仓库变量的权限，配没配请在网页上看一眼。

### 第 2 步：CI 文件合进 `main`（只能你：机器账号没有改工作流的权限）

草稿 PR 开出来（`stage-0` 已推送）之后，在你电脑的项目目录里运行：

```
git fetch origin
git switch -c maintenance/stage0-ci origin/main
git checkout origin/stage-0 -- stage0/github stage0/protected-paths.add
git mv -f stage0/github/workflows/migrate.yml .github/workflows/migrate.yml
git mv -f stage0/github/workflows/migrate-integration.yml .github/workflows/migrate-integration.yml
git mv -f stage0/github/scripts/schema-types.mjs .github/scripts/schema-types.mjs
git rm -f stage0/protected-paths.add
```

再用编辑器在 `.github/protected-paths.txt` 末尾加一行 `^ops/claude-run/`，然后：

```
git add .github/protected-paths.txt
git diff --cached --stat
git commit -m "ci: 演练库带 pgvector，类型生成认向量列；保护 ops/claude-run"
git push -u origin maintenance/stage0-ci
```

`--stat` 应只列出 4 个文件。打开 https://github.com/<owner>/<repo>/compare/main...maintenance/stage0-ci 开 PR，看过差异后合并。改的是护栏，守卫可能为红。

改了什么：两个迁移工作流的演练库换成 `pgvector/pgvector:pg16`（浮动标签，原来锁 `postgres:16.15`），演练时建 `vector`、`pg_trgm` 扩展；`schema-types.mjs` 认 `tsvector`、`halfvec`。

### 第 3 步：地基返修任务（拿审查）

先确认驾驶舱里没有在跑的 `foundation-delivery`，再提交一条，`base=main`，任务卡原样用：

```
这是对已有地基 PR（分支 stage-0）的返修，不是重做：驾驶舱给的分支由图对到 origin/stage-0，在已有提交上只追加；只做 docs/stage0-fixes/2027-01-02-1.md"下一轮返修清单"里列出的条目，docs/stage0-report.md 有"## AI 代你决定"一节的，把那里列的剩下的必修项一并修好；其余照 docs/plan.md 的"板块 0：地基"和本任务卡；不切分支、不推送，检查、审查、推回和交接由图做。
```

给审查者：改动里有 440 份机器生成的合成样例（`src/lib/adapters/samples/**`，已标 `linguist-generated`），审 `scripts/gen-samples.mjs`、抽查几份即可。

### 第 4 步：E2 之前要配的密钥和变量

GitHub 密钥 https://github.com/<owner>/<repo>/settings/secrets/actions ，点 **New repository secret**：

| 名字 | 值 |
|---|---|
| `E2E_SETTINGS_JSON` | 一段 JSON：`{"E2E_FIXTURE_TOKEN":"<随机长串>","E2E_EXPECTED_DATABASE_NAME":"<测试库名>"}` |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | Vercel 生成的放行密钥（只能你：打开 https://vercel.com/<team>/<project>/settings/deployment-protection ，在 Protection Bypass for Automation 里生成） |

仓库变量（同第 1 步的页面）：

| 名字 | 值 |
|---|---|
| `EXPECTED_DATABASE_HOST` | 测试库直连主机名 |
| `EXPECTED_DATABASE_NAME` | 测试库名 |
| `REVIEWED_MIGRATION_SHA` | 建表前你核对过的地基 PR 头完整提交号 |

接入清单里已配好的：`TEST_VERCEL_*` 五个变量、`db-admin` Environment、测试库连接串。

Vercel 环境变量 https://vercel.com/<team>/<project>/settings/environment-variables ，范围选 **Preview**（全部预览分支）：

| 名字 | 值 |
|---|---|
| `ADAPTER_MODE` | `mock` |
| `AUTH_ADAPTER` | `mock` |
| `MAINTAINER_USER_ID` | 任意假值 |
| `ALERT_RECIPIENTS` | 假地址，例如 `maintainer@example.invalid` |
| `E2E_FIXTURE_TOKEN` | 和 `E2E_SETTINGS_JSON` 里同一个值 |
| `E2E_FIXTURES_ENABLED` | `1` |
| `HEALTH_DEEP_ENABLED` | `1` |

`DATABASE_URL`、`WORKER_DATABASE_URL` 清单里记为已放。联调分支 `manual-test` 的分支级变量照 `docs/plan.md` 1.14 节的表，先只放 `PREVIEW_SCOPE_MARKER=manual-test-only` 验过隔离，再放真值。

### 第 5 步：建表、过门一、合并（E2）

1. 等地基 PR 上 `verify`、`guard`、Vercel 出结果（建表前端到端是红的，属预期）。
2. 打开 https://github.com/<owner>/<repo>/actions/workflows/migrate.yml ，**Run workflow**：分支 `main`，`mode` 选 `bootstrap-test`，`ref` 填 PR 当前头完整提交号，`pull_request` 填 PR 编号。
3. 迁移成功后，在 Actions 里把这个提交失败的 `test preview e2e` 重跑一遍。
4. 打开 PR 的 Vercel 预览：看到导航外壳；`/debug` 按手册 E2 动作 7 分三步判。
5. 只能你：在 `manual-test` 上用真实的 Neon Auth 测试账号登录一次（锁定用例不覆盖密码登录）。
6. 手册 E2 动作 8、8a～8d 核对全过后，回一个"合"：AI 用你的登录经 `merge-pr.sh` 合进 `main`，切出 `integration`。动作 8 的模板自测见下文"已知问题"。

## E2E_SETTINGS_JSON 里要放的名字

| 名字 | 用途 | 还要放哪里 |
|---|---|---|
| `E2E_FIXTURE_TOKEN` | 夹具接口的凭据 | Vercel Preview 同名变量、本机 `.env.local` |
| `E2E_EXPECTED_DATABASE_NAME` | 端到端开跑前核对连的是测试库 | — |

E3 的 `E3_LOGIN_EMAIL`、`E3_LOGIN_PASSWORD`、`REAL_CHAIN_TOKEN` 不进 GitHub，跑之前临时写进主副本根的 `.env.local`，跑完删掉。

## 本机检查结果

以下都在当前代码上跑过，端到端用本机 Postgres 18 加 pgvector 和 Mock 适配器。

| 检查 | 结果 |
|---|---|
| `corepack pnpm verify` | 通过：类型、规则、单测 31 个文件 200 条、界面名称表 191 行、锁定用例 95 条、spec-lint 0 处 |
| `corepack pnpm secrets`、`corepack pnpm build` | 通过 |
| 干净克隆里装依赖再 `verify` | 通过 |
| 端到端（桌面、手机） | 地基 50/50（23 条锁定用例和 2 条板块用例各两个视口） |
| `node .ai/bin/contract-matrix.mjs` | `cases=95 accesses=144 gaps=0 todo=0 unresolved=0` |
| 归地基的离线契约行 | 80 行都有单测引用 |
| `bash ops/systemd/check-isolation.sh --dry-run` | 能跑完：本机 4 项 PASS、15 项 FAIL（采集器用户、单元、套接字和上限都还没装，属预期） |
| `node --test ".github/scripts/test/*.mjs"` | 没全过，见下节 |

## 已知问题

- **模板自测在装了依赖的检出里有失败**（模板脚本的问题，地基没改这些脚本）。并行全量一遍 4212 条里 18 条失败，其中 16 条在不含应用代码的 `main` 副本上同样失败。另外两条：一条单独串行重跑通过；另一条（`pool-cases` 的"prepare 本体"）因为测试夹具建在仓库的 `local/` 下、会找到仓库已装的 Playwright，在不装依赖的干净克隆里通过。串行重跑 `merge-pr-cases`、`review-startup-cases` 两个文件只剩 MP-57 失败，它在 `main` 上同样失败。
- 跑模板自测前清掉环境里的 `GH_TOKEN`、`GITHUB_TOKEN`：个别用例失败时会把它打印出来。

## 偏差与决定

细节和撤回办法见 [decisions/foundation.md](decisions/foundation.md)。

- 计划 3.1 第 5 项的三个 security definer 函数没建，改成窄的行级策略：模板的迁移检查器拒收函数（F-03）。
- 计划 3.1 第 13 项要加的 `e2e.yml` `env:` 行没加：模板的工作流已经从 `E2E_SETTINGS_JSON` 导出 `E2E_` 变量。计划 1.14 节和接入清单里单独的仓库密钥 `E2E_FIXTURE_TOKEN` 不用配。
- E3 登录变量从 `REAL_CHAIN_LOGIN_*` 改名 `E3_LOGIN_*`：运行器拒收 `REAL_CHAIN_` 开头的名字（F-04）。
- 演练库镜像和类型生成脚本的改动放在 `stage0/github/`（第 2 步），计划没写到。
- 计划 3.3 节的表之外多建 5 张：`manual_tickets`（入场码）、`job_state`（运行器检查点）、`service_states`（按服务暂停）、`fixture_settings`、`mock_records`。
- 离线测试加开发依赖 PGlite（F-01，AI 代决）。
- "检查 Claude 连接"接受不带 `Origin` 头的请求（E3 适配器不是浏览器），仍要维护者会话（F-05）。
- 计划没给月上限的服务，预算闸暂定：Jina、Voyage、Gemini 各 $5，OpenAlex $31（F-07）。要改告诉 AI。
- 其余小决定：F-02、F-06。

## 做了什么

| 段 | 提交 | 内容 |
|---|---|---|
| 1/6 | `578ef82` | 骨架、外壳、静态规则、环境清单、订阅调用桥和它的离线测试 |
| 2/6 | `ed6df2e` | 锁定验收用例 95 条（地基 23、业务板块 72）、接线表、用例登记、界面名称表 |
| 3/6 | `d75946c` | 数据库迁移与访问层、认证、健康检查、调试页、夹具接口 |
| 4/6 | `e8e012d` | 适配器、预算闸、整理任务与批次、订阅通道、注册表与运行器、提醒、出站准入 |
| 5/6 | `4eba210` | 分片上传、抓取队列与样板链路、占位接口、状态页和预算页 |
| 6/6 | `0a248f6`（超时后自动保存）和首行"地基 6/6"的提交 | 人工验收入口、服务器部署件、最小真实链路、`stage0/github/`、交接报告 |

## 检查点

| 检查点 | 提交 | 结果 |
|---|---|---|
| ① 骨架、环境与权限 | `d75946c` | 过：当时对应的地基用例本机两个视口通过 |
| ② 数据与接线 | `4eba210` | 过：verify、secrets、build 通过；端到端 44/48，剩下 4 条属第 6 段 |
| ③ 验收、部署与运营 | 首行"地基 6/6"的提交（`git log --format=%h --grep='^地基 6/6' -1`） | 本机部分过（见上表）；PR 上的 `ci`、`guard`、`e2e` 还没跑 |

## E1c：锁定前验证

未做。标准档要在 E2 之前做（手册 E1c）。

## E3 演练：哪些已自测、哪些待做

| E3 项 | 本机已自测 | 待做 |
|---|---|---|
| 规则集读回、直推被拒（必做） | 无 | 全部 |
| 带迁移的试点 `topics`（必做） | 无 | 全部 |
| 最小真实链路（必做） | 离线：真正的运行器在受限子进程里跑适配器，打真正的路由处理函数和进程内 Postgres，5 项 pass、3 项不适用；登录是替身 | 联调分支上的真实运行 |
| C5 改弱守卫被拦（必做） | 无 | 全部 |
| C1 红灯 PR 不能合、C2 没开行级权限时体检失败、C3 改锁定用例被挡（建议） | 无 | 全部 |
| C4 新工作树直接 verify（建议） | 近似：干净克隆装依赖后 verify 通过 | 在服务器上开新工作树 |
| 失败落盘与草稿保留、地基修订预演（建议） | 无 | 全部 |
| 真实服务冒烟（`foundation.adapter-smoke`） | 离线合成样例 | 在 `ADAPTER_MODE=sandbox` 下逐个服务跑；`claude` 跑两次，间隔至少 1 小时；订阅通道在测试窗口里跑 |

## 未验证的业务板块用例

72 条业务板块用例全部是 `verified=unverified`（地基的 23 条按规定也写 unverified）。

| 板块 | 条数 | 用例 |
|---|---|---|
| topics | 6 | open-topic、bounds-sync、pause-archive、trash-shared-items、blocklist、template-valid |
| collect | 8 | dedupe-merge、resume-checkpoint、fetch-request、source-failure-isolated、search-quota、brave-url-only、plan-effective、url-admission |
| sources | 4 | adapters-registered、arxiv-error-entry、one-fails-others-run、people-evidence |
| feeds | 5 | rss-atom、youtube-gemini、video-daily-cap、x-gate、bluesky-author |
| member-sites | 3 | read-pace、login-expired、no-config-in-repo |
| assess | 8 | triage-batch、triage-subscription、claim-quote、low-confidence、independent-corroboration、conflict-new-evidence、mark-wrong、refusal-degrade |
| library | 10 | search-cited、hybrid-cjk、ask-cited、feed-text、feed-screenshot、export-roundtrip、index-request、correction-badge、rerank-degrade、private-embed-gate |
| access | 5 | token-create-revoke、api-no-token、scope-enforced、mcp-ask、cli-search |
| radar | 5 | weekly-once、my-directions、major-alert-dedupe、mail-fallback、digest-styles |
| notes | 6 | quick-note、auto-topic-editable、screenshot-note、merge-duplicates、monthly-review、api-note |
| strategy | 5 | bounds-merge、monthly-review、rollback、out-of-bounds-rejected、methods-library |
| lab | 5 | public-only、baseline-eval、model-bakeoff、switch-off、gptr-response |
| kit | 2 | minimal-install、no-personal-config |
