// 各服务适配器的公共部分：记调用、限速和服务端错误的重试、分错误、按 Zod 校验响应。
// Claude 不走这里（整理任务的重试只在任务层，计划 1.17）。
import type { z } from "zod";
import type { EnvLike } from "../runtime/environment.ts";
import type { AdapterMode } from "./mode.ts";
import type { AdapterCall, MockStore } from "./mock/store.ts";
import { bodyJson, TransportTimeout, type HttpRequest, type HttpResponse, type Transport } from "./transport.ts";

export type AdapterErrorKind = "auth" | "quota" | "rate_limit" | "unavailable" | "invalid" | "timeout" | "other";

export class AdapterError extends Error {
  readonly service: string;
  readonly kind: AdapterErrorKind;
  readonly retryAfterSeconds: number | undefined;
  constructor(service: string, kind: AdapterErrorKind, detail: string, retryAfterSeconds?: number) {
    super(`${service}：${detail}`);
    this.service = service;
    this.kind = kind;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * 对方拒绝再调用（计划 1.9），这个服务停掉并提醒一次：密钥失效、密钥不属于本环境的工作区、接口已变、账号条件不满足停到你点恢复；
 * 额度用完停到下个自然月或计费周期；回执缺计费信息停到下个自然月。
 */
export type ServiceRefusal = "auth" | "workspace" | "month" | "cycle" | "gone" | "precondition" | "unbilled";

export type AdapterDeps = {
  mode: AdapterMode;
  env: EnvLike;
  transport: Transport;
  store: MockStore;
  onRefused?: (service: string, refusal: ServiceRefusal) => Promise<void>;
  /** 测试注入；缺省 Mock 模式不等。 */
  sleep?: (ms: number) => Promise<void>;
  /** 一轮最多发几次，缺省 MAX_TRIES；冒烟传 1，请求次数好数。 */
  maxTries?: number;
};

export type SendPolicy = {
  /** 这次响应要重试时返回要等的秒数，不重试返回 null。 */
  retryAfter?: (response: HttpResponse, attempt: number) => number | null;
  refusal?: (response: HttpResponse) => ServiceRefusal | null;
};

/** 一轮最多发几次（计划 1.9、1.10）。等得比这个秒数还久的，留到下一轮。 */
export const MAX_TRIES = 3;
const MAX_WAIT_SECONDS = 60;

export const header = (response: HttpResponse, name: string): string | undefined =>
  Object.entries(response.headers).find(([key]) => key.toLowerCase() === name)?.[1];

export function headerSeconds(value: string | undefined): number | undefined {
  const seconds = value === undefined || value.trim() === "" ? Number.NaN : Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

/** 429 和 5xx：有 Retry-After 按它，没有就指数退避。 */
export function defaultRetryAfter(response: HttpResponse, attempt: number): number | null {
  if (response.status !== 429 && response.status < 500) return null;
  return headerSeconds(header(response, "retry-after")) ?? 2 ** (attempt - 1);
}

/** 这几个状态码直接说明密钥或额度有问题。各家不一样的，在自己的适配器里判。 */
export const refusalByStatus = (response: HttpResponse): ServiceRefusal | null =>
  response.status === 401 || response.status === 403 ? "auth" : response.status === 402 ? "month" : null;

/** 密钥只在真实模式下要；Mock 模式用占位值，请求也不会出网。 */
export function secret(deps: AdapterDeps, name: string): string {
  if (deps.mode === "mock") return "mock-key";
  const value = (deps.env[name] ?? "").trim();
  if (value === "") throw new AdapterError(name, "auth", `缺 ${name}`);
  return value;
}

export async function recordCall(deps: AdapterDeps, call: AdapterCall): Promise<void> {
  if (deps.mode === "mock") await deps.store.record("call", call);
}

export function statusError(service: string, response: HttpResponse, kindOf?: AdapterErrorKind): AdapterError {
  const status = response.status;
  const kind: AdapterErrorKind =
    kindOf ??
    (status === 401 || status === 403
      ? "auth"
      : status === 402
        ? "quota"
        : status === 429
          ? "rate_limit"
          : status >= 500
            ? "unavailable"
            : "invalid");
  return new AdapterError(service, kind, `HTTP ${status}`, headerSeconds(header(response, "retry-after")));
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function send(
  deps: AdapterDeps,
  service: string,
  request: HttpRequest,
  call: Omit<AdapterCall, "service">,
  policy: SendPolicy = {},
): Promise<HttpResponse> {
  const sleep = deps.sleep ?? (deps.mode === "mock" ? async () => {} : wait);
  const retryAfter = policy.retryAfter ?? defaultRetryAfter;
  for (let attempt = 1; ; attempt += 1) {
    await recordCall(deps, { service, ...call });
    let response: HttpResponse;
    try {
      response = await deps.transport(request);
    } catch (error) {
      // 超时和断开结果不明（可能已经计费），不在这里重试。
      if (error instanceof TransportTimeout) throw new AdapterError(service, "timeout", "超时");
      throw new AdapterError(service, "unavailable", "连不上");
    }
    const refusal = (policy.refusal ?? refusalByStatus)(response);
    if (refusal) {
      await deps.onRefused?.(service, refusal);
      return response;
    }
    const seconds = retryAfter(response, attempt);
    if (seconds === null || seconds > MAX_WAIT_SECONDS || attempt >= (deps.maxTries ?? MAX_TRIES)) return response;
    await sleep(seconds * 1000);
  }
}

/** 2xx 且形状对才算数。 */
export function parse<T extends z.ZodType>(service: string, response: HttpResponse, schema: T): z.infer<T> {
  if (response.status < 200 || response.status >= 300) throw statusError(service, response);
  let body: unknown;
  try {
    body = bodyJson(response);
  } catch {
    throw new AdapterError(service, "invalid", "响应不是 JSON");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new AdapterError(service, "invalid", "响应形状不对");
  return parsed.data;
}

export function jsonRequest(url: string, body: unknown, headers: Record<string, string>, timeoutMs = 60_000): HttpRequest {
  return { method: "POST", url, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), timeoutMs };
}

/** 用量字段缺失或不合法时返回 null，调用方按预留额结算。 */
export const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** 错误响应体里按路径取一个值（形状不对时返回 undefined）。 */
export function bodyField(response: HttpResponse, ...path: string[]): unknown {
  let value: unknown;
  try {
    value = bodyJson(response);
  } catch {
    return undefined;
  }
  for (const key of path) value = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
  return value;
}
