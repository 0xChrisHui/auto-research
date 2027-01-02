// Messages 响应的解析（CL-03～CL-06）：取 text 块，认不出的块忽略；停止原因和用量异常都显式处理。
import type { ClaudeErrorKind, ClaudeResult, ClaudeStop, Usage } from "./types.ts";

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** 返回 null 表示用量异常：按预留额结算。 */
export function parseUsage(raw: unknown, requestHadCacheControl = false): Usage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const usage = raw as Record<string, unknown>;
  const cache = (key: string): number | null => {
    const value = usage[key];
    if (value === null) return 0;
    // 请求带了 cache_control 却没给缓存字段，不能按 0 结（CL-06）。
    if (value === undefined) return requestHadCacheControl ? null : 0;
    return isCount(value) ? value : null;
  };
  const cacheCreation = cache("cache_creation_input_tokens");
  const cacheRead = cache("cache_read_input_tokens");
  if (!isCount(usage.input_tokens) || !isCount(usage.output_tokens) || cacheCreation === null || cacheRead === null) return null;
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheCreationInputTokens: cacheCreation,
    cacheReadInputTokens: cacheRead,
  };
}

type Block = { type?: unknown; text?: unknown };

export function parseMessage(raw: unknown, wantsJson: boolean): ClaudeResult {
  const message = (typeof raw === "object" && raw !== null ? raw : {}) as {
    id?: unknown;
    content?: unknown;
    stop_reason?: unknown;
    usage?: unknown;
  };
  const id = typeof message.id === "string" ? message.id : null;
  const usage = parseUsage(message.usage);
  const fail = (errorKind: ClaudeErrorKind): ClaudeResult => ({ ok: false, id, errorKind, usage });

  switch (message.stop_reason) {
    case "end_turn":
    case "stop_sequence":
      break;
    case "max_tokens":
      return fail("max_tokens");
    case "refusal":
      return fail("refusal");
    case "schema_enforcement_failed":
      return fail("invalid_output");
    default:
      return fail("other");
  }
  const blocks = Array.isArray(message.content) ? (message.content as Block[]) : [];
  const text = blocks
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text as string)
    .join("");
  if (text === "") return fail("invalid_output");
  if (!wantsJson) return { ok: true, id, output: text, text, usage };
  try {
    return { ok: true, id, output: JSON.parse(text) as unknown, text, usage };
  } catch {
    return fail("invalid_output");
  }
}

/** CL-01：响应头里的工作区必须是这个环境配置的那个，不按能调通放行。 */
export const workspaceMatches = (headers: Record<string, string | undefined>, expected: string): boolean =>
  expected !== "" && headers["anthropic-workspace-id"] === expected;

export type FailureInput = { status?: number; type?: string | null; errorCode?: string | null; message: string };

/** HTTP 状态、错误类型、错误代码和文案 → 错误类别（CL-11～CL-14）。批次里的单条错误没有状态码，按类型认。 */
export function classifyFailure({ status, type, errorCode, message }: FailureInput): { errorKind: ClaudeErrorKind; stop?: ClaudeStop } {
  // 花费上限和额度用完：不重试，停到下个月或下个周期。
  if (errorCode === "enforced_spend_limit_reached" || /workspace API usage limits/i.test(message)) return { errorKind: "billing", stop: "month" };
  if (status === 402 || type === "billing_error" || /credit balance is too low/i.test(message)) return { errorKind: "billing", stop: "cycle" };
  if (status === 401 || status === 403 || type === "authentication_error" || type === "permission_error") return { errorKind: "auth_failed" };
  if (status === 429 || type === "rate_limit_error") return { errorKind: "rate_limited" };
  if (status === 529 || type === "overloaded_error") return { errorKind: "overloaded" };
  if ((status !== undefined && status >= 500) || type === "api_error") return { errorKind: "errored" };
  if (status === 400 || status === 404 || status === 413 || type === "invalid_request_error") return { errorKind: "invalid_request" };
  return { errorKind: "other" };
}
