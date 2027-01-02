# 地基决策

计划没写到、地基自己做的选择。偏离计划的地方、需要使用者处理的事项写在 `docs/stage0-report.md`。

## F-01 离线测试用进程内 Postgres（AI 代决）

- 问题：计划要求地基的表读写、行级策略、清理、队列和批次有离线测试，CI 里没有数据库。
- 选择：加开发依赖 `@electric-sql/pglite@0.6.4` 和 `@electric-sql/pglite-pgvector@0.2.0`（都锁定版本，只在测试里用）。
  `src/lib/testing/database.ts` 用它按 `db/migrations/` 建表、按应用角色开事务。
- 备选：在 `ci.yml` 加 Postgres 服务容器（要改工作流文件）；用手写的假数据库（测不到行级策略）。
- 限制：PGlite 不是 Neon 的 Postgres 版本，也没有连接池；并发锁的行为以本机和预览上的 e2e 为准。
- 撤回：删掉这两个依赖、`src/lib/testing/database.ts` 和用它的测试文件。

## F-02 数据库出事的识别和提示

- 问题：计划 1.9 规定了额度用完或连不上时的做法，没写怎么认、页面上放在哪。
- 选择：按 SQLSTATE、网络错误码和固定英文短语认（`src/lib/db/outage.ts`）；只认数据库层抛出的错误，任务自己连外部服务出错不算。
  页面读不了时出错页写"数据库暂时连不上"；写操作失败时接口回 503 和"暂时只读"。
- 限制：Neon 文档没给超出额度时的报错原文（NP-09），E3 只能用合成样例验证。
- 撤回：删掉 `outage.ts` 的引用，错误按普通失败处理。

## F-03 三个 security definer 函数改成窄的行级策略

- 问题：计划 3.1 第 5 项要迁移里放三个 security definer 函数（令牌查找、人工验收运行的清单和认领清理）。
  模板的迁移检查器（`.github/scripts/migration-sql.mjs`）拒收含 `function`、`security definer` 的迁移。
- 选择：不动检查器（不在地基可写路径里）。只给 web 角色加几条窄策略：同一事务里先设查找键（令牌摘要、运行种类、入场码摘要），
  只放开匹配的行，由 `lookupApiToken()`（`src/lib/auth/api-token.ts`）等 TS 函数调用；认领清理在该运行自己的限域事务里做。
- 备选：改检查器放行这三个函数（要改 `.github/`）；让 web 角色读整张表（运行之间的隔离失效）。
- 撤回：模板允许迁移带函数后，写追加迁移建三个函数、删这几条策略，TS 改成调函数。

## F-04 E3 的登录变量改名

- 问题：计划"最小真实链路"用 `REAL_CHAIN_LOGIN_EMAIL`、`REAL_CHAIN_LOGIN_PASSWORD` 加 `--allow-secret`；
  运行器 `.ai/bin/real-chain.mjs` 拒收 `REAL_CHAIN_` 开头的名字（`allow-secret-invalid`）。
- 选择：改名 `E3_LOGIN_EMAIL`、`E3_LOGIN_PASSWORD`。运行器只从主副本根的 `.env.local` 读密钥，
  所以 E3 前连同 `REAL_CHAIN_TOKEN` 临时写进去，跑完删掉。
- 备选：改运行器（模板文件）；适配器自己读环境变量（子进程拿不到）。
- 撤回：改回 `scripts/real-chain-adapter.mjs` 和 `src/lib/env/manifest.ts` 里的两个名字。

## F-05 "检查 Claude 连接"接受不带 Origin 的请求

- 问题：E3 适配器带维护者会话调 `/status/claude-check`，不是浏览器表单提交，请求不带 `Origin`。
- 选择：用 `src/lib/auth/origin.ts` 的 `crossSite()`：带了别的来源的 `Origin` 照样 403，不带的放行；仍要维护者会话。
- 撤回：改回要求同源的 `Origin`，并让适配器自己带上这个头。

## F-06 工作区只核对两个花钱请求的响应头

- 问题：要按响应头 `anthropic-workspace-id` 核对密钥属于本环境的工作区（CL-01、VC-01），读类接口是否带这个头没有确认。
- 选择：只核对发消息和建批次两个请求；对不上或没有头就停用 Claude，在"运行状态"页点"恢复"才继续。
- 撤回：删掉 `src/lib/adapters/claude/api.ts` 里的 `ours()` 判断。

## F-07 计划没给数的服务月上限

- 问题：预算闸对没有上限的服务一律拒绝；计划没给 Jina、Voyage、Gemini 的月上限，OpenAlex 只有每天 $1 的免费额度。
- 选择：Jina、Voyage、Gemini 各暂定 $5；OpenAlex $31（免费额度乘天数，只记账，不买预付）。
- 撤回：改 `src/lib/budget/prices.ts` 的 `SERVICE_MONTHLY_CAPS`。
