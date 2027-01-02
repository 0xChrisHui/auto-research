# auto-research

长期挖信息、随时调得出来、回答带出处和可信度的个人信息库。给自己用（工作台只有维护者能登录）；模板部分让别人能自己搭一套。

> 还在开发，没有上线。

## 打算有哪些功能

- 按每个课题的搜索策略定时采集，整理、去重、打可信度分；每月复盘一次策略。
- 工作台：检索和提问、前沿议题、研究日志、投喂资料、预算和运行状态。
- 查询入口：MCP 工具和命令行 `ar`，在别的项目里直接查自己的资料库。
- 模板：新手能先在自己电脑上跑起来。

现在做完的是地基：外壳与登录守卫、数据库迁移与访问层、各外部服务适配器和预算闸、采集运行器、上传和样板链路、运行状态页、预算页和调试页。业务功能还没做。

## 本地运行

需要 Node 24.13 以上的 24.x、经 Corepack 固定版本的 pnpm，和一个跑过本仓库迁移的 PostgreSQL 测试库（装了 `vector`、`pg_trgm` 扩展）。只用测试环境和测试密钥。

1. 装依赖：`corepack pnpm install --frozen-lockfile`
2. 把 `.env.example` 复制成 `.env.local`，按注释填值（本机用 `ADAPTER_MODE=mock`、`AUTH_ADAPTER=mock`），再核对：`node scripts/check-stage0.mjs --env-file .env.local`
3. 起开发服务器：`corepack pnpm dev`，打开 <http://localhost:3000>。模拟登录不收密码，另开一个终端运行 `corepack pnpm manual-ticket issue --target http://localhost:3000 --open`，在浏览器里用一次性入场链接进入（要 `E2E_FIXTURES_ENABLED=1` 和 `E2E_FIXTURE_TOKEN`）。
4. 提交前检查：`corepack pnpm verify`。端到端测试：`corepack pnpm e2e`（要测试库和 `.env.local` 里的 `E2E_FIXTURES_ENABLED=1`、`E2E_FIXTURE_TOKEN`）。
