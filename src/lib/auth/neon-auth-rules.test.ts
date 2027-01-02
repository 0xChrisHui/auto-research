import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sample } from "../testing/samples.ts";
import { resolveIdentity, type IdentityDeps } from "./identity.ts";
import { neonUserId } from "./neon.ts";

// Neon Auth 的外部契约（NA-02～NA-08），用 src/lib/adapters/samples/neon-auth 的合成样例。

const sdk = vi.hoisted(() => ({ session: vi.fn(), options: [] as { cookies?: { sessionDataTtl?: number } }[] }));
vi.mock("@neon/auth/next/server", () => ({
  createNeonAuth: (options: { cookies?: { sessionDataTtl?: number } }) => {
    sdk.options.push(options);
    return { getSession: sdk.session };
  },
}));

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const input = (name: string) => sample("neon-auth", name).input;

const sources = (dir: string, pattern: RegExp): string[] =>
  (readdirSync(join(ROOT, dir), { recursive: true }) as string[])
    .filter((file) => pattern.test(file) && !/\.test\.tsx?$/.test(file) && !file.startsWith("lib/testing/") && !file.startsWith("lib/adapters/samples/"))
    .map((file) => readFileSync(join(ROOT, dir, file), "utf8"));

const appCode = () => sources("src", /\.tsx?$/).join("\n");

/** 会话里是这个用户时应用认他是谁。 */
const who = (userId: string | null, maintainer = "user_0001") => {
  const deps: IdentityDeps = {
    schema: async () => "business_test",
    runStatus: async () => null,
    neonUserId: async () => userId,
    now: () => new Date(),
  };
  return resolveIdentity(() => undefined, { AUTH_ADAPTER: "neon", MAINTAINER_USER_ID: maintainer, VERCEL_ENV: "production" }, deps);
};

describe("注册开关与维护者身份", () => {
  it("NA-02 注册开关不作数：开关读回是 true 但新邮箱注册成功时，新账号也只是陌生人", async () => {
    const flagOnly = input("na-signup-flag-only") as { config_readback: { disable_sign_up: boolean }; signup_attempt: { status: number } };
    expect(flagOnly).toMatchObject({ config_readback: { disable_sign_up: true }, signup_attempt: { status: 200 } });
    expect((await who("user_new_0002")).kind).toBe("stranger");
  });

  it("NA-03 应用不拿任何一种开关字段当“注册已关”的依据", () => {
    expect(Object.keys(input("na-allow-sign-up-field").config_readback as object)).toEqual(["allow_sign_up"]);
    expect(appCode()).not.toMatch(/allow_sign_up|disable_sign_up/);
  });

  it("NA-04 只按会话 user.id 认维护者：邮箱相同、ID 不同也是陌生人；不开第三方登录", async () => {
    for (const name of ["na-user-id-mismatch", "na-email-match-id-mismatch"]) {
      const { session, MAINTAINER_USER_ID } = input(name) as { session: { user: { id: string } }; MAINTAINER_USER_ID: string };
      expect((await who(session.user.id, MAINTAINER_USER_ID)).kind).toBe("stranger");
    }
    expect((await who("user_0001")).kind).toBe("maintainer");
    // 没配维护者编号时谁都不认。
    expect((await who("user_0001", "")).kind).toBe("stranger");
    expect(appCode()).not.toMatch(/signIn\.social|socialProviders/);
  });
});

describe("会话", () => {
  beforeEach(() => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://auth.example.invalid/neondb/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(44));
    sdk.session.mockReset();
  });

  it("NA-05 上游出错或 user 为空一律当未登录", async () => {
    for (const name of ["na-session-error", "na-session-null"]) {
      sdk.session.mockResolvedValueOnce(input(name));
      expect(await neonUserId()).toBeNull();
    }
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    sdk.session.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await neonUserId()).toBeNull();
    log.mockRestore();

    sdk.session.mockResolvedValueOnce(input("na-session-ok"));
    expect(await neonUserId()).toBe("user_0001");
    expect((await who(null)).kind).toBe("anonymous");
  });

  it("NA-06 只用 SDK 的 getSession 判断登录，不自己校验 JWT", () => {
    expect(input("na-cookie-opaque").check).toBe("getSession");
    expect(appCode()).not.toMatch(/from "jose"|jsonwebtoken|access_token|jwtVerify/);
  });

  it("NA-07 会话缓存不超过 300 秒：吊销登录最多 5 分钟后生效", async () => {
    sdk.session.mockResolvedValue(input("na-session-ok"));
    await neonUserId();
    const limit = input("na-revoked-within-ttl").sessionDataTtl as number;
    expect(sdk.options.at(-1)?.cookies?.sessionDataTtl).toBeLessThanOrEqual(limit);
  });
});

describe("neon_auth 表", () => {
  it("NA-08 应用和迁移都不读写 neon_auth 的表", () => {
    const reference = /\bneon_auth\s*\./;
    expect(input("na-no-neon-auth-sql").migration_sql).toMatch(reference);
    for (const sql of sources("db", /\.sql$/)) expect(sql).not.toMatch(reference);
    expect(appCode()).not.toMatch(reference);
  });
});
