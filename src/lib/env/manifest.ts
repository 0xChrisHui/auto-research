// 变量清单（计划 1.14）：`.env.example` 和 `scripts/check-stage0.mjs` 都读它。
// 本文件不引用任何别的模块，让 node 能直接加载（类型剥离）。

export type Target =
  | "local" // 本机 .env.local、开发用户环境文件
  | "collector" // 服务器正式采集器用户的环境文件
  | "preview" // Vercel 全部预览
  | "manual-test" // 只给联调分支
  | "production" // Vercel Production
  | "github" // GitHub 仓库或 Environment
  | "shell"; // 只在某个终端里临时 export

export type Requirement =
  | "always" // 任何环境都必填
  | "adapter-real" // ADAPTER_MODE 是 sandbox 或 live 时
  | "neon-auth" // AUTH_ADAPTER=neon 时
  | "optional";

export type EnvEntry = {
  name: string;
  description: string;
  sensitive: boolean;
  reader: string;
  targets: readonly Target[];
  required: Requirement;
  /** 由平台提供，不手动配。 */
  system?: boolean;
  /** 在应用的环境文件里见到就报错。 */
  forbidden?: boolean;
  /** 报缺时的"怎么改"。 */
  howToFix?: string;
};

const adapterKey = (name: string, description: string, sensitive = true): EnvEntry => ({
  name,
  description,
  sensitive,
  reader: "适配器",
  targets: ["local", "collector", "manual-test", "production"],
  required: "adapter-real",
});

