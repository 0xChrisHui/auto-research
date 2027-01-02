import { describe, expect, it } from "vitest";
import { createAdapters } from "../adapters/index.ts";
import { createMockStore } from "../adapters/mock/store.ts";
import { ResponseTooLarge, TransportTimeout } from "../adapters/transport.ts";
import type { Mocks } from "../fixtures/mock-scripts.ts";
import { AddressNotAllowed, blockedCategory, checkUrlShape } from "./address.ts";
import { guardedFetch } from "./guarded-fetch.ts";

// 出站准入（计划 1.15）：地址格式、解析结果、每一次跳转、超时和超大响应。

const context = (mocks: Mocks) => ({
  adapters: createAdapters({
    env: {},
    mode: "mock",
    onRefused: async () => {},
    store: createMockStore(null, async () => {
      throw new Error("离线测试不连库");
    }),
    mocks,
    now: () => new Date(),
    takeBridgeStep: async () => null,
    advanceClock: async () => {},
  }),
});

const category = (work: () => unknown) => {
  try {
    work();
    return null;
  } catch (error) {
    return error instanceof AddressNotAllowed ? error.category : "其他错误";
  }
};

describe("投喂时的地址检查", () => {
  it.each([
    ["ftp://example.com/a", "协议"],
    ["file:///etc/passwd", "协议"],
    ["https://example.com:8443/", "端口"],
    // 合成的账号口令；拆开写，免得密钥扫描把它当真的。
    [["https://user", "pass@example.com/"].join(":"), "带账号口令"],
    ["http://127.0.0.1/x", "回环"],
    ["http://[::1]/", "回环"],
    ["http://169.254.169.254/latest", "链路本地或云元数据"],
    ["http://10.1.2.3/", "私网"],
    ["http://[fd00::1]/", "私网"],
    ["http://[::ffff:192.168.1.1]/", "私网"],
    ["http://2130706433/", "回环"],
    ["http://localhost/", "内部主机名"],
    ["http://printer.local/", "内部主机名"],
    ["http://intranet/", "内部主机名"],
    ["example.com/a", "不是网址"],
  ])("%s → %s", (url, expected) => {
    expect(category(() => checkUrlShape(url))).toBe(expected);
  });

  it("公网地址放行", () => {
    expect(category(() => checkUrlShape("https://example.com/path?q=1"))).toBeNull();
    expect(blockedCategory("93.184.215.14")).toBeNull();
    expect(blockedCategory("2606:4700:4700::1111")).toBeNull();
  });
});

describe("访问时的检查", () => {
  it("域名解析到私网：拒绝", async () => {
    await expect(guardedFetch(context({ dns: { "evil.example.com": ["10.0.0.5"] } }), "https://evil.example.com/")).rejects.toThrow("地址不允许：私网");
  });

  it("跳转到私网地址：拒绝", async () => {
    const mocks: Mocks = { http: [{ url: "example.com/jump", replies: [{ status: 302, headers: { location: "http://169.254.169.254/latest" } }] }] };
    await expect(guardedFetch(context(mocks), "https://example.com/jump")).rejects.toThrow("链路本地或云元数据");
  });

  it("跳转超过 5 次：拒绝", async () => {
    const mocks: Mocks = { http: [{ url: "example.com/loop", replies: [{ status: 301, headers: { location: "https://example.com/loop" } }] }] };
    await expect(guardedFetch(context(mocks), "https://example.com/loop")).rejects.toThrow("跳转太多");
  });

  it("超时和超大响应照常抛出，不返回半截内容", async () => {
    await expect(guardedFetch(context({ http: [{ url: "example.com/slow", replies: [{ timeout: true }] }] }), "https://example.com/slow")).rejects.toThrow(
      TransportTimeout,
    );
    const big = context({ http: [{ url: "example.com/big", replies: [{ text: "x".repeat(64) }] }] });
    await expect(guardedFetch(big, "https://example.com/big", { maxBytes: 32 })).rejects.toThrow(ResponseTooLarge);
  });

  it("不转发 cookie 和认证头", async () => {
    const seen: string[] = [];
    const base = context({});
    const spied = {
      adapters: {
        ...base.adapters,
        transport: async (request: Parameters<typeof base.adapters.transport>[0]) => {
          seen.push(...Object.keys(request.headers ?? {}).map((name) => name.toLowerCase()));
          return base.adapters.transport(request);
        },
      },
    };
    await guardedFetch(spied, "https://example.com/", { headers: { Cookie: "a=1", Authorization: "Bearer x", Accept: "text/html" } });
    expect(seen).toEqual(["accept"]);
  });
});
