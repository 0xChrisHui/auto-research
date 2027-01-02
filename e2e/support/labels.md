<!-- 冻结副本：来源 docs/plan.md 的"界面名称表"一节，E1 时由 node .ai/bin/gen-labels.mjs 生成。勘误改这个文件，再运行 node .ai/bin/gen-labels.mjs --frozen。 -->

## 界面名称表

"固定名称加动态值"的状态（例如"边界版本"后面跟版本号、"已用"后面跟金额），表里只写固定部分。spec 先按名称找到元素，再核对它旁边的值。

| 键 | 位置 | 角色 | 名称（zh） |
|---|---|---|---|
| nav.search | 全局导航 | link | 检索 |
| nav.topics | 全局导航 | link | 课题 |
| nav.feed | 全局导航 | link | 投喂 |
| nav.radar | 全局导航 | link | 前沿议题 |
| nav.notes | 全局导航 | link | 研究日志 |
| nav.alerts | 全局导航 | link | 提醒 |
| nav.strategy | 全局导航 | link | 策略 |
| nav.lab | 全局导航 | link | 实验台 |
| nav.budget | 全局导航 | link | 预算 |
| nav.status | 全局导航 | link | 运行状态 |
| nav.settings | 全局导航 | link | 设置 |
| login.form.email | 登录页 /login | textbox | 邮箱 |
| login.form.submit | 登录页 /login | button | 登录 |
| login.forbidden.message | 任意工作台页（陌生账号） | text | 只有维护者能使用这个工作台 |
| login.mock.enter | 登录页 /login?ticket= | button | 以维护者进入（模拟） |
| login.mock.invalid | 登录页 /login?ticket= | text | 入场链接无效或已用过 |
| debug.page.env | /debug | text | 环境：preview |
| debug.page.runs | /debug | table | 运行记录 |
| debug.page.markerNone | /debug | text | 标记变量：无 |
| debug.jobs.region | /debug | region | 后台任务 |
| debug.jobs.run | /debug | button | 跑一次 |
| debug.jobs.localOnly | /debug | text | 只在你电脑上跑 |
| debug.jobs.busy | /debug | text | 正在跑 |
| debug.jobs.nothingToDo | /debug | text | 没事可做 |
| status.page.plan | /status | region | 采集计划 |
| status.page.capabilities | /status | region | 能力开关 |
| status.page.alerts | /status | region | 最近提醒 |
| status.page.claudeCheck | /status | button | 检查 Claude 连接 |
| status.page.claudeOk | /status | text | 连接正常（模拟） |
| status.page.xGate | /status | button | 标记 X 已通过小额实测 |
| status.page.voyageGate | /status | button | 标记 Voyage 训练已关闭 |
| status.page.claudeSub | /status 能力开关 | text | Claude 订阅通道 |
| status.capability.subMock | /status 能力开关 | text | 订阅（模拟） |
| status.capability.subUsedToday | /status 能力开关 | text | 今天已用 |
| status.capability.subQueue | /status 能力开关 | text | 排队 |
| status.capability.subOldest | /status 能力开关 | text | 最老任务已等 |
| status.capability.subTokenIssued | /status 能力开关 | text | 凭证签发日期 |
| status.capability.subLimit | /status 能力开关 | text | 已到订阅上限 |
| status.capability.subAuthFailed | /status 能力开关 | text | 订阅凭证失效 |
| status.capability.subResume | /status 能力开关 | button | 恢复订阅通道 |
| status.capability.subHeld | /status 能力开关 | text | 挂起的整理任务 |
| status.capability.subLastOk | /status 能力开关 | text | 最近一次成功 |
| status.capability.subStale | /status 能力开关 | text | 状态未更新 |
| status.plan.outOfBounds | /status 采集计划 | text | 不在边界内，已忽略 |
| status.plan.blocked | /status 采集计划 | text | 已屏蔽 |
| status.capability.mock | /status 能力开关 | text | 模拟 |
| status.capability.vectorOff | /status 能力开关 | text | 向量检索：未开启 |
| status.capability.xOff | /status 能力开关 | text | 未开启（待小额实测） |
| status.capability.exaPaused | /status 能力开关 | text | Exa：额度用完，本周期暂停 |
| status.capability.blueskySearchOff | /status 能力开关 | text | Bluesky 关键词搜索：已关闭（需要登录） |
| status.capability.siteRelogin | /status 能力开关 | text | 需要重新登录 |
| status.capability.labOff | /status 能力开关 | text | 实验：已关闭 |
| status.alerts.budget80 | /status 最近提醒 | text | 预算已用 80% |
| status.alerts.xCap | /status 最近提醒 | text | X 本月花费到封顶 |
| status.alerts.relogin | /status 最近提醒 | text | 需要重新登录： |
| status.alerts.recipientRefused | /status 最近提醒 | text | 收件地址不在已批准名单 |
| budget.page.table | /budget | table | 本月预算 |
| budget.page.subscription | /budget | text | 订阅（折合） |
| sample.page.link | /debug/sample | textbox | 链接 |
| sample.page.submit | /debug/sample | button | 投喂样板 |
| sample.page.upload | /debug/sample | button | 上传截图 |
| sample.page.progress | /debug/sample | progressbar | 上传进度 |
| sample.page.done | /debug/sample | text | 已收到 |
| sample.page.image | /debug/sample | img | 样板截图 |
| sample.page.query | /debug/sample | searchbox | 检索样板 |
| sample.page.search | /debug/sample | button | 搜索样板 |
| sample.page.rejected | /debug/sample | text | 地址不允许 |
| sample.page.schemeRejected | /debug/sample | text | 只支持 http 和 https |
| topics.list.create | /topics | button | 新建课题 |
| topics.create.idea | /topics/new | textbox | 一句话说说你想调研什么 |
| topics.create.generate | /topics/new | button | 生成开题问卷 |
| topics.questionnaire.submit | /topics/new | button | 整合需求 |
| topics.brief.title | /topics/new | text | 调研需求 |
| topics.brief.propose | /topics/new | button | 提出策略 |
| topics.strategy.keywords | /topics/new | text | 关键词 |
| topics.strategy.channels | /topics/new | text | 渠道 |
| topics.strategy.frequency | /topics/new | text | 频率 |
| topics.strategy.budgetShare | /topics/new | text | 预算份额 |
| topics.strategy.start | /topics/new | button | 开始 |
| topics.state.pending | 课题页 | text | 待开始 |
| topics.state.active | 课题页 | text | 进行中 |
| topics.state.paused | 课题页 | text | 已暂停 |
| topics.state.archived | 课题页 | text | 已归档 |
| topics.detail.pause | /topics/[topicId] | button | 暂停 |
| topics.detail.resume | /topics/[topicId] | button | 恢复 |
| topics.detail.archive | /topics/[topicId] | button | 归档 |
| topics.detail.trash | /topics/[topicId] | button | 移到回收站 |
| topics.detail.boundsVersion | /topics/[topicId] | text | 边界版本 |
| topics.detail.effective | /topics/[topicId] | region | 生效策略 |
| topics.detail.blocked | /topics/[topicId] | text | 已屏蔽 |
| topics.blocklist.kind | /topics/[topicId] | combobox | 屏蔽类型 |
| topics.blocklist.value | /topics/[topicId] | textbox | 要屏蔽的来源、人或话题 |
| topics.blocklist.add | /topics/[topicId] | button | 加入屏蔽名单 |
| topics.trash.list | /topics | region | 回收站 |
| topics.trash.purgeAfter | /topics | text | 30 天后可永久删除 |
| topics.trash.preview | /topics | button | 预演永久删除 |
| topics.trash.unauthorized | /topics | text | 永久删除未授权，不会自动执行 |
| people.list.add | /people | button | 添加人物 |
| people.form.name | /people | textbox | 姓名或称呼 |
| people.form.role | /people | textbox | 公开职业身份 |
| people.form.evidence | /people | textbox | 出处链接 |
| people.form.save | /people | button | 保存 |
| people.form.evidenceRequired | /people | text | 每条都要有出处 |
| claim.detail.quote | /claims/[claimId] | region | 原句 |
| claim.detail.rating | /claims/[claimId] | text | 评级 |
| claim.detail.corroboration | /claims/[claimId] | text | 独立印证 |
| claim.detail.markWrong | /claims/[claimId] | button | 标为错误 |
| claim.detail.reason | /claims/[claimId] | textbox | 错在哪里 |
| claim.detail.confirm | /claims/[claimId] | button | 确认标错 |
| claim.state.wrong | /claims/[claimId] | text | 已标错 |
| claim.state.lowConfidence | /claims/[claimId] | text | 可信度低 |
| claim.state.newEvidence | /claims/[claimId] | text | 有新证据 |
| claim.state.overturned | /claims/[claimId] | text | 已被推翻 |
| search.box.query | 首页 / | searchbox | 检索 |
| search.box.submit | 首页 / | button | 搜索 |
| search.result.empty | 首页 / | text | 没有找到，试试换个说法 |
| search.result.noteTag | 首页 / | text | 研究日志 |
| search.result.rerankDown | 首页 / | text | 重排暂不可用 |
| ask.box.question | 首页 / | textbox | 提问 |
| ask.box.submit | 首页 / | button | 提问 |
| ask.result.noSource | 首页 / | text | 没有足够出处，不回答 |
| feed.form.text | /feed | textbox | 贴文字 |
| feed.form.link | /feed | textbox | 贴链接 |
| feed.form.file | /feed | button | 选择截图或文件 |
| feed.form.submit | /feed | button | 投喂 |
| feed.form.progress | /feed | progressbar | 上传进度 |
| feed.form.received | /feed | text | 已收到 |
| feed.form.tooLarge | /feed | text | 文件太大（上限 20 MB） |
| export.page.all | /export | button | 导出全部 |
| item.detail.corrected | /items/[itemId] | text | 已更正 |
| item.detail.screenshot | /items/[itemId] | img | 投喂的截图 |
| item.detail.private | /items/[itemId] | text | 私有 |
| settings.menu.tokens | /settings | link | 令牌 |
| tokens.list.create | /settings/tokens | button | 生成令牌 |
| tokens.list.revoke | /settings/tokens | button | 吊销 |
| tokens.form.name | /settings/tokens | textbox | 令牌名称 |
| tokens.form.scope | /settings/tokens | combobox | 权限范围 |
| tokens.form.scopeRead | /settings/tokens | option | 只读 |
| tokens.form.scopeIngest | /settings/tokens | option | 投喂 |
| tokens.form.confirm | /settings/tokens | button | 确认生成 |
| tokens.form.once | /settings/tokens | text | 只显示这一次，请现在复制 |
| radar.issue.who | /radar | text | 谁在讨论 |
| radar.issue.views | /radar | text | 各方观点 |
| radar.issue.heat | /radar | text | 热度 |
| radar.issue.relevance | /radar | text | 和你的关系 |
| radar.issue.direction | /radar | button | 标为我的研究方向 |
| radar.issue.directionTag | /radar | text | 我的方向 |
| radar.page.insufficient | /radar | text | 本周证据不足 |
| radar.known.add | /radar | button | 添加我知道的议题 |
| radar.known.text | /radar | textbox | 议题 |
| radar.known.save | /radar | button | 保存议题 |
| radar.known.tag | /radar | text | 你补充的 |
| radar.digest.styles | /radar | link | 周报样式 |
| radar.digest.chooseA | /radar/digest | button | 选样式一 |
| radar.digest.chooseB | /radar/digest | button | 选样式二 |
| radar.digest.chooseC | /radar/digest | button | 选样式三 |
| alerts.list.mailFailed | /alerts | text | 邮件没发出去：发件身份未配好 |
| notes.list.create | /notes | button | 记一条 |
| notes.form.text | /notes | textbox | 记点什么 |
| notes.form.attach | /notes | button | 附上截图 |
| notes.form.topic | /notes | combobox | 归到课题 |
| notes.form.save | /notes | button | 保存 |
| notes.item.screenshot | /notes | img | 日志截图 |
| notes.item.duplicateHint | /notes | text | 可能和上一条重复 |
| notes.item.merge | /notes | button | 合并这两条 |
| notes.item.sourceCli | /notes | text | 命令行或 MCP |
| notes.page.review | /notes | link | 每月回顾 |
| notes.review.title | /notes/review | text | 本月回顾 |
| strategy.page.current | /strategy | text | 当前生效 |
| strategy.page.methods | /strategy | link | 方法库 |
| strategy.log.rollback | /strategy | button | 回退到这一版 |
| strategy.log.rolledBack | /strategy | text | 回退到版本 |
| strategy.log.voided | /strategy | text | 已作废（超出新边界） |
| strategy.log.rejected | /strategy | text | 超出边界，未采用 |
| strategy.methods.fromMeta | /strategy 方法库 | text | 来自元调研 |
| lab.page.buildSample | /lab | button | 建样本 |
| lab.page.baseline | /lab | button | 跑对照评测 |
| lab.page.bakeoff | /lab | button | 跑模型实测 |
| lab.page.switch | /lab | switch | 实验开关 |
| lab.sample.add | /lab | button | 加入样本 |
| lab.sample.publicOnly | /lab | text | 实验只用公开资料 |
| lab.report.uniqueCount | /lab 报告 | text | 独有高价值资料数 |
| lab.report.verifiable | /lab 报告 | text | 出处可核对的比例 |
| lab.report.costPer | /lab 报告 | text | 每条有效发现的成本 |
| lab.report.baselineName | /lab 报告 | text | 普通搜索（Exa） |
| lab.report.suggestSwitch | /lab 报告 | text | 建议切换 |
| lab.report.noSwitch | /lab 报告 | text | 不切换 |
| lab.report.paymentFail | /lab 报告 | text | 未完成：候选模型付款问题 |
| lab.report.noReport | /lab 报告 | text | 失败：没有报告 |
| lab.report.noSources | /lab 报告 | text | 无效：没有来源 |
| lab.report.done | /lab 报告 | text | 完成 |
