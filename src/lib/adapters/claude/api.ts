// API 通道（sandbox、live）：官方 SDK，不自己重试（重试只在任务层，计划 1.17）。
import Anthropic from "@anthropic-ai/sdk";
import { CLAUDE_MODELS } from "../../contracts/claude-routes.ts";
import type { EnvLike } from "../../runtime/environment.ts";
import { AdapterError } from "../common.ts";
import { classifyFailure, parseMessage, workspaceMatches } from "./parse.ts";
import { ClaudeRejected, type BatchSummary, type ClaudeApi, type ClaudeRequest, type ClaudeResult } from "./types.ts";

export function requestParams(request: ClaudeRequest): Anthropic.MessageCreateParamsNonStreaming {
  // Haiku 不带 thinking 和 effort；Sonnet、Opus 显式写 effort（CL-17）。采样参数一律不发。
  const thinking = request.model !== CLAUDE_MODELS.haiku;
  const format = request.schema ? { format: { type: "json_schema" as const, schema: request.schema } } : {};
  return {
    model: request.model,
    max_tokens: request.maxTokens,
    system: request.system,
    messages: [{ role: "user", content: request.input }],
    ...(thinking ? { thinking: { type: "adaptive" as const } } : {}),
    output_config: { ...(thinking ? { effort: request.effort } : {}), ...format },
  };
}

const classify = (error: InstanceType<typeof Anthropic.APIError>) =>
  classifyFailure({ status: error.status, type: error.type, errorCode: error.errorCode, message: error.message });

function failure(error: unknown): ClaudeResult {
  if (error instanceof Anthropic.APIConnectionTimeoutError) return { ok: false, id: null, errorKind: "timeout", usage: null };
  if (error instanceof Anthropic.APIError) {
    const retryAfter = Number(error.headers?.get("retry-after"));
    return {
      ok: false,
      id: null,
      ...classify(error),
      usage: null,
      ...(Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfterSeconds: retryAfter } : {}),
    };
  }
  return { ok: false, id: null, errorKind: "other", usage: null };
}

function summary(batch: Anthropic.Messages.MessageBatch): BatchSummary {
  const counts = batch.request_counts;
  return {
    id: batch.id,
    createdAt: batch.created_at,
    total: counts.processing + counts.succeeded + counts.errored + counts.canceled + counts.expired,
    ended: batch.processing_status === "ended",
  };
}

function batchResult(result: Anthropic.Messages.MessageBatchResult): ClaudeResult {
  if (result.type === "succeeded") return parseMessage(result.message, true);
  if (result.type !== "errored") return { ok: false, id: null, errorKind: result.type === "expired" ? "timeout" : "errored", usage: null };
  const detail = result.error.error as { type?: string; message?: string; details?: { error_code?: string } };
  const failed = classifyFailure({ type: detail.type, errorCode: detail.details?.error_code, message: detail.message ?? "" });
  return { ok: false, id: null, usage: null, ...failed };
}

export function claudeApi(env: EnvLike): ClaudeApi {
  let cached: Anthropic | null = null;
  const workspace = (env.ANTHROPIC_WORKSPACE_ID ?? "").trim();
  const client = () => {
    const apiKey = (env.ANTHROPIC_API_KEY ?? "").trim();
    if (apiKey === "") throw new AdapterError("claude", "auth", "缺 ANTHROPIC_API_KEY");
    if (workspace === "") throw new AdapterError("claude", "auth", "缺 ANTHROPIC_WORKSPACE_ID");
    cached ??= new Anthropic({ apiKey, authToken: null, maxRetries: 0, timeout: 600_000 });
    return cached;
  };
  // CL-01、VC-01：花钱的两种请求都核对响应头里的工作区，对不上不按“能调通”放行。
  const ours = (response: Response) => workspaceMatches(Object.fromEntries(response.headers), workspace);

  return {
    async send(request) {
      try {
        const { data, response } = await client().messages.create(requestParams(request)).withResponse();
        const result = parseMessage(data, Boolean(request.schema));
        if (ours(response)) return result;
        return { ok: false, id: result.id, errorKind: "auth_failed", stop: "workspace", usage: result.usage };
      } catch (error) {
        if (error instanceof AdapterError) throw error;
        return failure(error);
      }
    },
    async createBatch(requests) {
      try {
        const { data: batch, response } = await client()
          .messages.batches.create({
            requests: requests.map(({ customId, request }) => ({ custom_id: customId, params: requestParams(request) })),
          })
          .withResponse();
        if (!ours(response)) throw new ClaudeRejected("auth_failed", "workspace");
        return { id: batch.id, createdAt: batch.created_at };
      } catch (error) {
        const status = error instanceof Anthropic.APIError ? error.status : undefined;
        if (!(error instanceof Anthropic.APIError) || status === undefined || status >= 500) throw error;
        const { errorKind, stop } = classify(error);
        throw new ClaudeRejected(errorKind, stop);
      }
    },
    async listBatches() {
      const page = await client().messages.batches.list({ limit: 100 });
      return page.data.map(summary);
    },
    async retrieveBatch(id) {
      return summary(await client().messages.batches.retrieve(id));
    },
    async batchResults(id) {
      const out: { customId: string; result: ClaudeResult }[] = [];
      for await (const entry of await client().messages.batches.results(id)) {
        out.push({ customId: entry.custom_id, result: batchResult(entry.result) });
      }
      return out;
    },
  };
}
