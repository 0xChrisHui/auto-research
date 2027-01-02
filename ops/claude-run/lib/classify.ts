// 把 `claude -p --output-format json` 的结果归类（CC-03～CC-06、CC-09）。成功只认
// is_error 为假且有 structured_output，不看退出码。
import type { ErrorKind, Usage } from "./protocol.ts";
import { parseResetTime } from "./time.ts";

export type CliOutcome = {
  ok: boolean;
  structuredOutput?: unknown;
  errorKind?: ErrorKind;
  /** usage_limit 时读得出的恢复时间。 */
  resetAt?: Date | null;
  usage: Usage | null;
  costMicroUsdEstimate: number | null;
};

const LIMIT = /hit your\s+(?:(?:session|weekly|usage|opus|sonnet)\s+)?limit/i;
const AUTH = [
  /failed to authenticate/i,
  /authentication_failed/i,
  /oauth (access )?token (has )?(been )?(revoked|expired)/i,
  /oauth session expired/i,
  /your account does not have access to claude\. please login again/i,
];

const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

export function readUsage(raw: unknown): Usage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const inputTokens = count(record.input_tokens);
  const outputTokens = count(record.output_tokens);
  if (inputTokens === null || outputTokens === null) return null;
  return {
    inputTokens,
    outputTokens,
    cacheCreationInputTokens: count(record.cache_creation_input_tokens) ?? 0,
    cacheReadInputTokens: count(record.cache_read_input_tokens) ?? 0,
  };
}

export type CliRun = { stdout: string; exitCode: number | null; timedOut: boolean };

export function classifyCliRun(run: CliRun, now: Date, timezone: string): CliOutcome {
  const none = { usage: null, costMicroUsdEstimate: null };
  if (run.timedOut || run.exitCode === 143 || run.exitCode === null) return { ok: false, errorKind: "timeout", ...none };
  let parsed: unknown;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    return { ok: false, errorKind: "other", ...none };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { ok: false, errorKind: "other", ...none };
  const result = parsed as Record<string, unknown>;
  const cost = typeof result.total_cost_usd === "number" && result.total_cost_usd >= 0 && Number.isFinite(result.total_cost_usd)
    ? Math.ceil(result.total_cost_usd * 1_000_000)
    : null;
  const shared = { usage: readUsage(result.usage), costMicroUsdEstimate: cost };
  if (result.is_error !== false) {
    const text = typeof result.result === "string" ? result.result : "";
    if (AUTH.some((pattern) => pattern.test(text))) return { ok: false, errorKind: "auth_failed", ...shared };
    if (LIMIT.test(text)) return { ok: false, errorKind: "usage_limit", resetAt: parseResetTime(text, now, timezone), ...shared };
    return { ok: false, errorKind: "other", ...shared };
  }
  if (result.structured_output === undefined || result.structured_output === null) {
    return { ok: false, errorKind: "invalid_output", ...shared };
  }
  return { ok: true, structuredOutput: result.structured_output, ...shared };
}
