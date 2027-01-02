# 接线表与服务端契约

照 `docs/plan.md` 第 5、6 节写（附录 B.2）。用例编号见 `e2e/acceptance/`，登记在 `e2e/support/required-tests.json`。

## 夹具凭据

| 名字 | 放哪里 | 用途 |
|---|---|---|
| `E2E_FIXTURE_TOKEN` | GitHub 密钥 `E2E_SETTINGS_JSON` 里的一项；Vercel Preview 同名变量；本机 `.env.local` | 请求头 `x-e2e-fixture-token` |
| `E2E_EXPECTED_DATABASE_NAME` | GitHub 密钥 `E2E_SETTINGS_JSON` 里的一项 | e2e 开跑前核对连的是测试库 |
| `E2E_FIXTURES_ENABLED` | Vercel Preview、本机 `.env.local`（开关，不是密钥） | 设为 1 才开放夹具接口 |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | 平台提供（现有工作流已带） | 访问受保护预览 |

测试身份：夹具凭据加夹具登录的维护者 mock 会话（`POST /api/debug/fixtures/login`），或夹具种入的个人令牌。

## 跨板块接线

上游没交付时，消费者靠"占位实现"通过；这只是给开发的回馈，正式接线要等上游交付、用上游自己的证明用例证明。W-15、W-16 是按锁定用例实际访问的页面补的两行。

