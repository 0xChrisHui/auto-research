// Claude 的外部契约（CL-01～CL-17），用 src/lib/adapters/samples/claude 的合成样例。
import { afterEach, describe, expect, it, vi } from "vitest";
import { fittingCount, batchExpired } from "../../batches/batches.ts";
import { UNAVAILABLE_KINDS } from "../../batches/task-state.ts";
import { claudeCostMicro, claudeMaxCostMicro, tooLongForHaiku } from "../../budget/prices.ts";
import { CLAUDE_MODELS } from "../../contracts/claude-routes.ts";
import { sample } from "../../testing/samples.ts";
import { createAdapters, type AdapterOptions } from "../index.ts";
import { requestParams } from "./api.ts";
import { classifyFailure, parseMessage, parseUsage, workspaceMatches } from "./parse.ts";
import type { ClaudeRequest, Usage } from "./types.ts";

const claude = (name: string) => sample("claude", name).input;
type ErrorBody = { error?: { type?: string; message?: string; details?: { error_code?: string } } };
const classify = (name: string) => {
  const input = claude(name) as { status: number; body: ErrorBody };
  const error = input.body.error ?? {};
  return classifyFailure({ status: input.status, type: error.type, errorCode: error.details?.error_code, message: error.message ?? "" });
};
const request = (model: string): ClaudeRequest => ({ route: "assess.deep-read", model, effort: "medium", system: "s", input: "i", maxTokens: 100 });
const usageOf = (name: string) => claude(name).usage;
const count = (usage: Partial<Usage>): Usage => ({ inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, ...usage });

