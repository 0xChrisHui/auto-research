// 最小真实链路的离线演练：用真正的运行器在受限子进程里跑适配器，请求交给真正的路由处理函数和进程内 Postgres。
// 只有登录（Neon Auth）和维护者判断是替身。
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as realChain } from "../src/app/api/debug/real-chain/route";
import { POST as createUpload } from "../src/app/api/uploads/route";
import { GET as readUpload } from "../src/app/api/uploads/[id]/route";
import { POST as completeUpload } from "../src/app/api/uploads/[id]/complete/route";
import { GET as readMeta } from "../src/app/api/uploads/[id]/meta/route";
import { PUT as putPart } from "../src/app/api/uploads/[id]/parts/[n]/route";
import { POST as claudeCheck } from "../src/app/status/claude-check/route";
import { testDatabase, type TestDatabase } from "../src/lib/testing/database";
import { parsePlanSection, runIsolated } from "../.ai/bin/real-chain.mjs";

// 运行器是模板带来的 .mjs：类型按默认参数推不准，这里按用到的形状写。
type Verdict = { check: string; verdict: string; code: string | null };
const isolated = runIsolated as unknown as (options: Record<string, unknown>) => Promise<{ results: Verdict[] }>;

const state = vi.hoisted(() => ({ db: null as unknown as TestDatabase, session: "", signedIn: new Set<string>() }));

