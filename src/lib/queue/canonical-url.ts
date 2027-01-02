// 投喂链接的规范化写法（唯一键用）：协议和主机小写、去默认端口、去片段、去跟踪参数、去末尾斜杠。
const TRACKING = /^(utm_[a-z0-9_]+|gclid|dclid|fbclid|msclkid|yclid|igshid|mc_cid|mc_eid|spm|_hsenc|_hsmi|vero_id)$/i;

export function canonicalUrl(value: string): string {
  const url = new URL(value);
  url.hash = "";
  const tracked = [...url.searchParams.keys()].filter((key) => TRACKING.test(key));
  for (const key of tracked) url.searchParams.delete(key);
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.toString();
}
