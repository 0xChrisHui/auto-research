// d1-probe schema：对进程内 Postgres（扩展装在业务 schema）跑一遍检查；对部署的那一种跑真实的健康接口。
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testDatabase, type TestDatabase } from "../src/lib/testing/database";
import { probeDeployment, probeSchema } from "./d1-probe.mjs";
import { GET as health } from "../src/app/api/health/route";

const held = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db/server", () => ({ serverDb: () => held.db }));

let db: TestDatabase;
beforeAll(async () => {
  db = await testDatabase();
  held.db = { ...db.web, slotBinding: () => null };
});
afterAll(() => db.close());

const query = (sql: string) => db.web.tx(null, (t) => t.query(sql));

describe("d1-probe", () => {
  it("扩展装在业务 schema 时没有不通过项，中文能抽出三元组", async () => {
    const results = await probeSchema(query);
    const text = results.map((line: { level: string; text: string }) => `${line.level} ${line.text}`).join("\n");
    expect(results.filter((line: { level: string }) => line.level === "不通过"), text).toEqual([]);
    expect(text).toContain("业务角色能直接用 halfvec");
    expect(text).toContain("中文能抽出三元组");
    expect(text).toContain("角色 test_web，业务 schema business_test");
  });

  it("指到正式业务 schema 就停", async () => {
    const results = await probeSchema(async () => [{ role: "prod_web", schema: "business_prod", version: "17" }]);
    expect(results).toEqual([{ level: "不通过", text: "连的是正式库的业务 schema，不继续查" }]);
  });
});

type Lines = { level: string; text: string }[];
const answer = (status: number, body?: unknown) => async () => new Response(body === undefined ? "<html>" : JSON.stringify(body), { status });
const probe = async (fetcher: unknown, url = "https://preview.example.test"): Promise<Lines> => probeDeployment(url, { bypass: "bypass-value", fetcher: fetcher as typeof fetch });

describe("d1-probe 对部署（e2e 工作流的 integration 部署只有 BASE_URL）", () => {
  it("开了深查的预览回 ok 就通过；放行头只随 HTTPS 请求发", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("HEALTH_DEEP_ENABLED", "1");
    const sent: { url: string; headers: Record<string, string> }[] = [];
    const real = async (url: string, init: RequestInit) => {
      sent.push({ url, headers: init.headers as Record<string, string> });
      return health(new Request(url));
    };
    expect(await probe(real)).toEqual([{ level: "通过", text: "部署的数据库深查 ok（schema 模式 shared）" }]);
    await probe(real, "http://127.0.0.1:3000");
    expect(sent[0]).toEqual({ url: "https://preview.example.test/api/health?deep=1", headers: { "x-vercel-protection-bypass": "bypass-value" } });
    expect(sent[1]?.headers).toEqual({});

    vi.stubEnv("HEALTH_DEEP_ENABLED", "0");
    expect((await probe(real))[0]?.text).toContain("HEALTH_DEEP_ENABLED=1");
    vi.unstubAllEnvs();
  });

  it("数据库出错、被部署保护挡住、连不上、明文地址都不通过，输出里没有地址和密钥", async () => {
    const results = [
      await probe(answer(503, { status: "db_quota" })),
      await probe(answer(401)),
      await probe(answer(302)),
      await probe(answer(500)),
      await probe(async () => {
        throw new Error("connect failed to preview.example.test");
      }),
      await probe(async () => {
        throw new Error("不应当发出请求");
      }, "http://preview.example.test"),
    ].flat();
    expect(results.map((line) => line.level)).toEqual(Array(6).fill("不通过"));
    const text = results.map((line) => line.text).join("\n");
    expect(text).toContain("db_quota");
    expect(text).toContain("部署保护");
    expect(text).toContain("连不上");
    expect(text).toContain("HTTPS");
    expect(text).not.toMatch(/preview\.example|bypass-value/);
  });
});
