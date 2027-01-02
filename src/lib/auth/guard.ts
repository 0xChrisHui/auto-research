// 页面和路由处理器的维护者门：页面用 forbidden()/unauthorized()，接口直接回状态码。
import "server-only";
import { cookies } from "next/headers";
import { forbidden, redirect, unauthorized } from "next/navigation";
import { serverDb } from "../db/server.ts";
import { resolveIdentity, type Identity, type IdentityDeps } from "./identity.ts";
import { neonUserId } from "./neon.ts";

export type Maintainer = Extract<Identity, { kind: "maintainer" }>;

export function identityDeps(): IdentityDeps {
  const db = serverDb();
  return {
    schema: () => db.schema(),
    runStatus: async (run) =>
      (await db.tx(run, (tx) => tx.one<{ status: string }>("select status from fixture_runs where run = $1", [run])))
        ?.status ?? null,
    neonUserId,
    now: () => new Date(),
  };
}

export async function currentIdentity(): Promise<Identity> {
  const jar = await cookies();
  return resolveIdentity((name) => jar.get(name)?.value, process.env, identityDeps());
}

/** 页面入口：没登录默认跳登录页（/debug 回 401），陌生账号 403。 */
export async function requireMaintainerPage(options: { anonymous?: "login" | "unauthorized" } = {}): Promise<Maintainer> {
  const identity = await currentIdentity();
  if (identity.kind === "anonymous") {
    if (options.anonymous === "unauthorized") unauthorized();
    redirect("/login");
  }
  if (identity.kind === "stranger") forbidden();
  return identity;
}

/** 接口入口：返回身份，或者要直接回给客户端的拒绝响应。 */
export async function maintainerForRoute(): Promise<Maintainer | Response> {
  const identity = await currentIdentity();
  if (identity.kind === "anonymous") return Response.json({ error: "unauthorized" }, { status: 401 });
  if (identity.kind === "stranger") return Response.json({ error: "forbidden" }, { status: 403 });
  return identity;
}
