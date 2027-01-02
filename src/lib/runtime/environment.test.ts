import { describe, expect, it } from "vitest";
import { debugOpen, deployKind, fixturesOpen, healthDeepOpen, manualEntryOpen, type EnvLike } from "./environment";

const preview: EnvLike = { VERCEL_ENV: "preview", NODE_ENV: "production" };
const fixturePreview: EnvLike = { ...preview, E2E_FIXTURES_ENABLED: "1", E2E_FIXTURE_TOKEN: "t" };
const manualTest: EnvLike = { ...preview, E2E_FIXTURES_ENABLED: "0", E2E_FIXTURE_TOKEN: "" };
const production: EnvLike = { VERCEL_ENV: "production", NODE_ENV: "production", E2E_FIXTURES_ENABLED: "1", E2E_FIXTURE_TOKEN: "t" };
const local: EnvLike = { NODE_ENV: "development" };
const unknown: EnvLike = { NODE_ENV: "production" };

describe("环境矩阵：production、preview、本机、未知", () => {
  it("判定环境类别", () => {
    expect([production, preview, local, unknown, { NODE_ENV: "test" }].map(deployKind)).toEqual([
      "production",
      "preview",
      "local",
      "unknown",
      "unknown",
    ]);
    expect(deployKind({ VERCEL_ENV: "development", NODE_ENV: "development" })).toBe("local");
  });

  it("调试路由只在预览和本机", () => {
    expect([production, preview, local, unknown].map(debugOpen)).toEqual([false, true, true, false]);
  });

  it("夹具：预览要开关和令牌，正式库 schema 一律关", () => {
    expect(fixturesOpen(fixturePreview, "business_test")).toBe(true);
    expect(fixturesOpen(local, "business_test")).toBe(true);
    expect(fixturesOpen(preview, "business_test")).toBe(false);
    expect(fixturesOpen(manualTest, "business_test")).toBe(false);
    expect(fixturesOpen({ ...fixturePreview, E2E_FIXTURE_TOKEN: "" }, "business_test")).toBe(false);
    expect(fixturesOpen(production, "business_test")).toBe(false);
    expect(fixturesOpen(unknown, "business_test")).toBe(false);
    expect(fixturesOpen(fixturePreview, "business_prod")).toBe(false);
    expect(fixturesOpen(local, "business_prod")).toBe(false);
  });

  it("人工入口还要模拟登录和 Mock", () => {
    const mock = { AUTH_ADAPTER: "mock", ADAPTER_MODE: "mock" };
    expect(manualEntryOpen({ ...fixturePreview, ...mock }, "business_test")).toBe(true);
    expect(manualEntryOpen({ ...local, ...mock }, "business_test")).toBe(true);
    expect(manualEntryOpen({ ...local, ...mock, ADAPTER_MODE: "sandbox" }, "business_test")).toBe(false);
    expect(manualEntryOpen({ ...fixturePreview, ...mock, AUTH_ADAPTER: "neon" }, "business_test")).toBe(false);
    expect(manualEntryOpen({ ...manualTest, ...mock }, "business_test")).toBe(false);
    expect(manualEntryOpen({ ...production, ...mock }, "business_test")).toBe(false);
  });

  it("健康深查只在打开开关的预览", () => {
    expect(healthDeepOpen({ ...preview, HEALTH_DEEP_ENABLED: "1" })).toBe(true);
    expect(healthDeepOpen(preview)).toBe(false);
    expect(healthDeepOpen({ ...production, HEALTH_DEEP_ENABLED: "1" })).toBe(false);
    expect(healthDeepOpen({ ...local, HEALTH_DEEP_ENABLED: "1" })).toBe(false);
  });
});
