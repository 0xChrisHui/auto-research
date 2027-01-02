// 运行环境判定（计划 3.1 第 10 项、3.5）。只看传入的变量，方便离线测环境矩阵。

export type EnvLike = Record<string, string | undefined>;
export type DeployKind = "production" | "preview" | "local" | "unknown";

/**
 * local 指本机开发服务器：没有 VERCEL_ENV（或 vercel dev 的 development）且 NODE_ENV=development。
 * Vercel 预览的 NODE_ENV 也是 production，所以只能用 VERCEL_ENV 认预览。认不出的一律 unknown。
 */
export function deployKind(env: EnvLike = process.env): DeployKind {
  const vercel = env.VERCEL_ENV ?? "";
  if (vercel === "production") return "production";
  if (vercel === "preview") return "preview";
  if ((vercel === "" || vercel === "development") && env.NODE_ENV === "development") return "local";
  return "unknown";
}

/** /debug、/debug/sample、/api/debug/** 和健康深查共用的判断。 */
export function debugOpen(env: EnvLike = process.env): boolean {
  const kind = deployKind(env);
  return kind === "preview" || kind === "local";
}

export function businessSchemaIsProduction(schema: string | undefined): boolean {
  return schema === "business_prod";
}

/** 夹具接口是否开放（3.5"什么时候开放"）；schema 是当前连接实际用的业务 schema。 */
export function fixturesOpen(env: EnvLike, schema: string | undefined): boolean {
  if (businessSchemaIsProduction(schema)) return false;
  const kind = deployKind(env);
  if (kind === "local") return true;
  return kind === "preview" && env.E2E_FIXTURES_ENABLED === "1" && (env.E2E_FIXTURE_TOKEN ?? "") !== "";
}

/** 人工验收入口（CR-001）：夹具开放，再加模拟登录和 Mock 适配器。 */
export function manualEntryOpen(env: EnvLike, schema: string | undefined): boolean {
  return fixturesOpen(env, schema) && env.AUTH_ADAPTER === "mock" && (env.ADAPTER_MODE ?? "mock") === "mock";
}

export function healthDeepOpen(env: EnvLike = process.env): boolean {
  return env.VERCEL_ENV === "preview" && env.HEALTH_DEEP_ENABLED === "1";
}