| 编号 | 提供者 | 消费者 | 消费者用例 | 入口 | 测试身份 | 最小合成输入 | 持久化结果 | 拒绝或清理结果 | 占位实现 | 证明用例 |
|---|---|---|---|---|---|---|---|---|---|---|
| W-01 | topics | strategy | strategy:bounds-merge | 任务 `topics.sync-file`（`src/features/topics/jobs.ts`）：参数是 `strategy.json` 文本，写 `topics.bounds` 和 `bounds_version` | 夹具 `run-jobs` | `research/_template/strategy.json` 完整样例：字段齐全，渠道 A/B/C，预算份额 0.25 | `bounds_version` 加 1（内容不变时版本不变）；任务、工作台、`effectiveStrategy()` 都能读 | 结构不合规：任务失败，运行记录写"strategy.json 不合规：<字段>"，边界不变 | 夹具 `seed` 直接写 `topics.bounds`（只给消费者开发回馈） | topics:bounds-sync |
| W-02 | foundation | collect、topics、strategy | collect:plan-effective、topics:open-topic、topics:bounds-sync、topics:pause-archive、topics:blocklist、strategy:bounds-merge、strategy:rollback、strategy:out-of-bounds-rejected | `src/lib/strategy/effective.ts#effectiveStrategy`：读 `topics.bounds`、`strategy_runtime`、`blocklist` | 夹具 `seed`；维护者会话 | 一个课题的边界、一条运行版本、一条屏蔽 | 只读不写；"运行状态"页显示采集计划和生效版本 | 超出边界的渠道或份额忽略并标出；已屏蔽的来源去掉 | 无：地基 E1 交付即为实现 | foundation:effective-strategy |
| W-03 | foundation | sources、feeds、collect | sources:adapters-registered、sources:arxiv-error-entry、sources:one-fails-others-run、feeds:rss-atom、feeds:youtube-gemini、feeds:bluesky-author、collect:dedupe-merge、collect:source-failure-isolated | `src/lib/contracts/source-adapter.ts#SourceAdapter`；`src/lib/registry/index.ts` 的 `sourceAdapters`、`capabilities` | 夹具 `run-jobs`（服务器主机） | 一个 Mock 适配器返回 1 个候选并发布一个能力状态 | 经采集写成资料和出处；能力状态显示在 `/status` | 候选缺链接被拒，运行记录写"候选缺链接" | 地基 Mock 适配器 `sample` | foundation:registry-collect |
| W-04 | collect | library、strategy、member-sites、sources、feeds | library:feed-text、strategy:monthly-review、member-sites:read-pace、sources:adapters-registered、sources:one-fails-others-run、feeds:rss-atom、feeds:youtube-gemini、feeds:bluesky-author | `collect.tick` 编排来源适配器；`collect.ingest` 消费 `fetch_requests` 的 `text`、`link`、`file`；写 `items`、`item_origins`、`item_topics`、`snapshots` | 夹具 `run-jobs` | 一条投喂文字，或一个 Mock 候选 | 资料状态"新"，带出处和公开或私有标记；会员站点投喂（来源"会员站点"、私有）写成私有资料 | 重复的只合并出处；地址不允许的标"已拒绝"（1.15 节） | 地基 `foundation.placeholder-ingest`（不去重），只给 `collect` 交付前的开发回馈 | collect:dedupe-merge |
| W-05 | assess | radar、library、strategy | radar:weekly-once、library:correction-badge、strategy:monthly-review | `assess.deep-read` 写 `claims`、`claim_evidence`；主张页"标为错误"写 `corrections` 并关联资料 | 夹具 `run-jobs`；维护者会话 | 1 条"已初筛"资料加一份深读 Mock 输出（一条有原句、一条没有） | 主张带原句、出处、评级；更正关联到引用处；`items.processing` 标整理状态（未整理、排队、挂起、已整理、低价值） | 没有原句的主张不入库；陌生账号标错返回 403，不写更正 | 夹具 `seed` 直接写 `claims`、`corrections`（只给消费者开发回馈） | assess:claim-quote、assess:mark-wrong |
| W-06 | foundation | topics、collect、sources、feeds、assess、library、access、radar、notes、strategy、lab | topics:open-topic、topics:bounds-sync、collect:dedupe-merge、collect:resume-checkpoint、collect:fetch-request、collect:source-failure-isolated、collect:brave-url-only、collect:plan-effective、collect:url-admission、sources:adapters-registered、sources:arxiv-error-entry、sources:one-fails-others-run、feeds:rss-atom、feeds:youtube-gemini、feeds:video-daily-cap、feeds:x-gate、feeds:bluesky-author、assess:triage-batch、assess:triage-subscription、assess:claim-quote、assess:low-confidence、assess:independent-corroboration、assess:conflict-new-evidence、assess:refusal-degrade、library:search-cited、library:hybrid-cjk、library:feed-text、library:index-request、library:rerank-degrade、library:private-embed-gate、access:scope-enforced、access:mcp-ask、radar:weekly-once、radar:my-directions、radar:digest-styles、notes:auto-topic-editable、notes:merge-duplicates、notes:monthly-review、notes:api-note、strategy:bounds-merge、strategy:monthly-review、strategy:out-of-bounds-rejected、strategy:methods-library、lab:baseline-eval、lab:switch-off、lab:gptr-response | `src/lib/registry/index.ts#collectRegistry`：读每个 `src/features/<板块ID>/jobs.ts` 的八类登记（3.4 节） | 夹具 `run-jobs`、`inspect`；API、命令行、MCP 用令牌（`access` 挂载，W-13）；任务由运行器调用 | 一个板块导出 1 个任务 | 只读；运行器、`/api/v1`、MCP、命令行、`/status` 都看得到；任务运行写 `runs` | 名字重复或同一种队列有两个非占位消费者：启动失败并报出两个来源 | 无：地基 E1 交付即为实现 | foundation:registry-collect |
| W-07 | foundation | topics、collect、feeds、assess、library、radar、notes、strategy、lab | topics:open-topic、collect:resume-checkpoint、collect:search-quota、feeds:youtube-gemini、feeds:x-gate、assess:triage-batch、assess:triage-subscription、assess:claim-quote、assess:low-confidence、library:ask-cited、radar:weekly-once、notes:monthly-review、strategy:monthly-review、lab:baseline-eval、lab:model-bakeoff | `src/lib/budget/index.ts#reserve`、`#settle`；订阅一类按次预留结算（经 `runClaudeTasks` 自动做） | 夹具 `seed` 的 `budgetShare` 加 `run-jobs` | 份额 $1.00，两次各预留 $0.60 | `budget_ledger` 里的预留与结算（微美元）；"预算"页读 | 额度不足：不调用，运行记录写"预算不足，已跳过"；实际超过预留照实记账，该服务本周期暂停 | 无：地基 E1 交付即为实现 | foundation:budget-reserve、foundation:claude-sub-roundtrip |
| W-08 | foundation | collect、feeds、member-sites、radar | collect:search-quota、feeds:x-gate、member-sites:login-expired、radar:major-alert-dedupe、radar:mail-fallback、radar:digest-styles | `src/lib/alerts/notify.ts#notify`、`alerts` 表、邮件适配器；登记的 API `local-report`；夹具 `inspect` 的 `what=outbox` | 夹具 `run-jobs`；模拟发件箱 | 一个去重键加一条提醒；周报另加课题、周、样式和批准的收件地址 | `alerts` 一行带邮件状态；模拟发件箱一封 | 同键不重复发；收件地址不在名单里不发并记原因；重放或响应丢失后不新增邮件 | 无：地基 E1 交付即为实现 | foundation:alert-dedupe |
| W-09 | library | access、notes | access:token-create-revoke、access:mcp-ask、access:cli-search、notes:quick-note | `src/features/library/jobs.ts` 登记的 API `search`、`ask` 和同名 MCP 工具；形状见 3.4 节 | 种入的 `read` 令牌（`Authorization: Bearer`，按令牌的运行编号限域）；受保护预览经 `hub-fetch.ts` 另带放行头 | 3 条已索引的资料，一个查询词 | 只读不写业务表；问答记一条运行记录和一次预算结算 | 没有足够出处：`{ answer: null, citations: [], refused: true }` | 地基登记的占位 `search`（关键词检索）和 `ask`（固定的带出处回答），形状相同 | library:search-cited、library:ask-cited |
| W-10 | library | notes | notes:quick-note | `index_requests` 表（经地基 `enqueueIndex({ sourceKind, sourceId, version, text, private })`），任务 `library.index` | 夹具 `seed` 写 `index_requests`，加 `run-jobs` | 一条文字索引请求：类型研究日志、日志编号、版本 1、私有 | `chunks` 多出段落，检索结果带同一个日志编号；同一键只处理一次 | 空文字标"无内容"；私有内容在"Voyage 训练已关闭"闸门打开前只建关键词索引 | 无：上游交付后放行 | library:index-request |
| W-11 | foundation | assess、radar、notes、strategy、lab | assess:triage-batch、assess:triage-subscription、assess:claim-quote、assess:low-confidence、assess:refusal-degrade、radar:weekly-once、notes:auto-topic-editable、notes:monthly-review、strategy:monthly-review、lab:model-bakeoff | `src/lib/batches/tasks.ts#runClaudeTasks`（按路由表走订阅通道或 API 批次；`claude_tasks` 记任务身份和状态）、`src/lib/batches/index.ts`（`batches` 表，含提交意图） | 夹具 `run-jobs`；`seed` 的 `claudeBackend`、`fakeBridge` | 一个 3 条的 Mock 批次；订阅 Mock 的返回序列加 3 条资料（含 1 条私有） | 提交意图、批次号、状态、结算金额；整理任务的状态、尝试次数、租约 | 同一批不重复提交；迟到结果拒绝提交；拒答、截断、`invalid_output` 记"整理失败，下轮重排"，第 2 次记"整理失败" | 无：地基 E1 交付即为实现 | foundation:batch-resume、foundation:claude-sub-roundtrip |
| W-12 | foundation | library、notes | library:feed-screenshot、notes:screenshot-note | `src/app/api/uploads/**` | 维护者 mock 会话 | 一张 8 MiB 的 PNG | `uploads`、`upload_parts`；只有完成的上传能投喂或附到日志；维护者能读回原字节 | 校验不一致或缺片 422；超过 20 MiB 返回 413；陌生账号 403 | 无：地基 E1 交付即为实现 | foundation:upload-chunked |
| W-13 | access | notes、member-sites、lab | notes:api-note、member-sites:read-pace、member-sites:login-expired、lab:gptr-response | `src/app/api/v1/[...path]/route.ts` | 种入的 `write`、`ingest` 令牌分两组，按令牌的运行编号限域（CR-001） | `write` 组：一条日志；`ingest` 组：一条投喂、一条本机状态上报 | 由被调用的处理函数决定，返回持久化的编号 | 401 `missing_token`、`invalid_token`、`token_revoked`、`run_closed`；403 `insufficient_scope`；被拒时零写入、零适配器调用 | 无：上游交付后放行 | access:scope-enforced、access:token-create-revoke |
| W-14 | topics | kit | kit:minimal-install | `research/_template/`（`brief.md`、`questionnaire.md`、`strategy.json`），任务 `topics.init-from-template` | 本机命令，不需要网络 | 模板文件夹本身加一个临时目录 | 临时目录里初始化出示例课题，三个文件齐全，`strategy.json` 通过校验 | 模板不合规时初始化失败并报出字段 | 无：上游交付后放行 | topics:template-valid |
| W-15 | foundation | topics、collect、sources、feeds、member-sites、strategy、lab | topics:open-topic、topics:pause-archive、collect:search-quota、sources:adapters-registered、feeds:x-gate、feeds:bluesky-author、member-sites:login-expired、strategy:bounds-merge、lab:switch-off | `src/app/status/**` | 夹具登录的维护者 mock 会话 | 夹具 `seed` 的课题、闸门和模拟返回 | 只读：采集计划、能力开关、最近提醒 | 陌生账号 403 | 无：地基 E1 交付即为实现 | foundation:effective-strategy、foundation:capability-flags |
| W-16 | library | notes | notes:quick-note | `src/app/page.tsx` | 夹具登录的维护者 mock 会话 | 一条研究日志加一次 `library.index` | 只读：检索结果带"研究日志"标记 | 检索不到时显示"没有找到，试试换个说法"；陌生账号 403 | 无：上游交付后放行 | library:search-cited |

