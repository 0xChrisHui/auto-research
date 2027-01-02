// Neon Auth（联调分支和正式环境）。第一次用到时才建实例：构建时没有这些变量也能过。
import "server-only";
import { createNeonAuth } from "@neon/auth/next/server";

type NeonAuth = ReturnType<typeof createNeonAuth>;
let instance: NeonAuth | null = null;

export function neonAuth(env: Record<string, string | undefined> = process.env): NeonAuth | null {
  const baseUrl = (env.NEON_AUTH_BASE_URL ?? "").trim();
  const secret = (env.NEON_AUTH_COOKIE_SECRET ?? "").trim();
  if (baseUrl === "" || secret.length < 32) return null;
  // 会话缓存 300 秒：吊销登录最多 5 分钟后生效（NA-07）。
  instance ??= createNeonAuth({ baseUrl, cookies: { secret, sessionDataTtl: 300 } });
  return instance;
}

/** 当前会话的用户编号；没配置、没登录、上游出错都返回 null，不放行（NA-05）。 */
export async function neonUserId(): Promise<string | null> {
  const auth = neonAuth();
  if (!auth) return null;
  try {
    const { data, error } = await auth.getSession();
    return error ? null : (data?.user?.id ?? null);
  } catch (error) {
    // Next 的动态渲染信号要原样抛出去。
    if (error && typeof error === "object" && "digest" in error) throw error;
    console.error("neon auth session check failed");
    return null;
  }
}
