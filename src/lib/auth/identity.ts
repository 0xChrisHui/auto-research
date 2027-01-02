// 从请求的 cookie 判断是谁、在哪个运行编号里。纯逻辑，数据库和 Neon Auth 经 deps 传入。
import { fixturesOpen, manualEntryOpen, type EnvLike } from "../runtime/environment.ts";
import { maintainerId, MOCK_STRANGER_ID, mockAllowed, RUN_COOKIE, SESSION_COOKIE, authAdapter, validRun } from "./config.ts";
import { readSession, sessionSecret } from "./mock-session.ts";

export type SessionKind = "mock" | "manual" | "neon";

export type Identity =
  | { kind: "anonymous" }
  | { kind: "stranger"; userId: string; run: string | null; session: SessionKind }
  | { kind: "maintainer"; userId: string; run: string | null; session: SessionKind };

export type IdentityDeps = {
  schema(): Promise<string>;
  /** 运行编号的状态；没登记过返回 null。 */
  runStatus(run: string): Promise<string | null>;
  /** Neon Auth 的会话用户；上游出错也返回 null（NA-05）。 */
  neonUserId(): Promise<string | null>;
  now(): Date;
};

export type CookieReader = (name: string) => string | undefined;

const anonymous: Identity = { kind: "anonymous" };

export async function resolveIdentity(cookie: CookieReader, env: EnvLike, deps: IdentityDeps): Promise<Identity> {
  const runCookie = cookie(RUN_COOKIE);
  const schema = validRun(runCookie) || mockAllowed(env) ? await deps.schema() : undefined;
  const run = validRun(runCookie) && fixturesOpen(env, schema) ? runCookie : null;

  let userId: string;
  let session: SessionKind;
  if (mockAllowed(env)) {
    const mock = readSession(cookie(SESSION_COOKIE), sessionSecret(env), deps.now());
    if (!mock) return anonymous;
    if (mock.kind === "manual" && (!manualEntryOpen(env, schema) || run !== mock.run)) return anonymous;
    userId = mock.as === "maintainer" ? maintainerId(env) : MOCK_STRANGER_ID;
    session = mock.kind === "manual" ? "manual" : "mock";
  } else if (authAdapter(env) === "neon") {
    const user = await deps.neonUserId();
    if (!user) return anonymous;
    userId = user;
    session = "neon";
  } else {
    return anonymous;
  }

  // 运行进入"清理中"后，会话当未登录（3.4"鉴权结果"）。
  if (run !== null) {
    const status = await deps.runStatus(run);
    if (status !== null && status !== "active") return anonymous;
  }
  const maintainer = maintainerId(env);
  const kind = maintainer !== "" && userId === maintainer ? "maintainer" : "stranger";
  return { kind, userId, run, session };
}
