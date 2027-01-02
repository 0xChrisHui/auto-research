import { request, type FullConfig } from "@playwright/test";
import { FIXTURE_HEADER, fixtureToken } from "./fixtures";

// 第一次写测试数据前核对目标（计划 3.5"CI 目标核对"）：库名、角色、业务 schema、部署提交对不上就停下，不写任何行。
type Identity = { database: string; role: string; schema: string; sha: string | null };

export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL;
  const token = fixtureToken();
  if (!token) {
    if (process.env.CI) throw new Error("缺 E2E_FIXTURE_TOKEN：写进仓库 Secret E2E_SETTINGS_JSON，见 docs/stage0-report.md");
    console.warn("没有 E2E_FIXTURE_TOKEN：要用夹具的用例会失败。本机在 .env.local 里设同一个值。");
    return;
  }
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const context = await request.newContext({
    baseURL,
    extraHTTPHeaders: { [FIXTURE_HEADER]: token, ...(bypass ? { "x-vercel-protection-bypass": bypass } : {}) },
  });
  try {
    const response = await context.get("/api/debug/fixtures/inspect?what=identity");
    if (!response.ok()) throw new Error(`读不到测试库身份：HTTP ${response.status()}（夹具没开，或令牌不对）`);
    const identity = (await response.json()) as Identity;

    const problems: string[] = [];
    const expectedDatabase = process.env.E2E_EXPECTED_DATABASE_NAME;
    const remote = Boolean(process.env.BASE_URL);
    if (expectedDatabase && identity.database !== expectedDatabase) problems.push("库名和 E2E_EXPECTED_DATABASE_NAME 不一致");
    if (remote) {
      if (!expectedDatabase) problems.push("没有 E2E_EXPECTED_DATABASE_NAME");
      if (identity.role !== "test_web") problems.push(`角色是 ${identity.role}，应为 test_web`);
      if (identity.schema !== "business_test") problems.push(`业务 schema 是 ${identity.schema}，应为 business_test`);
      const sha = process.env.DEPLOYMENT_SHA;
      if (sha && identity.sha !== sha) problems.push("部署提交和 DEPLOYMENT_SHA 不一致");
    } else {
      if (identity.schema === "business_prod" || identity.role.startsWith("prod_")) problems.push("连到了生产库");
    }
    if (problems.length > 0) throw new Error(`目标核对不通过，停下不写任何行：${problems.join("；")}`);
  } finally {
    await context.dispose();
  }
}
