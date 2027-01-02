# review-risks.md：评审预警的风险登记

> C2 方向评审（`docs/direction-review.md`）和 C3 细节评审（`docs/plan-review.md`）提前指出的风险，逐条登记在这里，直到有一条演练或验收证明它关上了。"已读""已采纳""计划已改"都不算关闭。
> 本仓库默认公开：不写密钥、令牌、账号、域名、服务器地址和用户隐私。

## 规则

1. **登记什么。** 评审里严重程度为"高"的条目全部登记。"中"的条目，凡是要到运行时才能证明修好的（跨板块接线、测试夹具与清理、权限、路由与路径解释、同板块并发、重试与恢复、命名冲突、部署与 PR 的时序），也登记。不采纳的照样登记，"采纳"写"不采纳：理由"，状态写"不采纳"。
2. **关到哪里。** "演练或验收"一栏必须是能运行或能核对的东西之一：锁定验收用例编号（`<板块ID>:<短名>`）、手册 3.5.5 的行名、E3 的动作编号、契约缺口审计（`docs/contract-gaps.md`）或契约矩阵的条目、一条写明命令的检查。只写"计划第 X 节已改"不算。C2 时还说不清的先写"待 C3 定"，C3 采纳时必须换成具体的。
3. **最迟关闭。** 写一个阶段：D3、E2、E3、F1 首批、F2。到那个阶段的完成标准（手册各阶段都有对应的一条）时，这一行要么"已关闭"并写证据，要么豁免：`docs/waivers.md` 里有一行，"被豁免的门项"写明这条风险编号（`RK-xxx`），状态是"生效"、还没到期，且这个门项不在那份文件规则 3 列出的不可豁免项里；状态是"待批准"的豁免不算。极简档没有 E3：写 E3 的行改在 F1 首批开跑前关闭（F1"离开前确认"里核对）。
4. **证据。** 写能回查的东西：提交号、运行编号、用例编号加视口、`docs/field-notes.md` 的行名。
5. **谁来改。** C2、C3 由干活的 AI 登记；之后由做那一步的人或 AI 改状态。这个文件和 `docs/field-notes.md` 一样在 `main` 上维护，`main` 锁住以后随下一个进 `main` 的 PR 一起提交，不为改一行去绕过规则集。
6. **写法。** 编号 `RK-001` 起；"来源"写 `direction-review #<n>` 或 `plan-review #<n>`；"采纳"只写"已改计划""你决定后改""不采纳：理由"；"负责"写 `foundation`、板块 ID 或"你"；"状态"只写"未关闭""已关闭""豁免 W-<三位编号>"（豁免编号是三位数，如 `W-001`，与计划里 `W-01` 起的跨板块依赖编号不是一回事）、"不采纳"。
7. **不采纳怎么结案。** "采纳"一栏写"不采纳：理由"，"证据"一栏写谁认可：另一模型家族审查回执的编号，或你的确认；状态写"不采纳"即算关闭。不采纳会推翻你在问卷或计划里答过的内容的，先登变更单（M4B-D10）。

## 登记表