describe("Claude 响应和用量", () => {
  it("CL-01 响应头的工作区和配置不一致就拒绝，不按能调通放行", () => {
    const headersOf = (name: string) => claude(name).headers as Record<string, string>;
    const expected = (claude("cl-workspace-header-match").config as { workspace_id: string }).workspace_id;
    expect(workspaceMatches(headersOf("cl-workspace-header-match"), expected)).toBe(true);
    expect(workspaceMatches(headersOf("cl-workspace-header-mismatch"), expected)).toBe(false);
    expect(workspaceMatches(headersOf("cl-workspace-header-match"), "")).toBe(false);
  });

  it("CL-03 正文只取 text 块，思考块和认不出的块、字段都忽略", () => {
    expect(parseMessage(claude("cl-message-text-after-thinking"), false)).toMatchObject({ ok: true, output: "合成摘要：示例" });
    expect(parseMessage(claude("cl-message-unknown-block"), false)).toMatchObject({ ok: true, output: "合成正文" });
    expect(parseMessage(claude("cl-message-no-text"), false)).toMatchObject({ ok: false, errorKind: "invalid_output" });
  });

  it("CL-04 停止原因决定能不能用结果：认不出的按失败", () => {
    const outcome = (name: string) => parseMessage((claude(name).result as { message: unknown }).message, false);
    expect(outcome("cl-stop-end-turn")).toMatchObject({ ok: true });
    expect(outcome("cl-stop-max-tokens")).toMatchObject({ ok: false, errorKind: "max_tokens" });
    expect(outcome("cl-stop-refusal-null-category")).toMatchObject({ ok: false, errorKind: "refusal" });
    expect(outcome("cl-stop-schema-enforcement")).toMatchObject({ ok: false, errorKind: "invalid_output" });
    expect(outcome("cl-stop-unknown")).toMatchObject({ ok: false, errorKind: "other" });
  });

  it("CL-05 null 的缓存字段按 0；负数和缺字段按用量异常", () => {
    expect(parseUsage(usageOf("cl-usage-cache-null"))).toEqual(count({ inputTokens: 1200, outputTokens: 300 }));
    expect(parseUsage(usageOf("cl-usage-negative"))).toBeNull();
    expect(parseUsage(usageOf("cl-usage-output-missing"))).toBeNull();
  });

  it("CL-06 没带 cache_control 时缺省的缓存字段按 0，带了却缺省就按用量异常", () => {
    expect(parseUsage(usageOf("cl-usage-cache-absent-no-cache-control"), false)).toEqual(count({ inputTokens: 800, outputTokens: 120 }));
    expect(parseUsage(usageOf("cl-usage-cache-absent-with-cache-control"), true)).toBeNull();
  });

  it("CL-07 Haiku 总输入超过 10 万整次按高价档，估算超了不发", () => {
    const over = claude("cl-pricing-haiku-total-input");
    expect(claudeCostMicro(CLAUDE_MODELS.haiku, parseUsage(over.usage)!)).toBe(7775);
    const batch = claude("cl-pricing-haiku-batch");
    expect(claudeCostMicro(CLAUDE_MODELS.haiku, parseUsage(batch.usage)!, { batch: true })).toBe(4500);
    expect(tooLongForHaiku(CLAUDE_MODELS.haiku, "字".repeat(100_000))).toBe(true);
    expect(tooLongForHaiku(CLAUDE_MODELS.sonnet, "字".repeat(100_000))).toBe(false);
  });

  it("CL-08 批次请求不带 stream 等参数，custom_id 用任务 ID（64 字符以内）", () => {
    const params = requestParams(request(CLAUDE_MODELS.haiku)) as unknown as Record<string, unknown>;
    for (const key of Object.keys((claude("cl-batch-stream-param").requests as { params: object }[])[0]!.params)) {
      if (["stream", "speed", "fallbacks"].includes(key)) expect(params).not.toHaveProperty(key);
    }
    const limit = claude("cl-batch-custom-id-too-long") as { custom_id_pattern: string; item_id_length: number };
    // 任务 ID 是 UUID；资料 ID 再长也不会当 custom_id。
    expect("0b7c9a2e-1f3d-4c5b-8a6e-9d0f1e2a3b4c").toMatch(new RegExp(limit.custom_id_pattern));
    expect("x".repeat(limit.item_id_length)).not.toMatch(new RegExp(limit.custom_id_pattern));
  });

  it("CL-09 超过 29 天没收的批次算丢失", () => {
    const old = claude("cl-batch-over-29-days") as { created_at: string; now: string };
    expect(batchExpired(old.created_at, new Date(old.now))).toBe(true);
    expect(batchExpired("2026-12-01T00:00:00Z", new Date(old.now))).toBe(false);
  });

  it("CL-10 余额只够一部分时只提交小批", () => {
    const limit = claude("cl-batch-near-limit") as { budget: { remaining_micro_usd: number; batch_max_cost_micro_usd: number; batch_size: number } };
    const { remaining_micro_usd: remaining, batch_max_cost_micro_usd: total, batch_size: size } = limit.budget;
    expect(fittingCount(Array.from({ length: size }, () => total / size), remaining)).toBe(10);
  });

  it("CL-11 按状态码分类，未知的 type 也按状态码；认不出的 400 不重试", () => {
    expect(classify("cl-error-overloaded")).toEqual({ errorKind: "overloaded" });
    expect(classify("cl-error-unknown-type")).toEqual({ errorKind: "errored" });
    expect(classify("cl-error-invalid-request")).toEqual({ errorKind: "invalid_request" });
    expect(classify("cl-unknown-400")).toEqual({ errorKind: "invalid_request" });
    expect(UNAVAILABLE_KINDS).not.toContain("invalid_request");
  });

  it("CL-12 限速和爬坡排队再试，月度封顶停到下个月", () => {
    expect(classify("cl-429-retry-after")).toEqual({ errorKind: "rate_limited" });
    expect(classify("cl-429-ramp")).toEqual({ errorKind: "rate_limited" });
    expect(classify("cl-429-spend-cap")).toEqual({ errorKind: "billing", stop: "month" });
    expect(classify("cl-batch-spend-limit-error")).toEqual({ errorKind: "billing", stop: "month" });
  });

  it("CL-13 工作区上限按 message 前缀认，停到下个月", () => {
    expect(classify("cl-workspace-limit-400")).toEqual({ errorKind: "billing", stop: "month" });
  });

  it("CL-14 额度不足不管 400 还是 402 都停到下个周期", () => {
    expect(classify("cl-credit-low-400")).toEqual({ errorKind: "billing", stop: "cycle" });
    expect(classify("cl-credit-low-402")).toEqual({ errorKind: "billing", stop: "cycle" });
    expect(classify("cl-key-expired")).toEqual({ errorKind: "auth_failed" });
  });

  it("CL-16 估算按全部不命中缓存（上限），结算按实际命中", () => {
    const input = claude("cl-batch-estimate-no-hit") as { estimate: { input_tokens: number }; actual_usage: Record<string, number> };
    const estimate = claudeMaxCostMicro(CLAUDE_MODELS.sonnet, input.estimate.input_tokens, 1000, { batch: true });
    const actual = parseUsage({ ...input.actual_usage, cache_creation_input_tokens: 0 })!;
    expect(claudeCostMicro(CLAUDE_MODELS.sonnet, actual, { batch: true })).toBeLessThan(estimate);
    expect(claudeCostMicro(CLAUDE_MODELS.sonnet, parseUsage(claude("cl-cache-below-threshold").usage)!)).toBe(450 * 2 + 80 * 10);
  });

  it("CL-17 不发采样参数，Sonnet 和 Opus 显式写 effort、思考自适应，Haiku 都不带", () => {
    const sonnet = requestParams(request(CLAUDE_MODELS.sonnet));
    expect(sonnet).toMatchObject({ thinking: { type: "adaptive" }, output_config: { effort: "medium" } });
    for (const key of ["temperature", "top_p", "top_k"]) expect(sonnet).not.toHaveProperty(key);
    const haiku = requestParams(request(CLAUDE_MODELS.haiku));
    expect(haiku).not.toHaveProperty("thinking");
    expect(haiku.output_config).toEqual({});
  });
});