## 服务端契约

测试身份经正常入口能调通、越权被拒、清理后干净。业务入口的写入由各板块自己的锁定用例证明（计划第 4 节）。

| 编号 | 类别 | 服务端入口或授权 | 调用身份与凭据来源 | 允许时 | 拒绝时 | 清理后 | 证明用例 |
|---|---|---|---|---|---|---|---|
| S-01 | 夹具授权 | `/api/debug/fixtures/*`（`src/app/api/debug/fixtures/**`） | 请求头 `x-e2e-fixture-token` = `E2E_FIXTURE_TOKEN`（e2e 从 `E2E_SETTINGS_JSON` 导出；Vercel Preview 有同名变量；本机取 `.env.local`） | 普通预览（`E2E_FIXTURES_ENABLED=1`、令牌非空）或本机开发服务器：200 | 令牌缺失或错误 401、零写入；`manual-test`、Production、环境未知、业务 schema 为 `business_prod`：404 | — | foundation:fixture-auth |
| S-02 | 清理 | `POST /api/debug/fixtures/cleanup { run }` | 同 S-01 | 按外键顺序删本次运行在全部核心表和板块登记表里的行，可重复调用、中途失败能续清；`fixture_runs` 记状态 | 编号不存在：200、0 行（幂等） | 本次编号在业务表里 0 行；`fixture_runs` 留一行"已清理"；别的编号不受影响 | foundation:fixture-cleanup |
| S-03 | 删除授权 | 地基迁移的授权与行级策略 | `test_web`、`test_worker`（`DATABASE_URL`、`WORKER_DATABASE_URL`） | web 只删本次运行编号的夹具行 | 真实行（`fixture_run` 为空）删不掉；回收站清理在预演和授权之前一行也删不掉 | 同 S-02 | foundation:fixture-cleanup |
| S-04 | 表读写 | 写 `topics`：`topics` 课题页与 `topics.sync-file`（web、worker）；夹具 `seed` | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-05 | 表读写 | 读 `topics`：各板块任务和页面；`effectiveStrategy()`；夹具 `inspect` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-06 | 表读写 | 写 `sources`：`foundation.sample-ingest` 与 `collect` 任务（worker）记游标和状态 | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-07 | 表读写 | 读 `sources`：`collect` 任务；`/status`；夹具 `inspect` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-08 | 表读写 | 写 `items`：`collect`、地基占位与样板任务（worker）写采集字段；`assess` 写评估字段 | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-09 | 表读写 | 读 `items`：`assess`、`library`、`radar`、`strategy`、`lab`；`/debug/sample` 检索 | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-10 | 表读写 | 写 `item_topics`：`foundation.sample-ingest`、`collect`（worker） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-11 | 表读写 | 读 `item_topics`：同 `items` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-12 | 表读写 | 写 `item_origins`：`foundation.sample-ingest`、`collect`（worker） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-13 | 表读写 | 读 `item_origins`：`strategy`、`lab`；`/debug/sample` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-14 | 表读写 | 写 `snapshots`：`foundation.sample-ingest`、`collect`（worker） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-15 | 表读写 | 读 `snapshots`：`library` 资料页、`assess`；夹具 `inspect` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-16 | 表读写 | 写 `chunks`：`library` 索引任务（worker）；夹具 `seed` | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-17 | 表读写 | 读 `chunks`：`library` 检索（web）；夹具 `inspect` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-18 | 表读写 | 写 `claims`：`assess`（worker、web）；夹具 `seed` | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-19 | 表读写 | 读 `claims`：`library`、`radar`、`lab`、`strategy`；夹具 `inspect` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-20 | 表读写 | 写 `claim_evidence`：`assess`（worker）；夹具 `seed` | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-21 | 表读写 | 读 `claim_evidence`：`library`、`radar`；夹具 `inspect` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-22 | 表读写 | 写 `corrections`：`assess` 主张页（web）；夹具 `seed` | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-23 | 表读写 | 读 `corrections`：`library`；夹具 `inspect` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-24 | 表读写 | 写 `runs`：地基运行器（worker）、夹具 `run-jobs`、`local-report` | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-25 | 表读写 | 读 `runs`：`/status`、`/debug`、real-chain 的 `lookup` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-26 | 表读写 | 写 `batches`：地基批次封装（worker，API 通道） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-27 | 表读写 | 读 `batches`：地基批次封装；夹具 `inspect` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-28 | 表读写 | 写 `budget_ledger`：地基预算闸（worker、web） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-29 | 表读写 | 读 `budget_ledger`：`/budget`、预算闸 | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-30 | 表读写 | 写 `blocklist`：`topics` 课题页（web）；夹具 `seed` | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-31 | 表读写 | 读 `blocklist`：`effectiveStrategy()`、`collect` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-32 | 表读写 | 写 `api_tokens`：`access` 令牌页（web）；夹具 `seed`（只存哈希和前缀） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-33 | 表读写 | 读 `api_tokens`：地基 `lookupApiToken()`（按哈希只读一行，专用行级策略只给 web 角色） | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-34 | 表读写 | 写 `releases`：`foundation.release-probe` 与服务器更新脚本（worker） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-35 | 表读写 | 读 `releases`：`/status` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-36 | 表读写 | 写 `strategy_runtime`：`strategy`（worker、web）；夹具 `seed` | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-37 | 表读写 | 读 `strategy_runtime`：`effectiveStrategy()`、`/status` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-38 | 表读写 | 写 `alerts`：地基 `notify()`（worker、web） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-39 | 表读写 | 读 `alerts`：`/status`、`radar` 的 `/alerts` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-40 | 表读写 | 写 `uploads`：地基上传接口（web） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-41 | 表读写 | 读 `uploads`：地基上传接口、`library`、`notes`、`assess` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-42 | 表读写 | 写 `upload_parts`：地基上传接口（web） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-43 | 表读写 | 读 `upload_parts`：地基上传接口（拼接和流式读回） | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-44 | 表读写 | 写 `fetch_requests`：地基 `enqueueFetchRequest()`：投喂页、`/api/v1/ingest`、`/debug/sample`（web） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-45 | 表读写 | 读 `fetch_requests`：按种类的唯一消费者：`collect` 或地基占位、样板任务（worker） | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-46 | 表读写 | 写 `index_requests`：地基 `enqueueIndex()`（web、worker） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-47 | 表读写 | 读 `index_requests`：`library` 索引任务（worker） | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-48 | 表读写 | 写 `capability_gates`：`/status` 的闸门按钮（维护者，web）；夹具 `seed` 的 `gates` | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-49 | 表读写 | 读 `capability_gates`：运行器、各板块任务、`/status` | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-50 | 表读写 | 写 `fixture_runs`：夹具（web） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-51 | 表读写 | 读 `fixture_runs`：夹具 `cleanup`（只读审计，不算残留） | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-52 | 表读写 | 写 `claude_tasks`：地基整理任务（worker）；夹具 `seed`、`run-jobs` | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-53 | 表读写 | 读 `claude_tasks`：地基整理任务、`/status`、`assess` 的整理状态 | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-54 | 表读写 | 写 `claude_sub_status`：地基采集器每轮（worker）；夹具 `seed` | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-55 | 表读写 | 读 `claude_sub_status`：`/status`（web，只读） | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-56 | 表读写 | 写 `claude_sub_resume_requests`：`/status` 的"恢复订阅通道"（维护者，web） | web 或 worker 角色连接；夹具按本次运行编号设 `app.fixture_run` | 写入本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
| S-57 | 表读写 | 读 `claude_sub_resume_requests`：地基采集器（worker，核对后写结果） | web 或 worker 角色连接；夹具 `inspect` | 读到本次运行的行 | 别的运行编号的行读不到、写不进（行级策略）；陌生账号的页面操作 403 | 本次编号 0 行 | foundation:table-rw |