vi.mock("@/lib/db/server", () => ({ serverDb: () => state.db.web }));
vi.mock("@/lib/auth/guard", () => ({
  maintainerForRoute: async () =>
    state.signedIn.has(state.session) ? { userId: "maintainer", run: null } : Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const TOKEN = "chain-token-for-tests";
const ACCOUNT: Record<string, string> = { E3_LOGIN_EMAIL: "pilot@example.invalid", E3_LOGIN_PASSWORD: "test-password-not-real" };
const ORIGIN = "https://preview.example.invalid";

type Sent = { path: string; method?: string; headers?: Record<string, string>; body?: string | Uint8Array; session?: string };
const requests: string[] = [];

async function route(request: Request, path: string): Promise<Response> {
  const pathname = path.split("?")[0]!;
  const [, id, action, n] = /^\/api\/uploads\/([^/]+)(?:\/(meta|complete|parts)(?:\/(\d+))?)?$/.exec(pathname) ?? [];
  const params = Promise.resolve({ id: decodeURIComponent(id ?? ""), n: n ?? "" });
  if (pathname === "/api/debug/real-chain") return realChain(request);
  if (pathname === "/api/auth/sign-in/email") {
    const body = (await request.json()) as { email: string; password: string };
    if (body.email !== ACCOUNT.E3_LOGIN_EMAIL || body.password !== ACCOUNT.E3_LOGIN_PASSWORD) return new Response(null, { status: 401 });
    state.signedIn.add(state.session);
    return Response.json({ ok: true });
  }
  if (pathname === "/status/claude-check") return claudeCheck(request);
  if (pathname === "/api/uploads") return createUpload(request);
  if (!id) return new Response(null, { status: 404 });
  if (action === "meta") return readMeta(request, { params });
  if (action === "complete") return completeUpload(request, { params });
  if (action === "parts") return putPart(request, { params });
  return readUpload(request, { params });
}

// 代替运行器的 HTTP 客户端：按会话名区分“浏览器”。
async function http({ path, method = "GET", headers = {}, body, session = "main" }: Sent) {
  state.session = session;
  requests.push(`${session} ${method} ${path.split("?")[0]}`);
  const request = new Request(ORIGIN + path, { method, headers, body: body as BodyInit | undefined });
  const response = await route(request, path);
  return { status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) };
}

const work = mkdtempSync(join(tmpdir(), "real-chain-"));
const plan = parsePlanSection(readFileSync("docs/plan.md", "utf8"));

// 和运行器一样：子进程只看得到取出来的适配器文件。
function run(allowSecrets: string[]) {
  return isolated({
    adapterPath: join(work, "scripts", "real-chain-adapter.mjs"),
    cwd: work,
    tmp: join(work, "tmp"),
    plan,
    http,
    token: TOKEN,
    allowSecrets,
    readSecret: (name: string) => ACCOUNT[name],
    timing: { pollMs: 10, pollMaxMs: 200, callMs: 60_000 },
  });
}

beforeAll(async () => {
  state.db = await testDatabase();
  mkdirSync(join(work, "scripts"), { recursive: true });
  copyFileSync("scripts/real-chain-adapter.mjs", join(work, "scripts", "real-chain-adapter.mjs"));
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("REAL_CHAIN_ENABLED", "1");
  vi.stubEnv("REAL_CHAIN_TOKEN", TOKEN);
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "a".repeat(40));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  rmSync(work, { recursive: true, force: true });
  await state.db.close();
});

const ask = (query: string, token?: string) =>
  realChain(new Request(`${ORIGIN}/api/debug/real-chain?${query}`, { headers: token ? { "x-real-chain-token": token } : {} }));

describe("最小真实链路端点", () => {
  it("只在开了开关的预览上存在，只认令牌", async () => {
    for (const [name, value] of [["VERCEL_ENV", "production"], ["VERCEL_ENV", ""], ["REAL_CHAIN_ENABLED", ""]] as const) {
      const before = process.env[name];
      vi.stubEnv(name, value);
      expect((await ask("op=revision", TOKEN)).status).toBe(404);
      vi.stubEnv(name, before ?? "");
    }
    expect((await ask("op=revision")).status).toBe(401);
    expect((await ask("op=revision", "wrong")).status).toBe(401);
    expect(await (await ask("op=revision", TOKEN)).json()).toEqual({ revision: "a".repeat(40) });
    expect((await ask("op=lookup&kind=nothing&id=x", TOKEN)).status).toBe(400);
    expect((await ask("op=other", TOKEN)).status).toBe(400);
    expect(await (await ask("op=lookup&kind=upload&id=not-a-uuid", TOKEN)).json()).toEqual({ found: false, count: 0, status: null, reason: null, bytes: null });
    const echo = await realChain(
      new Request(`${ORIGIN}/api/debug/real-chain?op=echo`, { headers: { "x-real-chain-token": TOKEN, origin: "https://evil.example.invalid" } }),
    );
    expect(await echo.json()).toMatchObject({ trusted: false, cookieDomain: null });
  });
});

describe("最小真实链路适配器", () => {
  it("登录用的两个密钥名没被点名时，运行器在发请求前就拒绝", async () => {
    await expect(run([])).rejects.toThrow("adapter-secret-not-allowed:E3_LOGIN_EMAIL");
    expect(requests).toEqual([]);
  });

  it("按计划跑一遍：做的项全过，callback 和 topology 记不适用", async () => {
    const result = await run(["E3_LOGIN_EMAIL", "E3_LOGIN_PASSWORD"]);
    expect(Object.fromEntries(result.results.map((item) => [item.check, item.code ?? item.verdict]))).toEqual({
      endpoint: "pass",
      "callback-signature": "n/a",
      "callback-dedupe": "n/a",
      "upload-real-size": "pass",
      "failure-lookup": "pass",
      persistence: "pass",
      "external-roundtrip": "pass",
      topology: "n/a",
    });
    // 读回是在另一个会话里重新登录后做的。
    const readers = requests.filter((line) => line.endsWith("/meta")).map((line) => line.split(" ")[0]);
    expect(readers.length).toBeGreaterThan(0);
    expect(readers).not.toContain("main");
    expect(requests.filter((line) => line.endsWith("/api/auth/sign-in/email"))).toHaveLength(2);
    // 起真实子进程走完整条链路：4 核机器上单跑约 13 秒，和全套并行时超过过默认的 20 秒。
  }, 90_000);
});