describe("Claude API 通道核对响应头里的工作区", () => {
  afterEach(() => vi.unstubAllGlobals());

  // 用真实的 SDK，只把全局 fetch 换成按给定响应头应答的合成服务。
  const call = (headers: Record<string, string>, env: Record<string, string> = {}) => {
    const message = { id: "msg_0001", type: "message", role: "assistant", model: CLAUDE_MODELS.sonnet, content: [{ type: "text", text: "好" }], stop_reason: "end_turn", usage: { input_tokens: 3, output_tokens: 1 } };
    const batch = { id: "msgbatch_0001", type: "message_batch", created_at: "2027-01-01T00:00:00Z", processing_status: "in_progress" };
    const fetcher = vi.fn(async (url: unknown) => Response.json(String(url).includes("/batches") ? batch : message, { headers }));
    vi.stubGlobal("fetch", fetcher);
    const refused: string[] = [];
    const adapters = createAdapters({
      env: { ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_WORKSPACE_ID: "wrkspc_test0001", ...env },
      mode: "sandbox",
      mocks: {},
      onRefused: async (service: string, refusal: string) => void refused.push(`${service}:${refusal}`),
    } as unknown as AdapterOptions);
    return { api: adapters.claude, refused, fetcher };
  };

  it("一致才放行；别的工作区或没带这个头，结果不采用并停用 Claude", async () => {
    const good = call({ "anthropic-workspace-id": "wrkspc_test0001" });
    expect(await good.api.send(request(CLAUDE_MODELS.sonnet))).toMatchObject({ ok: true, output: "好" });
    expect(await good.api.createBatch([{ customId: "a", request: request(CLAUDE_MODELS.sonnet) }])).toMatchObject({ id: "msgbatch_0001" });
    expect(good.refused).toEqual([]);

    for (const headers of [{ "anthropic-workspace-id": "wrkspc_prod0001" }, {} as Record<string, string>]) {
      const wrong = call(headers);
      expect(await wrong.api.send(request(CLAUDE_MODELS.sonnet))).toMatchObject({ ok: false, errorKind: "auth_failed", stop: "workspace" });
      await expect(wrong.api.createBatch([{ customId: "a", request: request(CLAUDE_MODELS.sonnet) }])).rejects.toMatchObject({ errorKind: "auth_failed", stop: "workspace" });
      expect(wrong.refused).toEqual(["claude:workspace", "claude:workspace"]);
    }
  });

  it("没配工作区 ID 时不发请求", async () => {
    const unset = call({}, { ANTHROPIC_WORKSPACE_ID: "" });
    await expect(unset.api.send(request(CLAUDE_MODELS.sonnet))).rejects.toThrow("缺 ANTHROPIC_WORKSPACE_ID");
    expect(unset.fetcher).not.toHaveBeenCalled();
  });
});