export const ENV_MANIFEST: readonly EnvEntry[] = [
  {
    name: "DATABASE_URL",
    description: "应用（web 角色）的数据库连接串，用池化串",
    sensitive: true,
    reader: "应用",
    targets: ["local", "preview", "manual-test", "production"],
    required: "always",
    howToFix: "填测试库 test_web 的池化连接串（Neon 控制台里带 -pooler 的那条）。",
  },
  {
    name: "WORKER_DATABASE_URL",
    description: "后台任务（worker 角色）的数据库连接串，只在服务端用",
    sensitive: true,
    reader: "后台任务、预览的夹具 run-jobs",
    targets: ["local", "collector", "preview"],
    required: "always",
    howToFix: "填测试库 test_worker 的池化连接串。",
  },
  {
    name: "DB_SCHEMA",
    description: "业务 schema 名；缺省用角色的默认 search_path（预览槽位才需要填）",
    sensitive: false,
    reader: "数据库访问层",
    targets: [],
    required: "optional",
  },
  {
    name: "ADAPTER_MODE",
    description: "外部服务模式：mock、sandbox 或 live（live 只在正式环境）",
    sensitive: false,
    reader: "应用、任务",
    targets: ["local", "collector", "preview", "manual-test", "production"],
    required: "always",
    howToFix: "本机和预览填 mock，人工联调填 sandbox。",
  },
  {
    name: "AR_ENV",
    description: "正式采集器填 production（才允许 ADAPTER_MODE=live），别处不填",
    sensitive: false,
    reader: "采集器",
    targets: ["collector"],
    required: "optional",
  },
  {
    name: "AR_REPO_URL",
    description: "仓库的 HTTPS 地址，服务器上的更新脚本只读拉代码",
    sensitive: false,
    reader: "ops/systemd 更新脚本",
    targets: ["collector"],
    required: "optional",
  },
  {
    name: "CLAUDE_BACKEND",
    description: "批量整理走哪条通道：api（缺省）或 subscription",
    sensitive: false,
    reader: "Claude 适配器",
    targets: ["local", "collector"],
    required: "optional",
  },
  {
    name: "CLAUDE_CODE_OAUTH_TOKEN",
    description: "订阅凭证：只放在调用桥用户自己的文件里，禁止出现在应用环境",
    sensitive: true,
    reader: "调用桥",
    targets: [],
    required: "optional",
    forbidden: true,
  },
  adapterKey("ANTHROPIC_API_KEY", "Claude API 密钥（测试和正式各一把）"),
  adapterKey("ANTHROPIC_WORKSPACE_ID", "Claude 工作区 ID，启动冒烟时核对响应头", false),
  adapterKey("VOYAGE_API_KEY", "Voyage 嵌入和重排密钥"),
  adapterKey("VOYAGE_BASE_URL", "Voyage 接口入口地址", false),
  adapterKey("EXA_API_KEY", "Exa 搜索密钥"),
  adapterKey("BRAVE_API_KEY", "Brave 搜索密钥"),
  adapterKey("JINA_API_KEY", "Jina 正文抽取密钥"),
  adapterKey("GEMINI_API_KEY", "Gemini 视频处理密钥"),
  adapterKey("XAI_API_KEY", "xAI（X 搜索）密钥"),
  {
    ...adapterKey("META_API_KEY", "Meta 模型密钥，只有测试值，模型实测结束后删掉"),
    targets: ["local", "manual-test"],
  },
  adapterKey("RESEND_API_KEY", "Resend 邮件密钥"),
  adapterKey("OPENALEX_API_KEY", "OpenAlex 密钥"),
  { ...adapterKey("SEMANTIC_SCHOLAR_API_KEY", "Semantic Scholar 密钥（可空，走无密钥通道）"), required: "optional" },
  adapterKey("GITHUB_READ_TOKEN", "GitHub 公开仓库只读令牌"),
  adapterKey("HF_TOKEN", "Hugging Face 只读令牌"),
  {
    name: "AUTH_ADAPTER",
    description: "登录方式：mock（自动测试）或 neon（联调与正式）",
    sensitive: false,
    reader: "应用",
    targets: ["local", "preview", "manual-test", "production"],
    required: "always",
    howToFix: "本机和普通预览填 mock。",
  },
  {
    name: "NEON_AUTH_BASE_URL",
    description: "Neon Auth 服务地址",
    sensitive: false,
    reader: "登录适配器",
    targets: ["manual-test", "production"],
    required: "neon-auth",
  },
  {
    name: "NEON_AUTH_COOKIE_SECRET",
    description: "Neon Auth 会话 cookie 密钥（测试、正式各一套）",
    sensitive: true,
    reader: "登录适配器",
    targets: ["manual-test", "production"],
    required: "neon-auth",
  },
  {
    name: "MAINTAINER_USER_ID",
    description: "维护者账号 ID（mock 登录填假值）",
    sensitive: false,
    reader: "应用",
    targets: ["local", "collector", "preview", "manual-test", "production"],
    required: "always",
    howToFix: "本机和普通预览填一个假值，例如 maintainer-mock。",
  },
  {
    name: "ALERT_RECIPIENTS",
    description: "提醒邮件收件地址白名单，逗号分隔",
    sensitive: false,
    reader: "提醒",
    targets: ["local", "collector", "preview", "manual-test", "production"],
    required: "always",
    howToFix: "本机和普通预览填假地址，例如 owner@example.com。",
  },
  {
    name: "ALERT_FROM",
    description: "提醒邮件的发件人（已验证域名下的地址）；正式环境不填就只在工作台显示",
    sensitive: false,
    reader: "提醒",
    targets: ["collector", "production"],
    required: "optional",
  },
  {
    name: "BUDGET_CYCLE_DAY",
    description: "Claude 份额的计费周期从每月几号起（1～28），不填按 1 号",
    sensitive: false,
    reader: "预算闸",
    targets: ["local", "collector", "production"],
    required: "optional",
  },
  {
    name: "APP_ORIGIN",
    description: "站点对外地址；缺省从请求或 VERCEL_URL 推断",
    sensitive: false,
    reader: "应用",
    targets: ["production"],
    required: "optional",
  },
  {
    name: "AR_TOPICS_DIR",
    description: "课题目录，缺省 research/",
    sensitive: false,
    reader: "命令行、任务",
    targets: ["local", "collector"],
    required: "optional",
  },
  {
    name: "E2E_FIXTURE_TOKEN",
    description: "测试夹具令牌（只在普通预览和本机）",
    sensitive: true,
    reader: "夹具接口、e2e",
    targets: ["local", "preview", "github"],
    required: "optional",
  },
  {
    name: "E2E_FIXTURES_ENABLED",
    description: "夹具开关：普通预览和本机填 1，manual-test 填 0",
    sensitive: false,
    reader: "夹具接口",
    targets: ["local", "preview", "manual-test"],
    required: "optional",
  },
  {
    name: "HEALTH_DEEP_ENABLED",
    description: "健康探针深查开关，只在预览填 1",
    sensitive: false,
    reader: "健康探针",
    targets: ["preview", "manual-test"],
    required: "optional",
  },
  {
    name: "PREVIEW_SCHEMA_MODE",
    description: "预览 schema 槽位开关：slots 开启，缺省所有预览共用测试库",
    sensitive: false,
    reader: "数据库访问层、健康探针",
    targets: ["preview"],
    required: "optional",
  },
  {
    name: "PREVIEW_SLOT_DATABASE_URL",
    description: "开启槽位时预览用的 preview_web 池化连接串",
    sensitive: true,
    reader: "数据库访问层",
    targets: ["preview"],
    required: "optional",
  },
  {
    name: "PREVIEW_SCOPE_MARKER",
    description: "分支级变量隔离的标记，只给 manual-test",
    sensitive: false,
    reader: "/debug",
    targets: ["manual-test"],
    required: "optional",
  },
  {
    name: "REAL_CHAIN_ENABLED",
    description: "最小真实链路端点开关，只给 manual-test",
    sensitive: false,
    reader: "最小真实链路端点",
    targets: ["manual-test"],
    required: "optional",
  },
  {
    name: "REAL_CHAIN_TOKEN",
    description: "最小真实链路令牌；跑 E3 时临时写进主副本根的 .env.local（运行器只读那里），跑完删掉",
    sensitive: true,
    reader: "最小真实链路端点、real-chain.mjs",
    targets: ["manual-test", "shell"],
    required: "optional",
  },
  {
    name: "E3_LOGIN_EMAIL",
    description: "最小真实链路的测试账号邮箱；跑 E3 时临时写进主副本根的 .env.local，跑完删掉",
    sensitive: false,
    reader: "最小真实链路适配器",
    targets: ["shell"],
    required: "optional",
  },
  {
    name: "E3_LOGIN_PASSWORD",
    description: "最小真实链路的测试账号密码；跑 E3 时临时写进主副本根的 .env.local，跑完删掉",
    sensitive: true,
    reader: "最小真实链路适配器",
    targets: ["shell"],
    required: "optional",
  },
  {
    name: "VERCEL_AUTOMATION_BYPASS_SECRET",
    description: "预览部署保护放行密钥，只在 CI 和跑 E3 的终端",
    sensitive: true,
    reader: "CI、健康探针、E3 运行器",
    targets: ["github", "shell"],
    required: "optional",
  },
  {
    name: "AR_BASE_URL",
    description: "本机任务、命令行、MCP 访问的工作台地址",
    sensitive: false,
    reader: "hubFetch",
    targets: ["local"],
    required: "optional",
  },
  {
    name: "AR_TOKEN",
    description: "本机任务、命令行、MCP 的个人令牌",
    sensitive: true,
    reader: "hubFetch",
    targets: ["local"],
    required: "optional",
  },
  {
    name: "E2E_SETTINGS_JSON",
    description: "GitHub 密钥：一段 JSON，e2e 工作流按 E2E_ 前缀导出",
    sensitive: true,
    reader: "e2e 工作流",
    targets: ["github"],
    required: "optional",
  },
  {
    name: "TEST_MIGRATOR_DATABASE_URL",
    description: "测试库迁移串，只在 GitHub db-admin Environment",
    sensitive: true,
    reader: "测试迁移、体检",
    targets: ["github"],
    required: "optional",
  },
  {
    name: "SCHEMA_DATABASE_URL",
    description: "生产迁移串，只在 GitHub prod-db-admin Environment",
    sensitive: true,
    reader: "生产迁移",
    targets: ["github"],
    required: "optional",
  },
  {
    name: "VERCEL_ENV",
    description: "系统变量：production 或 preview，不手动配",
    sensitive: false,
    reader: "应用",
    targets: [],
    required: "optional",
    system: true,
  },
  {
    name: "VERCEL_GIT_COMMIT_REF",
    description: "系统变量：部署的分支名",
    sensitive: false,
    reader: "应用",
    targets: [],
    required: "optional",
    system: true,
  },
  {
    name: "VERCEL_GIT_COMMIT_SHA",
    description: "系统变量：部署的提交号",
    sensitive: false,
    reader: "应用",
    targets: [],
    required: "optional",
    system: true,
  },
  {
    name: "VERCEL_URL",
    description: "系统变量：部署域名",
    sensitive: false,
    reader: "应用",
    targets: [],
    required: "optional",
    system: true,
  },
];

