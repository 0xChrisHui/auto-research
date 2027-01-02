// hubFetch 对着一个合成服务：预览保护层、应用的令牌核对、写入记录；另核对凭据只发给 AR_BASE_URL 的 origin。
import { describe, expect, it } from "vitest";
import { hubFetch, hubRefusal } from "./hub-fetch.ts";

const ENV = { AR_BASE_URL: "https://hub.example.test", AR_TOKEN: "ar-test-token", VERCEL_AUTOMATION_BYPASS_SECRET: "bypass-for-tests" };

type Seen = { url: string; method: string; authorization: string | null; bypass: string | null; body: string };

function service(redirects: Record<string, { status: number; location: string }> = {}) {
  const seen: Seen[] = [];
  const saved: string[] = [];
  const send = (async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    const body = typeof init.body === "string" ? init.body : "";
    seen.push({ url: url.href, method: init.method ?? "GET", authorization: headers.get("authorization"), bypass: headers.get("x-vercel-protection-bypass"), body });
    const redirect = redirects[url.pathname];
    if (redirect) return new Response(null, { status: redirect.status, headers: { location: redirect.location } });
    // 预览保护层：放行头不对时回登录网页。
    if (url.protocol === "https:" && headers.get("x-vercel-protection-bypass") !== ENV.VERCEL_AUTOMATION_BYPASS_SECRET) {
      return new Response("<!doctype html><title>Authentication Required</title>", { status: 401, headers: { "content-type": "text/html" } });
    }
    if (headers.get("authorization") !== `Bearer ${ENV.AR_TOKEN}`) return Response.json({ error: "unauthorized" }, { status: 401 });
    if (init.method === "POST") saved.push(body);
    return Response.json({ saved: saved.length });
  }) as typeof fetch;
  return { send, seen, saved };
}

describe("hubFetch", () => {
  it("分清放行失败、令牌失败和写入成功", async () => {
    const hub = service();
    const post = { method: "POST", headers: { "content-type": "application/json" }, body: '{"title":"一条"}' };

    const blocked = await hubFetch("/api/v1/notes", post, { env: { ...ENV, VERCEL_AUTOMATION_BYPASS_SECRET: "wrong" }, fetch: hub.send });
    expect(hubRefusal(blocked)).toBe("bypass");
    const denied = await hubFetch("/api/v1/notes", post, { env: { ...ENV, AR_TOKEN: "revoked" }, fetch: hub.send });
    expect(hubRefusal(denied)).toBe("token");
    expect(hub.saved).toEqual([]);

    const ok = await hubFetch("/api/v1/notes", post, { env: ENV, fetch: hub.send });
    expect(hubRefusal(ok)).toBeNull();
    expect(await ok.json()).toEqual({ saved: 1 });
    expect(hub.saved).toEqual(['{"title":"一条"}']);
  });

  it("跳转离开原 origin 时去掉令牌和放行头，303 改成 GET", async () => {
    const hub = service({
      "/api/v1/export": { status: 303, location: "https://files.example.invalid/export" },
      "/api/v1/moved": { status: 307, location: "/api/v1/notes" },
    });
    await hubFetch("/api/v1/export", { method: "POST", body: "x" }, { env: ENV, fetch: hub.send });
    expect(hub.seen.at(-1)).toMatchObject({ url: "https://files.example.invalid/export", method: "GET", authorization: null, bypass: null, body: "" });
    await hubFetch("/api/v1/moved", { method: "POST", body: "y" }, { env: ENV, fetch: hub.send });
    expect(hub.seen.at(-1)).toMatchObject({ url: "https://hub.example.test/api/v1/notes", method: "POST", authorization: "Bearer ar-test-token", body: "y" });
    // 换端口也算离开：令牌绑定完整 origin。
    const port = service({ "/api/v1/port": { status: 307, location: "https://hub.example.test:8443/api/v1/notes" } });
    await hubFetch("/api/v1/port", {}, { env: ENV, fetch: port.send });
    expect(port.seen.at(-1)).toMatchObject({ authorization: null, bypass: null });
  });

  it("只走 https；本机地址可以 http 但不带放行头；调用方带的凭据头不算数", async () => {
    const hub = service();
    const local = { ...ENV, AR_BASE_URL: "http://127.0.0.1:3000" };
    await hubFetch("/api/v1/notes", { headers: { authorization: "Bearer other", "x-vercel-protection-bypass": "other" } }, { env: local, fetch: hub.send });
    expect(hub.seen.at(-1)).toMatchObject({ authorization: "Bearer ar-test-token", bypass: null });

    await expect(hubFetch("/x", {}, { env: { ...ENV, AR_BASE_URL: "http://hub.example.test" }, fetch: hub.send })).rejects.toThrow("只能用 https");
    await expect(hubFetch("//evil.example.invalid/x", {}, { env: ENV, fetch: hub.send })).rejects.toThrow("单个 /");
    await expect(hubFetch("/x", {}, { env: { ...ENV, AR_TOKEN: "" }, fetch: hub.send })).rejects.toThrow("没有设置 AR_TOKEN");
    await expect(hubFetch("/x", {}, { env: { ...ENV, AR_BASE_URL: undefined }, fetch: hub.send })).rejects.toThrow("AR_BASE_URL");
    const downgrade = service({ "/api/v1/down": { status: 302, location: "http://files.example.invalid/x" } });
    await expect(hubFetch("/api/v1/down", {}, { env: ENV, fetch: downgrade.send })).rejects.toThrow("非 https");
    expect(downgrade.seen).toHaveLength(1);
  });
});
