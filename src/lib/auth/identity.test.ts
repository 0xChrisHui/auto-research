import { describe, expect, it } from "vitest";
import type { EnvLike } from "../runtime/environment.ts";
import { MOCK_STRANGER_ID, RUN_COOKIE, SESSION_COOKIE } from "./config.ts";
import { resolveIdentity, type IdentityDeps } from "./identity.ts";
import { readSession, sessionSecret, signSession, type MockSession } from "./mock-session.ts";

const now = new Date("2027-01-02T00:00:00Z");
const later = Math.floor(now.getTime() / 1000) + 60;
const mockLocal: EnvLike = { NODE_ENV: "development", AUTH_ADAPTER: "mock", E2E_FIXTURE_TOKEN: "t" };

const session = (overrides: Partial<MockSession> = {}): MockSession => ({
  as: "maintainer",
  kind: "fixture",
  run: "run-a",
  exp: later,
  ...overrides,
});

const signed = (value: MockSession, env: EnvLike = mockLocal) => signSession(value, sessionSecret(env)!);

const deps = (overrides: Partial<IdentityDeps> = {}): IdentityDeps => ({
  schema: async () => "business_test",
  runStatus: async () => "active",
  neonUserId: async () => null,
  now: () => now,
  ...overrides,
});

const cookies = (values: Record<string, string>) => (name: string) => values[name];

describe("模拟会话 cookie", () => {
  it("签名对得上、没过期才认", () => {
    const secret = sessionSecret(mockLocal);
    const value = signed(session());
    expect(readSession(value, secret, now)).toEqual(session());
    expect(readSession(`${value}x`, secret, now)).toBeNull();
    expect(readSession(value, sessionSecret({ E2E_FIXTURE_TOKEN: "other" }), now)).toBeNull();
    expect(readSession(signed(session({ exp: later - 120 })), secret, now)).toBeNull();
    const [, signature] = value.split(".");
    const forged = Buffer.from(JSON.stringify(session({ as: "stranger" }))).toString("base64url");
    expect(readSession(`${forged}.${signature}`, secret, now)).toBeNull();
  });

  it("没有夹具令牌就没有密钥，什么都不认", () => {
    expect(sessionSecret({})).toBeNull();
    expect(readSession(signed(session()), null, now)).toBeNull();
  });
});

describe("身份判定", () => {
  it("本机模拟登录：维护者和陌生账号", async () => {
    const maintainer = cookies({ [SESSION_COOKIE]: signed(session()), [RUN_COOKIE]: "run-a" });
    expect(await resolveIdentity(maintainer, mockLocal, deps())).toMatchObject({ kind: "maintainer", run: "run-a" });
    const stranger = cookies({ [SESSION_COOKIE]: signed(session({ as: "stranger" })), [RUN_COOKIE]: "run-a" });
    expect(await resolveIdentity(stranger, mockLocal, deps())).toMatchObject({ kind: "stranger", userId: MOCK_STRANGER_ID });
  });

  it("正式环境不认模拟会话", async () => {
    const env: EnvLike = { ...mockLocal, NODE_ENV: "production", VERCEL_ENV: "production" };
    const request = cookies({ [SESSION_COOKIE]: signed(session()), [RUN_COOKIE]: "run-a" });
    expect(await resolveIdentity(request, env, deps())).toEqual({ kind: "anonymous" });
  });

  it("运行在清理中或已清理，会话当未登录", async () => {
    const request = cookies({ [SESSION_COOKIE]: signed(session()), [RUN_COOKIE]: "run-a" });
    for (const status of ["cleaning", "cleaned"]) {
      expect(await resolveIdentity(request, mockLocal, deps({ runStatus: async () => status }))).toEqual({ kind: "anonymous" });
    }
  });

  it("人工验收会话只在带着同一个运行编号时有效", async () => {
    const env: EnvLike = { ...mockLocal, ADAPTER_MODE: "mock" };
    const manual = signed(session({ kind: "manual" }), env);
    const same = cookies({ [SESSION_COOKIE]: manual, [RUN_COOKIE]: "run-a" });
    expect(await resolveIdentity(same, env, deps())).toMatchObject({ kind: "maintainer", session: "manual" });
    for (const run of ["run-b", ""]) {
      const other = cookies({ [SESSION_COOKIE]: manual, [RUN_COOKIE]: run });
      expect(await resolveIdentity(other, env, deps())).toEqual({ kind: "anonymous" });
    }
  });

  it("Neon 会话按 MAINTAINER_USER_ID 认人，没配就没有维护者", async () => {
    const env: EnvLike = { VERCEL_ENV: "production", NODE_ENV: "production", MAINTAINER_USER_ID: "user-1" };
    const none = cookies({});
    expect(await resolveIdentity(none, env, deps({ neonUserId: async () => "user-1" }))).toMatchObject({ kind: "maintainer" });
    expect(await resolveIdentity(none, env, deps({ neonUserId: async () => "user-2" }))).toMatchObject({ kind: "stranger" });
    expect(await resolveIdentity(none, env, deps())).toEqual({ kind: "anonymous" });
    const unset: EnvLike = { ...env, MAINTAINER_USER_ID: "" };
    expect(await resolveIdentity(none, unset, deps({ neonUserId: async () => "user-1" }))).toMatchObject({ kind: "stranger" });
  });

  it("正式环境忽略运行编号 cookie", async () => {
    const env: EnvLike = { VERCEL_ENV: "production", NODE_ENV: "production", MAINTAINER_USER_ID: "user-1" };
    const request = cookies({ [RUN_COOKIE]: "run-a" });
    const identity = await resolveIdentity(
      request,
      env,
      deps({ neonUserId: async () => "user-1", schema: async () => "business_prod" }),
    );
    expect(identity).toMatchObject({ kind: "maintainer", run: null });
  });
});
