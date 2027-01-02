// POST /api/debug/fixtures/login（计划 3.5）：设模拟会话和运行编号 cookie。只在模拟登录开着时可用。
import { NextResponse } from "next/server";
import { z } from "zod";
import { mockAllowed, RUN_COOKIE, SESSION_COOKIE, validRun } from "@/lib/auth/config";
import { MOCK_SESSION_TTL_SECONDS, sessionSecret, signSession } from "@/lib/auth/mock-session";
import { serverDb } from "@/lib/db/server";
import { fixtureGate } from "@/lib/fixtures/gate";
import { fixtureError, readBody } from "@/lib/fixtures/http";
import { ensureRun } from "@/lib/fixtures/runs";

const Body = z.strictObject({
  run: z.string().refine(validRun, "运行编号不合规"),
  as: z.enum(["maintainer", "stranger"]).default("maintainer"),
});

export async function POST(request: Request): Promise<Response> {
  const refused = await fixtureGate(request);
  if (refused) return refused;
  const secret = sessionSecret(process.env);
  if (!mockAllowed(process.env) || !secret) return Response.json({ error: "mock_auth_off" }, { status: 404 });
  const body = await readBody(request, Body);
  if (body instanceof Response) return body;
  try {
    await serverDb().tx(body.run, (tx) => ensureRun(tx, body.run));
  } catch (error) {
    return fixtureError(error);
  }
  const response = NextResponse.json({ run: body.run, as: body.as });
  const options = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: new URL(request.url).protocol === "https:",
    path: "/",
    maxAge: MOCK_SESSION_TTL_SECONDS,
  };
  const exp = Math.floor(Date.now() / 1000) + MOCK_SESSION_TTL_SECONDS;
  response.cookies.set(SESSION_COOKIE, signSession({ as: body.as, kind: "fixture", run: body.run, exp }, secret), options);
  response.cookies.set(RUN_COOKIE, body.run, options);
  return response;
}
