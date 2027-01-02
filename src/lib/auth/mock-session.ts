// 模拟登录的会话 cookie：用夹具令牌派生的密钥签名，预览上拿到链接的人也伪造不了。
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { EnvLike } from "../runtime/environment.ts";

export type MockSession = {
  as: "maintainer" | "stranger";
  // manual 是人工验收入口的会话：只在带着同一个运行编号时有效（计划 3.5）。
  kind: "fixture" | "manual";
  run: string;
  exp: number;
};

export const MOCK_SESSION_TTL_SECONDS = 24 * 60 * 60;

export function sessionSecret(env: EnvLike): Buffer | null {
  const token = (env.E2E_FIXTURE_TOKEN ?? "").trim();
  return token === "" ? null : createHash("sha256").update(`ar-mock-session\n${token}`).digest();
}

const mac = (payload: string, secret: Buffer) => createHmac("sha256", secret).update(payload).digest("base64url");

export function signSession(session: MockSession, secret: Buffer): string {
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  return `${payload}.${mac(payload, secret)}`;
}

export function readSession(value: string | undefined, secret: Buffer | null, now: Date): MockSession | null {
  if (!value || !secret) return null;
  const [payload, signature, ...rest] = value.split(".");
  if (!payload || !signature || rest.length > 0) return null;
  const expected = Buffer.from(mac(payload, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as MockSession;
    const shaped =
      (session.as === "maintainer" || session.as === "stranger") &&
      (session.kind === "fixture" || session.kind === "manual") &&
      typeof session.run === "string" &&
      typeof session.exp === "number";
    return shaped && session.exp * 1000 > now.getTime() ? session : null;
  } catch {
    return null;
  }
}
