// 登录方式和会话 cookie 的名字（计划 1.13、3.5）。
import { debugOpen, type EnvLike } from "../runtime/environment.ts";

export const RUN_COOKIE = "ar_fixture_run";
export const SESSION_COOKIE = "ar_mock_session";

const RUN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export function validRun(value: string | null | undefined): value is string {
  return typeof value === "string" && RUN_PATTERN.test(value);
}

/** 只有明确写了 mock 才用模拟登录；没写按 neon 处理，配不齐时所有人都是未登录。 */
export function authAdapter(env: EnvLike): "mock" | "neon" {
  return env.AUTH_ADAPTER === "mock" ? "mock" : "neon";
}

/** 模拟登录只在普通预览和本机开发服务器上生效，正式环境和认不出的环境一律不认。 */
export function mockAllowed(env: EnvLike): boolean {
  return authAdapter(env) === "mock" && debugOpen(env);
}

export const MOCK_STRANGER_ID = "mock-stranger";

export function maintainerId(env: EnvLike): string {
  const configured = (env.MAINTAINER_USER_ID ?? "").trim();
  if (configured !== "") return configured;
  return authAdapter(env) === "mock" ? "mock-maintainer" : "";
}
