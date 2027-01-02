// 夹具接口的两道门（计划 3.5、S-01）：环境不开放回 404，令牌不对回 401。
import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { serverDb } from "../db/server.ts";
import { fixturesOpen, manualEntryOpen } from "../runtime/environment.ts";

export const FIXTURE_HEADER = "x-e2e-fixture-token";

const digest = (value: string) => createHash("sha256").update(value).digest();

export function tokenMatches(given: string | null, expected: string | undefined): boolean {
  if (!given || !expected || expected.trim() === "") return false;
  return timingSafeEqual(digest(given), digest(expected));
}

/** 通过返回 null；否则返回要直接回给客户端的响应。 */
export async function fixtureGate(request: Request): Promise<Response | null> {
  const notFound = () => new Response(null, { status: 404 });
  if (!fixturesOpen(process.env, undefined)) return notFound();
  if (!tokenMatches(request.headers.get(FIXTURE_HEADER), process.env.E2E_FIXTURE_TOKEN)) {
    return Response.json({ error: "invalid_fixture_token" }, { status: 401 });
  }
  if (!fixturesOpen(process.env, await serverDb().schema())) return notFound();
  return null;
}

/** 人工验收入口开没开（三个接口、/login 的按钮、/debug 的后台任务区共用）；关着时不连库。 */
export async function manualOpen(): Promise<boolean> {
  return manualEntryOpen(process.env, undefined) && manualEntryOpen(process.env, await serverDb().schema());
}