| 编号 | 来源 | 风险（一句话） | 采纳 | 演练或验收 | 负责 | 最迟关闭 | 状态 | 证据 |
|---|---|---|---|---|---|---|---|---|
| RK-001 | direction-review #2 | 每天的批量整理跨定时轮次时重复提交、超时或丢结果 | 已改计划 | 锁定用例 `foundation:batch-resume`（模拟延迟完成、部分失败、重启恢复）；D1 跑一次真实批量联调 | foundation | E2 | 未关闭 | |
| RK-002 | direction-review #4 | 来源、命令、接口、MCP 工具的共享入口被多个板块争用，板块互等或越界 | 已改计划 | C3 运行 `node .github/scripts/path-pattern.mjs owners docs/modules.json <每个共享入口>`，每个只有一个业主；锁定用例 `foundation:registry-collect` | foundation | E2 | 未关闭 | |
| RK-003 | direction-review #5 | 课题文件同步覆盖自动调整，或恢复已暂停的渠道 | 已改计划 | 锁定用例 `strategy:bounds-merge` | strategy | F2 | 未关闭 | |
| RK-004 | direction-review #8 | 发布审查的登录、服务器拉代码的凭据缺失，发布链卡住 | 已改计划 | D1 在凭据实际运行的位置逐项核对（接入清单对应项）；手册 3.5.5"【必验】审查调用可用" | 你 | D3 | 已关闭 | docs/field-notes.md 第一节“基本跑通”和第三节“发布审查链路”（2027-01-01：服务器拉推代码、另一家审查、回执签发运行 53229050268） |
| RK-005 | direction-review #9 | 多个服务的花费没有总边界，并发调用一起冲过上限 | 预留额度已改计划；你在 T18 定"先测试再定总额"，测试期用各服务自己的上限 | 锁定用例 `foundation:budget-reserve`（并发预留不超额）；D1 逐项核对每个服务是硬停还是只提醒 | foundation | E2 | 未关闭 | |
| RK-006 | direction-review #10 | 会员正文和研究日志被送进未批准的外部服务 | 你在 T19 选了和公开资料一样处理（批准交给 Claude、Voyage）；实验只用公开资料已改计划 | 锁定用例 `lab:public-only`（实验只取公开资料）；`library:private-embed-gate` | lab | F2 | 未关闭 | |
| RK-007 | direction-review #11 | 采集器和同机另一个重要服务共存，故障或越权影响它 | 已改计划 | D1：`bash ops/systemd/check-isolation.sh` 全部 PASS 才启用采集器；E3 演练：在采集器用户下运行 `bash ops/systemd/drill-limits.sh`（吃满内存上限被 systemd 停掉、CPU 被限额），同时 `systemctl is-active` 核对同机其他服务仍是 active，结果记 `docs/field-notes.md` | 你 | E3 | 未关闭 | |
| RK-008 | direction-review #12 | 自动永久删除误删多个课题共用的资料，且无法恢复 | 已改计划 | 锁定用例 `topics:trash-shared-items`；测试库恢复演练（E3） | topics | E3 | 未关闭 | |
| RK-009 | direction-review #13 | `main` 更新先于生产迁移，采集器切到不兼容的版本后停跑 | 已改计划 | 锁定用例 `foundation:release-switch`（迁移没成功不切换，失败保持旧版）；E3 带迁移的试点 | foundation | E3 | 未关闭 | |
| RK-010 | direction-review #14 | 外部服务掉线导致整晚空转，或拖停全部任务 | 已改计划 | E3 演练"外部服务不可用时，核心采集和工作台仍然可用" | foundation | E3 | 未关闭 | |
| RK-011 | direction-review #3 | 新手的最小安装跑不通 | 已改计划 | 锁定用例 `kit:minimal-install`（干净的 Windows 环境） | kit | F2 | 未关闭 | |
| RK-012 | direction-review #6 | 实验卡住拖累核心功能；核心目标"挖到普通搜索漏掉的资料"没有检验 | 已改计划 | 锁定用例 `lab:baseline-eval` | lab | F2 | 未关闭 | |
| RK-013 | direction-review #7 | 正式环境发不出故障和预算提醒邮件 | 已改计划 | D1 用正式发件身份发到指定邮箱一次 | 你 | F2 | 未关闭 | 到期点 2027-01-01 由 D3 改 F2：你 2026-12-28 定正式发件身份的核对挪到 F2（接入清单 resend-domain，plan 里“真实验证等第 2 批”）；测试发件已通过 |
| RK-014 | direction-review #1 | X 的按账号追踪、出处、花费没验证就上线 | 已改计划（你在 T15 已定官方渠道） | 锁定用例 `feeds:x-gate`；D1 小额真实调用 | feeds | F2 | 未关闭 | |
| RK-015 | plan-draft §8 第 2 条（C2 自查，非评审条目） | `pgvector`、`pg_trgm` 装进业务 schema 后，迁移、体检、类型生成或预览槽位被拦，检索做不起来 | 已改计划 | D1：按 plan 1.3 节装扩展后运行 `node scripts/d1-probe.mjs schema`；E2 前 `migrate.yml bootstrap-test` 跑地基迁移（含 `halfvec` 列、HNSW 与 GIN trgm 索引）成功且 `db-advisors.yml` 通过；不过按 provider-variants NP-06 降级 | foundation | E2 | 未关闭 | |
| RK-016 | provider-variants GH-07（C3 核对，非评审条目） | 规则集越过名单不能点名个人账号，给 Write 角色会让开发账号也能越过保护 | 已改计划（plan"到 D1 才做"第 15 项：先实测，不行由底座会话办组织或 App；解决前守卫为红的类别由你合并） | D3 第 7 步：开发身份开的只改 `docs/tier.md`、只改 `docs/ops/authorizations.md` 的两个 PR 都合不进去；E3 动作 1：机器账号直推 `main` 被拒 | 你 | E3 | 未关闭 | |
| RK-017 | provider-variants VO-15（C3 核对，非评审条目） | Voyage 训练 opt out 没办完就把会员正文、研究日志送去向量化 | 已改计划 | 锁定用例 `library:private-embed-gate`；D1 在 Voyage 控制台读回 opt out 设置后才打开闸门 | library | F2 | 未关闭 | |
| RK-018 | plan-review #01 | 真实测试 key、Neon Auth 联调值进了普通 PR 预览，PR 代码能读到 | 已改计划 | 命令检查：`vercel env ls preview` 只列名称和范围，普通预览没有真实 key 和 `NEON_AUTH_*`；锁定用例 `foundation:debug-page`（普通预览显示"标记变量：无"）；plan 1.14 节"核对"四步 | 你 | E2 | 未关闭 | |
| RK-019 | plan-review #02 | 服务器和 GitHub 的密钥落点、读取者不清，开发身份能读到管理连接或机器令牌 | 已改计划 | D3 第 7 步：开发身份的 PR 合不进去；命令检查：以开发用户运行 `test -r <正式采集器环境文件>`，退出码非 0；`bash ops/systemd/check-isolation.sh` 全部 PASS | 你 | E3 | 未关闭 | 到期点 2027-01-01 由 D3 改 E3：后两项要地基交付 `ops/systemd/`、装好采集器用户后才有对象可查（与 RK-007 同期）；第一项已过（field-notes 第三节“D3 第 7 步”） |
| RK-020 | plan-review #03 | 联调分支或模拟生产上的夹具接口还开着，能写数据 | 已改计划（决定 1 = B） | 锁定用例 `foundation:fixture-auth`；命令检查：`curl -s -o /dev/null -w '%{http_code}' -X POST <manual-test 地址>/api/debug/fixtures/seed` 返回 404；plan"到 D1 才做"第 23 项的四目标隔离演练 | foundation | E3 | 未关闭 | |
| RK-021 | plan-review #04 | 行级策略比计划宽，夹具事务读写到真实行，或生产能清理真实数据 | 已改计划 | 锁定用例 `foundation:table-rw`、`foundation:fixture-cleanup`；`db-advisors.yml` 体检通过 | foundation | E2 | 未关闭 | |
| RK-022 | plan-review #05 | 大文件读回、全量导出撞平台的 4.5 MB 响应上限，分片异常没有定义 | 已改计划 | 锁定用例 `foundation:upload-chunked`、`library:feed-screenshot`、`library:export-roundtrip`；E3 动作 3 最小真实链路的 upload 项 | foundation | F2 | 未关闭 | |
| RK-023 | plan-review #06 | Web、迁移、采集器各自放行，新代码先于迁移上线或重复切换 | 已改计划 | 锁定用例 `foundation:release-switch`；E3 动作 2 带迁移的试点走完全程 | foundation | E3 | 未关闭 | |
| RK-024 | plan-review #07 | 投喂或采集把私网、元数据地址送进同机的正式采集器 | 已改计划 | 锁定用例 `foundation:url-guard`、`collect:url-admission` | foundation | F2 | 未关闭 | |
| RK-025 | plan-review #08 | D1、地基 PR、E2、E3 的前后倒置，阶段证据靠还不存在的产物 | 已改计划 | E2 动作 8：`node .ai/bin/required-tests.mjs proofs` 在地基 PR 报告上证明锁定用例两个视口都真实执行；E3 动作 5 的结论只列受测提交上已有的地基和 `topics` | foundation | E3 | 未关闭 | |
| RK-026 | plan-review #09 | 交付开关已开但证据是旧的、跳过的或只跑了占位；地基用例在板块交付后合法转红 | 已改计划 | 锁定用例 `foundation:registry-collect`（占位被替换前后都成立）；`e2e/support/check-delivered.ts`（交付板块至少 1 条通过、0 条跳过）；E3 动作 4 改弱守卫被拦 | foundation | E3 | 未关闭 | |
| RK-027 | plan-review #10 | 路径归属、迁移编号与类型同步、过时 PR 把正确的 PR 卡住 | 已改计划 | 命令检查：`node .github/scripts/path-pattern.mjs owners docs/modules.json <jobs.ts、首页、CLI、setup-check.ts、/api/v1/[...path]/route.ts、交付开关、板块迁移>`（C3 已跑，每条一个非地基业主）；E3 动作 2 试点的迁移与类型同步 PR | foundation | E3 | 未关闭 | |
| RK-028 | plan-review #11 | 共享真实配额被耗尽，或预算闸按低估金额放行，CI 发出真实调用 | 已改计划（决定 2 = A） | 锁定用例 `foundation:budget-reserve`（零外呼、超预留停用）；命令检查：`pnpm test src/lib/net`（Mock 模式拒绝外部主机） | foundation | E2 | 未关闭 | |
| RK-029 | plan-review #12 | 中断恢复时重复提交批次、重复发邮件，或结果与账本、游标不一致 | 已改计划 | 锁定用例 `foundation:batch-resume`、`foundation:alert-dedupe` | foundation | E2 | 未关闭 | |
| RK-030 | plan-review #13 | 故障后没有可观测的终态，空转或永久停住 | 已改计划 | 锁定用例 `collect:source-failure-isolated`；E3 动作 4：外部服务不可用演练（与 RK-010 同一次） | foundation | E3 | 未关闭 | |
| RK-031 | plan-review #14 | 任务上下文、夹具注入和板块自有表的清理没有契约，消费者写不出测试 | 已改计划 | 锁定用例 `foundation:fixture-cleanup`、`foundation:table-rw`；E1b 契约缺口审计（`docs/contract-gaps.md`） | foundation | E2 | 未关闭 | |
| RK-032 | plan-review #15 | 部分板块缺可调用、可拒绝的上游入口，只靠占位通过 | 已改计划 | E2 契约矩阵 0 缺口（`node .ai/bin/contract-matrix.mjs`）；`docs/field-notes.md` 里每条 W 的上游证明回执 | foundation | F2 | 未关闭 | |
| RK-033 | plan-review #16 | 共享表和队列的写权、领取不清，并发处理重复或互相覆盖 | 已改计划 | 锁定用例 `collect:fetch-request`（两个并发运行，每条投喂只处理一次） | collect | F2 | 未关闭 | |
| RK-034 | direction-review CR-001 #1 | 能过预览部署保护的人都能拿到模拟维护者身份 | 已改计划 | 锁定用例 `foundation:manual-enter`（没有入场码就没有按钮、用过的链接 403、跨站 403）；"到 D1 才做"第 23 项隔离演练里人工入口的三行 | foundation | E2 | 未关闭 | |
| RK-035 | direction-review CR-001 #2 | 本机客户端把放行密钥或令牌发给别的主机 | 已改计划 | 离线测试 `pnpm test -- src/lib/net/hub-fetch.test.ts`（只发给 `AR_BASE_URL` 那个主机、只走 HTTPS、跨主机跳转去掉令牌和放行头） | foundation | E2 | 未关闭 | |
| RK-036 | direction-review CR-001 #3 | F2 中断时放行密钥留在你的电脑上 | 已改计划 | 第 10、16 条改用本机开发服务器，电脑上不放放行密钥。F2 收尾在你电脑的仓库根目录用 PowerShell 运行 `[bool](Select-String -Path .env.local -Pattern '^VERCEL_AUTOMATION_BYPASS_SECRET=' -Quiet)`，输出 False（只说有没有，不显示内容）；临时 MCP 配置文件已删 | 你 | F2 | 未关闭 | |
| RK-037 | direction-review CR-001 #4 | 浏览器和本机客户端不在同一次验收运行里，读不回或清不掉 | 已改计划 | 锁定用例 `access:token-create-revoke`（人工验收运行里生成的令牌只看到本运行的资料）、`member-sites:read-pace`、`foundation:fixture-cleanup` | access | F2 | 未关闭 | |
| RK-038 | direction-review CR-001 #5 | 模拟会话调用真实服务、发真邮件或写错库 | 已改计划 | 锁定用例 `foundation:manual-enter`（环境矩阵含本机 `sandbox`、`manual-test`、模拟生产）；"到 D1 才做"第 23 项隔离演练 | foundation | E2 | 未关闭 | |
| RK-039 | direction-review CR-001 #6 | F2 的任务按钮缺前置条件或混进不该点的任务，串不起来 | 已改计划 | 锁定用例 `foundation:manual-run-jobs`（`host: local` 不可点）；各业务板块经夹具 `run-jobs` 的锁定用例（同一个函数） | foundation | F2 | 未关闭 | |
| RK-040 | direction-review CR-001 #7 | 函数被平台强行结束后，任务一直显示"正在跑" | 已改计划 | 锁定用例 `foundation:manual-run-jobs`；离线测试 `pnpm test -- src/lib/fixtures/manual.test.ts`（模拟中断，租约过期后接着跑、不重复处理） | foundation | E2 | 未关闭 | |
| RK-041 | direction-review CR-001 #8 | 收尾清理误删进行中的验收，或留下遗留数据 | 已改计划 | 锁定用例 `foundation:fixture-cleanup`；离线测试 `pnpm test -- src/lib/fixtures/manual.test.ts`（回收任务只清 7 天前的、每轮最多 3 个、最多 3 个活跃运行）；F2 收尾夹具 `inspect?what=manual-runs` 里没有本次签发的编号 | foundation | F2 | 未关闭 | |
| RK-042 | plan-review CR-001 #01 | 本机签了入场链接，收尾却没有能用的清理入口；Windows 上读不到 `.env.local` | 已改计划 | "到 D1 才做"第 23 项人工验收入口 E2 演练的"Windows"一行（`pnpm manual-ticket issue` → 进入 → `cleanup`） | foundation | E2 | 未关闭 | |
| RK-043 | plan-review CR-001 #02 | 人工验收名额被自动测试占满，正确的 PR 一直拿到 429 | 已改计划 | 锁定用例 `foundation:manual-enter`（同一入场码并发只进一个）；第 23 项 E2 演练的"名额"一行 | foundation | E2 | 未关闭 | |
| RK-044 | plan-review CR-001 #03 | `lookup_api_token` 的属主和授权没定，夹具令牌失效或被迫放大权限 | 已改计划 | 第 23 项 E2 演练的 `lookup_api_token` 一行（五种合成令牌、未授权角色被拒）；锁定用例 `access:token-create-revoke` | foundation | E2 | 未关闭 | |
| RK-045 | plan-review CR-001 #04 | `manual-test` 关了人工登录，却仍接受人工验收运行的令牌并按 `sandbox` 执行 | 已改计划 | 离线测试 `pnpm test -- src/features/access/`（`sandbox`、夹具关时 `run_closed`，零适配器调用、零账本、零发件）；锁定用例 `access:api-no-token` | access | F2 | 未关闭 | |
| RK-046 | plan-review CR-001 #05 | 回收没有执行者，清理和写入之间缺互斥 | 已改计划 | 第 23 项 E2 演练的"清理"一行（过期、未过期、有任务领着；中断续清；新写入被拒） | foundation | E2 | 未关闭 | |
| RK-047 | plan-review CR-001 #06 | 按钮重试、夹具调用和真正的下一轮分不清，重复开一轮或卡住第二轮 | 已改计划 | 锁定用例 `foundation:manual-run-jobs`（同一 `invocationId` 不多跑一轮）；离线测试 `pnpm test -- src/lib/fixtures/manual.test.ts`（测试时钟、合成批次、按钮和夹具并发） | foundation | E2 | 未关闭 | |
| RK-048 | plan-review CR-001 #07 | 哪些任务能手动跑只有界面判断，没有服务端契约 | 已改计划 | 锁定用例 `foundation:manual-run-jobs`（`disabled` 任务直接 POST 被拒、"没事可做"不记成功）；E1b 契约缺口审计（`docs/contract-gaps.md`）里 W-06 的 `manual` 字段 | foundation | E2 | 未关闭 | |
| RK-049 | plan-review CR-001 #08 | 部署演练漏了 `run-job`，e2e 也没核对实际连的测试库 | 已改计划 | 第 23 项人工验收入口三个接口一起查；e2e 全局准备的"测试库身份"核对（3.5 节），指向第二个测试 schema 时在第一次写入前停下 | foundation | E2 | 未关闭 | |
| RK-050 | plan-review CR-001 #09 | F2 把真实会员正文写进共用测试库 | 已改计划（AI 按推荐定：F2 用合成会员站点，真实站点只用 `--dry-run` 在本机核对） | 锁定用例 `member-sites:read-pace`（合成站点）；"交付后、F2 前"真实站点联调时，`inspect` 显示这次没有新增投喂 | member-sites | F2 | 未关闭 | |
| RK-051 | plan-review CR-001 #10 | 新增验收只靠占位通过，接线回执说不清用的是哪个上游 | 已改计划 | E2 契约矩阵 0 缺口（`node .ai/bin/contract-matrix.mjs`）；W-09 两个板块交付后的重跑回执（写明占位还是正式、上游提交） | access | F2 | 未关闭 | |
| RK-052 | plan-review CR-001 #11 | 新变量的读者、必填条件和 `E2E_FIXTURE_TOKEN` 的落点例外没写清，生成或预检会出错 | 已改计划 | `node scripts/check-stage0.mjs --env-file .env.example` 对每个新变量报出读者和必填条件；1.14 节"核对"四步 | foundation | E2 | 未关闭 | |
| RK-053 | plan-review CR-001 #12 | F2 的步骤顺序和"成功"的判定有几处照做不了 | 已改计划 | F2 照 `docs/acceptance-script.md` 第 3、4、11、14 条走一遍，每条都能判通过或记下问题（手册 F2 完成标准第 2 条） | 你 | F2 | 未关闭 | |
| RK-054 | plan-review CR-001 #13 | 入场码留在跳转地址、日志或 CI 产物里 | 已改计划 | 锁定用例 `foundation:manual-enter`（进入后地址不带入场码、`no-store`）；第 23 项 E2 演练的"入场码不留痕"一行 | foundation | E2 | 未关闭 | |
| RK-055 | direction-review CR-002 #1 | 订阅通道在目标服务器上用不起来（模型、结构化输出、长期凭证），后台整理停摆 | 你决定后改 | 接入清单的订阅 E3 冒烟（测试窗口内最小调用，核对 CC 各行标 E3 的）；F2 订阅真实核对（5 条合成资料跑完初筛和深读，写进测试库） | foundation | F2 | 未关闭 | |
| RK-056 | direction-review CR-002 #2 | 私有资料经订阅通道送出，适用个人条款，可能被用于训练 | 不采纳：你 2026-12-28 定私有内容和公开资料一样走订阅，不以训练开关为前提（不在乎训练，日常 Claude Code 本来就走订阅） | 不需要：不做分流 | foundation | E2 | 不采纳 | 你的确认（2026-12-28 对话，记在 `docs/questionnaire.md` 的 CR-002-2） |
| RK-057 | direction-review CR-002 #3 | 复核、裁判和深读用同一个模型，复核失去独立性 | 你决定后改（只换通道、初筛换 Sonnet 5.6，复核和裁判仍是 Opus 5.6） | 锁定用例 `assess:low-confidence`（`adapter-calls` 显示 `assess.recheck` 的模型和深读不同）；路由表离线测试断言复核、裁判的模型不同于深读 | foundation | E2 | 未关闭 | |
| RK-058 | direction-review CR-002 #4 | 开发身份经调用桥占用正式订阅额度 | 已改计划 | E3 演练：开发用户连正式套接字被拒、测试窗口外连测试套接字返回 `window_closed`；`bash ops/systemd/check-isolation.sh` 的 `ar-claude` 检查项全部 PASS。CR-003：直接使用订阅不经调用桥，属接受的风险 | foundation | E3 | 未关闭 | |
| RK-059 | direction-review CR-002 #5 | 超时、重启或切换通道时，整理任务重复做或丢结果 | 已改计划 | 锁定用例 `foundation:claude-sub-roundtrip`（结果不明再试、第 3 次挂起、同键读回、迟到结果丢弃、切换时在途不交出）；E2 中断注入演练（发出前后、业务写入前后、两个 worker 抢同一任务），回执记 `docs/stage0-report.md` | foundation | E2 | 未关闭 | |
| RK-060 | direction-review CR-002 #6 | 每晚吞吐不够，深读和雷达积压追不上 | 已改计划 | F2 订阅真实核对记下每次调用耗时，按实测重算每晚容量；锁定用例 `foundation:claude-sub-status` 显示排队数和最老任务等待时间 | foundation | F2 | 未关闭 | |
| RK-061 | direction-review CR-002 #7 | 订阅通道没从正常任务入口验过，只靠状态页的测试变绿 | 已改计划 | 锁定用例 `foundation:claude-sub-roundtrip`（运行器到订阅后端到测试库）；F2 订阅真实核对 | foundation | F2 | 未关闭 | |
| RK-062 | direction-review CR-002 #8 | 额度用完后，Console 组织或订阅接着按量扣钱 | 已改计划 | D1 读回：Console 组织没有另买的额度、没开自动充值；claude.ai 的按量付费设置关着（接入清单新项，证据写进该项） | 你 | D3 | 已关闭 | 接入清单 claude-sub-account（2027-01-01 通过）：claude.ai 额外用量关着，Console 组织没另买额度、没开自动充值（你读回） |
| RK-063 | direction-review CR-002 #9 | 有入口没进路由表，私自选通道或模型，预算归属不清 | 已改计划 | 路由表离线测试列全 1.17 节表里的全部路由名；E2 契约矩阵 0 缺口（`node .ai/bin/contract-matrix.mjs`）；W-09 交付回执里问答四个入口各一次 | foundation | E2 | 未关闭 | |
| RK-064 | direction-review CR-002 #10 | 凭证到期、版本变化或停用后没人接手，订阅通道静默停摆 | 已改计划 | 离线测试：第 330 天起提醒、版本不一致即停用（合成样例 `cc-version-mismatch`）；锁定用例 `foundation:claude-sub-status` 显示签发日期和最近一次成功 | foundation | E2 | 未关闭 | |
| RK-065 | plan-review CR-002 #01 | 订阅 Mock 用例要改部署配置才能跑，两个 PR、桌面和手机争同一份配置 | 已改计划 | 锁定用例 `foundation:claude-sub-roundtrip`（夹具按运行编号切订阅 Mock，并行两个运行再重跑一个，真实套接字连接数为零）；回执记 `docs/stage0-report.md` | foundation | E2 | 未关闭 | |
| RK-066 | plan-review CR-002 #02 | 测试窗口开着时，同一身份下的其他进程用掉场次次数，或重跑重复扣额度 | 已改计划（部分采纳：不另设验收身份，理由见计划"CR-002 细节评审处理记录" #02） | E3 演练：场次用完后第 4 次请求在启动命令行前被拒；假命令行离线测试（扣次数后重启、并发、跨窗口）；结果记接入清单的订阅 E3 项 | foundation | E3 | 未关闭 | |
| RK-067 | plan-review CR-002 #03 | E3、F2、G2 的订阅真实核对没有可照做的步骤，核对结论不可信 | 已改计划 | E3 按 1.17 节"三个真实核对"做（接入清单订阅 E3 项）；F2 验收脚本的订阅一条；G2 正式探针前后正式业务行零变化 | foundation | F2 | 未关闭 | |
| RK-068 | plan-review CR-002 #04 | 订阅凭证或 `CLAUDE_BACKEND` 落点错，同步进工作树或进了不该进的环境 | 已改计划 | `node scripts/check-stage0.mjs --env-file .env.example` 对 `CLAUDE_CODE_OAUTH_TOKEN` 报禁止；用假值演练 `sync-env-local.mjs` 拒绝复制；1.14 节"核对"四步 | foundation | E2 | 未关闭 | |
| RK-069 | plan-review CR-002 #05 | 私有内容拼进订阅请求，授权关着或撤销时仍送出 | 不采纳：同 RK-056，你改定私有内容不分流 | 不需要：不做分流 | foundation | E2 | 不采纳 | 你的确认（2026-12-28 对话） |
| RK-070 | plan-review CR-002 #06 | API 到额时各档的允许范围被各自解读，未授权的请求照样外呼 | 已改计划 | E2 离线组合：两条线分别到 70/80/90/100%、组织额度耗尽、订阅仍可用，断言未授权请求零外呼、账本归属正确 | foundation | E2 | 未关闭 | |
| RK-071 | plan-review CR-002 #07 | 业务结果和任务状态不在一个事务里，中断后"任务完成、结果缺失"或重复入库 | 已改计划 | 锁定用例 `foundation:claude-sub-roundtrip`、`assess:triage-subscription`；E2 中断注入演练（见 RK-059） | foundation | E2 | 未关闭 | |
| RK-072 | plan-review CR-002 #08 | 配额、单并发和重试规则互相打架，空转或额度被重置 | 已改计划 | 假命令行离线测试：两个入口并发打、扣次数后重启、拨钟跨窗口和日界、三晚积压仍有排空进展；F2 容量实测（RK-060） | foundation | E2 | 未关闭 | |
| RK-073 | plan-review CR-002 #09 | 状态页读不到桥状态，恢复按钮点了没人核对就恢复外呼 | 已改计划 | 锁定用例 `foundation:claude-sub-status`（重复点只一条请求、`verify` 通过才恢复、陌生账号 403、状态过期显示）；第 6 节 S-52～S-57 的读写证明 | foundation | E2 | 未关闭 | |
| RK-074 | plan-review CR-002 #10 | 板块验收依赖的新入口没登记全，板块各自选通道或猜队列状态 | 已改计划 | E2 契约矩阵 0 缺口；W-05 整理状态由 `strategy:monthly-review` 证明；W-11 消费者各自从正常入口跑成功和拒绝路径，回执记 `docs/wiring.md` | foundation | E2 | 未关闭 | |
| RK-075 | plan-review CR-002 #11 | 锁定用例全绿但板块正常任务没走订阅 | 已改计划 | 锁定用例 `assess:triage-subscription` 和 `radar:weekly-once`、`notes:monthly-review`、`strategy:monthly-review` 的订阅断言；E2 演练三种绕过（只翻开关、跳过订阅断言、改走 API）都不能放行 | foundation | F2 | 未关闭 | |
| RK-076 | plan-review CR-002 #12 | 桥目录没进受保护路径，业务 PR 能改它；或订阅回执卡住普通 PR | 已改计划 | E2 动作 3 移入 `^ops/claude-run/` 后，用碰桥目录的业务 PR 演练守卫拒绝；两个不重叠的 PR 按 `overlap.mjs` 先后合入 | foundation | E2 | 未关闭 | |
