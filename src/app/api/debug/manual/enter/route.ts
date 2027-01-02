// POST /api/debug/manual/enter（计划 3.5，CR-001）：用一次性入场码换维护者的模拟会话。只认入场码。
// 收两种请求体：接口调用是 JSON，登录页上的按钮是表单提交。
import { NextResponse } from "next/server";
import { z } from "zod";
import { RUN_COOKIE, SESSION_COOKIE } from "@/lib/auth/config";
import { MOCK_SESSION_TTL_SECONDS, sessionSecret, signSession } from "@/lib/auth/mock-session";
import { originRefused, sameOrigin } from "@/lib/auth/origin";
import { serverDb } from "@/lib/db/server";
import { manualOpen } from "@/lib/fixtures/gate";
import { consumeTicket } from "@/lib/fixtures/manual";
import { databaseNotice, readBody } from "@/lib/http";

const Body = z.strictObject({ ticket: z.string().min(1).max(200) });

const isForm = (request: Request) => (request.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded");

async function ticketFrom(request: Request): Promise<string | Response> {
  if (!isForm(request)) {
    const body = await readBody(request, Body);
    return body instanceof Response ? body : body.ticket;
  }
  const parsed = Body.safeParse(Object.fromEntries(await request.formData()));
  return parsed.success ? parsed.data.ticket : Response.json({ error: "bad_request" }, { status: 400 });
}

// 表单提交被拒：回 403，同时把浏览器带回登录页显示原因。页面里没有任何请求带来的内容。
const REFUSED_PAGE =
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/login?invalid=1">' +
  '<title>登录</title></head><body><p>入场链接无效或已用过</p><p><a href="/login">返回登录页</a></p></body></html>';

export const POST = databaseNotice(async (request: Request): Promise<Response> => {
  const secret = sessionSecret(process.env);
  if (!(await manualOpen()) || !secret) return new Response(null, { status: 404 });
  if (!sameOrigin(request)) return originRefused();
  const ticket = await ticketFrom(request);
  if (ticket instanceof Response) return ticket;
  const entry = await consumeTicket(serverDb(), ticket);
  if (!entry) {
    return isForm(request)
      ? new Response(REFUSED_PAGE, { status: 403, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } })
      : Response.json({ error: "入场链接无效或已用过" }, { status: 403 });
  }

  // 303 到首页：跳转后的地址不带入场码。
  const response = new NextResponse(null, { status: 303, headers: { location: "/" } });
  const options = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: new URL(request.url).protocol === "https:",
    path: "/",
    maxAge: MOCK_SESSION_TTL_SECONDS,
  };
  const exp = Math.floor(Date.now() / 1000) + MOCK_SESSION_TTL_SECONDS;
  response.cookies.set(SESSION_COOKIE, signSession({ as: "maintainer", kind: "manual", run: entry.run, exp }, secret), options);
  response.cookies.set(RUN_COOKIE, entry.run, options);
  return response;
});
