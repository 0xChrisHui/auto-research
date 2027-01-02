// 本机客户端访问中枢的唯一入口（计划 3.1 第 16 项，CR-001）：命令行、MCP、会员站点读取器都经它。
// 凭据只从进程环境读：AR_BASE_URL、AR_TOKEN、VERCEL_AUTOMATION_BYPASS_SECRET（最后一个只在 CI 里有）。
// 令牌和放行头只发给 AR_BASE_URL 的完整 origin；跳转离开这个 origin 就去掉。只走 HTTPS，本机环回地址除外。

export const HUB_TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 5;
const BYPASS_HEADER = "x-vercel-protection-bypass";
const LOOPBACK = new Set(["localhost", "127.0.0.1"]);

export class HubError extends Error {}

export type HubDeps = { env?: Readonly<Record<string, string | undefined>>; fetch?: typeof fetch };

const allowed = (url: URL): boolean => url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));

function baseUrl(value: string | undefined): URL {
  if (!value?.trim()) throw new HubError("没有设置 AR_BASE_URL：填工作台的地址");
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new HubError("AR_BASE_URL 不是网址");
  }
  if (!allowed(url)) throw new HubError("AR_BASE_URL 只能用 https；http 只允许本机地址");
  return url;
}

/** path 是以单个 / 开头的路径，例如 "/api/v1/search?q=x"。 */
export async function hubFetch(path: string, init: RequestInit = {}, deps: HubDeps = {}): Promise<Response> {
  const env = deps.env ?? process.env;
  const send = deps.fetch ?? fetch;
  const base = baseUrl(env.AR_BASE_URL);
  const token = env.AR_TOKEN?.trim();
  if (!token) throw new HubError("没有设置 AR_TOKEN：在工作台“设置 > 令牌”生成一个");
  const bypass = env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
  if (!/^\/(?![/\\])/.test(path)) throw new HubError("请求路径要以单个 / 开头");

  const timeout = AbortSignal.timeout(HUB_TIMEOUT_MS);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  let url = new URL(path, base.origin);
  let method = (init.method ?? "GET").toUpperCase();
  let body = init.body;

  for (let hop = 0; ; hop += 1) {
    const headers = new Headers(init.headers);
    // 调用方带的同名头也去掉：凭据只按下面的规则加。
    headers.delete("authorization");
    headers.delete(BYPASS_HEADER);
    if (body === undefined) headers.delete("content-type");
    if (url.origin === base.origin) {
      headers.set("authorization", `Bearer ${token}`);
      if (bypass && url.protocol === "https:") headers.set(BYPASS_HEADER, bypass);
    }
    const response = await send(url, { ...init, method, headers, body, redirect: "manual", signal });
    const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
    if (!location) return response;
    if (hop >= MAX_REDIRECTS) throw new HubError("跳转次数过多");
    const next = new URL(location, url);
    if (!allowed(next)) throw new HubError("跳转到了非 https 的地址，已停止");
    // 303，以及 POST 遇到 301、302：按浏览器的做法改成不带正文的 GET。
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
      method = "GET";
      body = undefined;
    }
    url = next;
  }
}

/** 分清两种拒绝：预览保护层挡下的（放行密钥不对）返回的是网页，应用挡下的（令牌不对）返回 JSON。 */
export function hubRefusal(response: Response): "bypass" | "token" | null {
  if (response.status !== 401 && response.status !== 403) return null;
  return response.headers.get("content-type")?.includes("application/json") ? "token" : "bypass";
}
