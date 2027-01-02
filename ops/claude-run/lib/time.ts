// 时区换算和夜间窗口。窗口用配置里的时区；命令行打印的恢复时间也按它读（启动时设 TZ）。

export type LocalParts = { year: number; month: number; day: number; hour: number; minute: number; weekday: number };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function localParts(at: Date, timezone: string): LocalParts {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
  });
  const parts = Object.fromEntries(format.formatToParts(at).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: WEEKDAYS.indexOf(String(parts.weekday)),
  };
}

/** 某时区里的本地时间对应的时刻。夏令时跳过的时间取最接近的一个。 */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, timezone: string): Date {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let round = 0; round < 3; round += 1) {
    const p = localParts(new Date(guess), timezone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    if (shown === wanted) break;
    guess += wanted - shown;
  }
  return new Date(guess);
}

export function localDate(at: Date, timezone: string): string {
  const p = localParts(at, timezone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function parseClock(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export type Window = { start: number; end: number; timezone: string };

/** 窗口可以跨零点（start 大于 end）。 */
export function inWindow(at: Date, window: Window): boolean {
  const p = localParts(at, window.timezone);
  const minutes = p.hour * 60 + p.minute;
  return window.start <= window.end
    ? minutes >= window.start && minutes < window.end
    : minutes >= window.start || minutes < window.end;
}

/** 严格晚于 at 的下一次窗口开始时刻。 */
export function nextWindowStart(at: Date, window: Window): Date {
  const p = localParts(at, window.timezone);
  for (let offset = 0; offset <= 2; offset += 1) {
    const candidate = zonedToUtc(p.year, p.month, p.day + offset, Math.floor(window.start / 60), window.start % 60, window.timezone);
    if (candidate.getTime() > at.getTime()) return candidate;
  }
  return new Date(at.getTime() + 24 * 3600 * 1000);
}

/** [from, to] 这段时间是否碰到夜间窗口。 */
export function overlapsWindow(from: Date, to: Date, window: Window): boolean {
  if (inWindow(from, window) || inWindow(to, window)) return true;
  return nextWindowStart(from, window).getTime() < to.getTime();
}

/** "resets 3:45pm" / "resets Mon 12:00am" 换成时刻；读不出返回 null。 */
export function parseResetTime(text: string, now: Date, timezone: string): Date | null {
  const match = /resets\s+(?:(Sun|Mon|Tue|Wed|Thu|Fri|Sat)[a-z]*\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(text);
  if (!match) return null;
  const [, weekdayName, hourText, minuteText, half] = match;
  const hour12 = Number(hourText);
  const minute = Number(minuteText ?? "0");
  if (hour12 < 1 || hour12 > 12 || minute > 59) return null;
  const hour = (hour12 % 12) + (half?.toLowerCase() === "pm" ? 12 : 0);
  const today = localParts(now, timezone);
  const wantedWeekday = weekdayName
    ? WEEKDAYS.findIndex((name) => name.toLowerCase() === weekdayName.toLowerCase())
    : null;
  for (let offset = 0; offset <= 8; offset += 1) {
    const candidate = zonedToUtc(today.year, today.month, today.day + offset, hour, minute, timezone);
    if (candidate.getTime() <= now.getTime()) continue;
    if (wantedWeekday === null || localParts(candidate, timezone).weekday === wantedWeekday) return candidate;
  }
  return null;
}