export const ADAPTER_MODES = ["mock", "sandbox", "live"] as const;
export const CLAUDE_BACKENDS = ["api", "subscription"] as const;
export const AUTH_ADAPTERS = ["mock", "neon"] as const;

export function renderEnvExample(entries: readonly EnvEntry[] = ENV_MANIFEST): string {
  const lines = [
    "# 由 src/lib/env/manifest.ts 生成（node scripts/gen-env-example.mjs）。只列名字和说明，不填值。",
    "# 系统变量（VERCEL_*）由平台提供，不用手动配。",
    "",
  ];
  for (const entry of entries) {
    const tags = [
      entry.sensitive ? "敏感" : "不敏感",
      entry.system ? "系统变量" : requirementText(entry.required),
    ];
    if (entry.forbidden) {
      lines.push(`# 禁止：${entry.description}。复制本文件后删掉这一行。`);
    } else {
      lines.push(`# ${entry.description}（${tags.join("，")}）`);
    }
    lines.push(`${entry.name}=`, "");
  }
  return lines.join("\n");
}

export function requirementText(required: Requirement): string {
  switch (required) {
    case "always":
      return "必填";
    case "adapter-real":
      return "ADAPTER_MODE 为 sandbox 或 live 时必填";
    case "neon-auth":
      return "AUTH_ADAPTER 为 neon 时必填";
    default:
      return "可不填";
  }
}
