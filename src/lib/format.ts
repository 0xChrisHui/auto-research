// 页面上的时间和金额写法。时间一律按 UTC 显示。
const pad = (value: number) => String(value).padStart(2, "0");

export function formatUtc(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

/** 微美元显示到美分，向上取整（计划 1.8）。 */
export function formatUsd(microUsd: number): string {
  const cents = Math.ceil(microUsd / 10_000);
  return `$${(cents / 100).toFixed(2)}`;
}

/** "1 小时 30 分钟"、"45 分钟"、"3 天 2 小时"。 */
export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`;
  if (hours > 0) return rest > 0 ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
  return `${rest} 分钟`;
}
