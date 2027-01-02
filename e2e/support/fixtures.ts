import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { APIRequestContext, BrowserContext, Page, TestInfo } from "@playwright/test";

// 夹具接口（计划 3.5）的客户端。数据按运行编号限域；每条用例自己开运行，结束时清理。
export const fixtureToken = (): string => process.env.E2E_FIXTURE_TOKEN ?? "";
export const FIXTURE_HEADER = "x-e2e-fixture-token";

export type Row = Record<string, unknown>;

// 模拟 Claude 的返回。output 按业务板块约定的结构写，见各 spec 开头的说明。
export type ClaudeReply = {
  output?: unknown;
  usage?: { inputTokens: number; outputTokens: number };
  stop?: "refusal" | "max_tokens";
  error?: "errored" | "timeout" | "overloaded";
};
// byItem 按资料编号（整理任务），byModel 按模型（实验），其余按调用顺序取 replies，用完取 default。
export type ClaudeScript = {
  byItem?: Record<string, ClaudeReply>;
  byModel?: Record<string, ClaudeReply>;
  replies?: ClaudeReply[];
  default?: ClaudeReply;
};
// 模拟出站请求：url 按子串匹配完整地址；replies 依次取用，最后一个重复。
export type HttpReply = {
  status?: number;
  json?: unknown;
  text?: string;
  headers?: Record<string, string>;
  timeout?: boolean;
};
export type HttpRule = { url: string; replies: HttpReply[] };
// 模拟订阅调用桥：按调用顺序取；ok 用 claude 脚本里的输出。
export type BridgeStep = {
  ok?: true;
  error?: "usage_limit" | "auth_failed" | "timeout" | "busy" | "window_closed" | "daily_cap" | "invalid_output";
  nextEligibleInSeconds?: number;
  advanceClockSeconds?: number;
};
export type Mocks = {
  claude?: Record<string, ClaudeScript>;
  http?: HttpRule[];
  // 主机名 → 解析结果；没写的主机名解析到一个固定的公网示例地址。
  dns?: Record<string, string[]>;
};

export type SeedInput = {
  rows?: Record<string, Row[]>;
  // 本次运行的 API 份额（美元）。
  budgetShare?: number;
  gates?: Record<string, boolean>;
  claudeBackend?: "api" | "subscription";
  fakeBridge?: BridgeStep[];
  mocks?: Mocks;
  // 覆盖预算预留估算（微美元），按服务名。
  reserveEstimate?: Record<string, number>;
  // 本次运行的能力状态覆盖，例如 { vector: "unconfigured" }。
  capabilities?: Record<string, "mock" | "unconfigured">;
};

export type JobResult = { job: string; outcome: string; reason?: string };
export type AdapterCall = { service: string; operation: string; backend?: string; route?: string; model?: string; url?: string; idempotencyKey?: string };
export type RegistryView = {
  jobs: { name: string; module: string; placeholder?: boolean; host?: string; manual?: string }[];
  sourceAdapters: { name: string; module: string; placeholder?: boolean }[];
  api: { name: string; module: string; method: string; path: string; scope: string; placeholder?: boolean }[];
  mcpTools: { name: string; module: string; placeholder?: boolean }[];
  cliCommands: { name: string; module: string }[];
  capabilities: { name: string; module: string }[];
  queues: { name: string; module: string; consumer: string; placeholder?: boolean }[];
  fixtures: { name: string; module: string }[];
};

export type Fx = ReturnType<typeof createFx>;

export function runId(testInfo: TestInfo, label: string): string {
  const prefix = (process.env.E2E_RUN_ID ?? "e2e").toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 32);
  const digest = createHash("sha256")
    .update(`${testInfo.testId}:${testInfo.project.name}:${testInfo.retry}:${testInfo.repeatEachIndex}`)
    .digest("hex")
    .slice(0, 12);
  return `${prefix}-${digest}-${label}`;
}

export function createFx(request: APIRequestContext, page: Page, run: string) {
  let used = false;

  async function call<T>(method: "GET" | "POST", path: string, data?: unknown): Promise<T> {
    used = true;
    const response = await request.fetch(path, {
      method,
      data,
      headers: { [FIXTURE_HEADER]: fixtureToken() },
    });
    if (!response.ok()) {
      throw new Error(`夹具接口 ${method} ${path.split("?")[0]} 返回 ${response.status()}：${(await response.text()).slice(0, 300)}`);
    }
    return (await response.json()) as T;
  }

  const inspect = <T = { count: number; rows: Row[] }>(what: string): Promise<T> =>
    call<T>("GET", `/api/debug/fixtures/inspect?run=${encodeURIComponent(run)}&what=${encodeURIComponent(what)}`);

  return {
    run,
    get used() {
      return used;
    },
    // 夹具登录：mock 会话 cookie 和运行编号 cookie 写进这个页面的浏览器上下文。
    async login(as: "maintainer" | "stranger" = "maintainer", target: Page | BrowserContext = page): Promise<void> {
      used = true;
      const response = await target.request.post("/api/debug/fixtures/login", {
        data: { run, as },
        headers: { [FIXTURE_HEADER]: fixtureToken() },
      });
      if (!response.ok()) throw new Error(`夹具登录返回 ${response.status()}`);
    },
    seed: (input: SeedInput) => call<{ run: string; inserted: Record<string, string[]> }>("POST", "/api/debug/fixtures/seed", { run, ...input }),
    runJobs: async (jobs: string[], payload?: unknown): Promise<JobResult[]> =>
      (await call<{ results: JobResult[] }>("POST", "/api/debug/fixtures/run-jobs", { run, jobs, payload })).results,
    inspect,
    rows: async (what: string): Promise<Row[]> => (await inspect(what)).rows,
    adapterCalls: async (): Promise<AdapterCall[]> => (await inspect<{ rows: AdapterCall[] }>("adapter-calls")).rows,
    registry: () => inspect<RegistryView>("registry"),
    // 只有注册了这个任务才跑（上游板块还没交付时跳过，例如索引任务）。
    async runJobIfRegistered(job: string): Promise<void> {
      const registry = await inspect<RegistryView>("registry");
      if (registry.jobs.some((entry) => entry.name === job)) await call("POST", "/api/debug/fixtures/run-jobs", { run, jobs: [job] });
    },
    // 只对本次运行编号拨钟。
    clock: (now: Date | string) => call("POST", "/api/debug/fixtures/clock", { run, now: new Date(now).toISOString() }),
    // 种一枚个人令牌并返回明文（库里只存哈希和前缀）。
    async token(scope: "read" | "write" | "ingest", name = "示例令牌"): Promise<string> {
      const token = `ar_${randomBytes(30).toString("base64url")}`;
      await call("POST", "/api/debug/fixtures/seed", { run, rows: { api_tokens: [{ id: randomUUID(), token, scope, name }] } });
      return token;
    },
    cleanup: () => call("POST", "/api/debug/fixtures/cleanup", { run }),
  };
}
