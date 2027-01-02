// 会改数据的页面请求要同源：Origin 的主机必须是这次请求的主机（防跨站提交）。
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** 带了 Origin 但不是本站（脚本和命令行不带 Origin，不算跨站；浏览器的跨站请求一定带）。 */
export const crossSite = (request: Request): boolean => request.headers.has("origin") && !sameOrigin(request);

export function originRefused(): Response {
  return Response.json({ error: "bad_origin" }, { status: 403 });
}
