// 调用桥的请求与应答（计划 1.17）。桥以单独用户运行、读不到项目依赖，所以这里不用任何第三方包。

export const ERROR_KINDS = [
  "usage_limit",
  "auth_failed",
  "timeout",
  "invalid_output",
  "busy",
  "window_closed",
  "daily_cap",
  "other",
] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

/** 让订阅通道停下来、要人处理的原因（不算任务的尝试次数）。 */
export type ChannelDisabled = "auth_failed" | "version_mismatch" | "config" | "cwd_config" | "env_forbidden";

export type RunRequest = {
  taskId: string;
  attempt: number;
  route: string;
  model: string;
  effort: string;
  systemPrompt: string;
  input: string;
  schema: Record<string, unknown>;
  timeoutMs?: number;
};

export type BridgeRequest = ({ op: "run" } & RunRequest) | { op: "status" } | { op: "verify" };

export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
};

export type RunResponse = {
  op: "run";
  taskId: string;
  attempt: number;
  ok: boolean;
  structuredOutput?: unknown;
  errorKind?: ErrorKind;
  nextEligibleAt?: string;
  costMicroUsdEstimate?: number;
  usage?: Usage | null;
  cliVersion?: string;
  channelDisabled?: ChannelDisabled;
  detail?: string;
};

export type StatusResponse = {
  op: "status";
  ok: true;
  env: "prod" | "test";
  now: string;
  window: { start: string; end: string; timezone: string; open: boolean; nextStart: string };
  today: { date: string; prodCalls: number; testCalls: number };
  dailyCap: number;
  session: { name: string; remaining: number; deadline: string } | null;
  usageLimitUntil: string | null;
  disabled: { reason: ChannelDisabled; since: string } | null;
  lastSuccessAt: string | null;
  lastVerify: { at: string; ok: boolean; reason: string | null } | null;
  cliVersion: string | null;
  pinnedVersion: string;
  tokenIssuedOn: string | null;
  tokenReminderDue: boolean;
};

export type VerifyResponse = {
  op: "verify";
  ok: boolean;
  reason: string | null;
  cliVersion: string | null;
};

export type ErrorResponse = { op: "error"; ok: false; errorKind: ErrorKind; detail: string };

export type BridgeResponse = RunResponse | StatusResponse | VerifyResponse | ErrorResponse;

export const MAX_REQUEST_BYTES = 3 * 1024 * 1024;
export const MAX_INPUT_BYTES = 2 * 1024 * 1024;
export const MAX_SYSTEM_PROMPT_BYTES = 64 * 1024;

const RUN_KEYS = new Set(["op", "taskId", "attempt", "route", "model", "effort", "systemPrompt", "input", "schema", "timeoutMs"]);
const TASK_ID = /^[A-Za-z0-9:._-]{1,240}$/;

export type RouteTable = Record<string, { model: string; effort: string }>;

export type ParseResult = { ok: true; request: BridgeRequest } | { ok: false; detail: string };

const bytes = (value: string) => Buffer.byteLength(value, "utf8");
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function parseRequest(line: string, routes: RouteTable): ParseResult {
  const fail = (detail: string): ParseResult => ({ ok: false, detail });
  if (bytes(line) > MAX_REQUEST_BYTES) return fail("request_too_large");
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return fail("not_json");
  }
  if (!isObject(raw)) return fail("not_object");
  // 环境由连接的套接字决定，请求自带 env 一律拒绝。
  if ("env" in raw) return fail("env_not_allowed");
  if (raw.op === "status" || raw.op === "verify") {
    if (Object.keys(raw).length !== 1) return fail("unexpected_field");
    return { ok: true, request: { op: raw.op } };
  }
  if (raw.op !== undefined && raw.op !== "run") return fail("unknown_op");
  const extra = Object.keys(raw).filter((key) => !RUN_KEYS.has(key));
  if (extra.length > 0) return fail("unexpected_field");
  const { taskId, attempt, route, model, effort, systemPrompt, input, schema, timeoutMs } = raw;
  if (typeof taskId !== "string" || !TASK_ID.test(taskId)) return fail("bad_task_id");
  if (typeof attempt !== "number" || !Number.isInteger(attempt) || attempt < 1 || attempt > 20) return fail("bad_attempt");
  if (typeof route !== "string" || !Object.hasOwn(routes, route)) return fail("route_not_allowed");
  const allowed = routes[route];
  if (!allowed || model !== allowed.model || effort !== allowed.effort) return fail("model_or_effort_not_allowed");
  if (typeof systemPrompt !== "string" || bytes(systemPrompt) > MAX_SYSTEM_PROMPT_BYTES) return fail("bad_system_prompt");
  if (typeof input !== "string" || input === "" || bytes(input) > MAX_INPUT_BYTES) return fail("bad_input");
  if (!isObject(schema) || bytes(JSON.stringify(schema)) > MAX_SYSTEM_PROMPT_BYTES) return fail("bad_schema");
  if (timeoutMs !== undefined && (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 900_000)) {
    return fail("bad_timeout");
  }
  return {
    ok: true,
    request: {
      op: "run",
      taskId,
      attempt,
      route,
      model: allowed.model,
      effort: allowed.effort,
      systemPrompt,
      input,
      schema,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    },
  };
}
