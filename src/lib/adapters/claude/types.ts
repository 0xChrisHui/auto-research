// Claude 两条通道共用的请求和结果形状（计划 1.17、3.1 第 7 项）。
import type { ClaudeEffort, ClaudeRouteName } from "../../contracts/claude-routes.ts";

export type JsonSchema = Record<string, unknown>;

export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
};

export type ClaudeRequest = {
  route: ClaudeRouteName;
  model: string;
  effort: ClaudeEffort;
  system: string;
  input: string;
  schema?: JsonSchema;
  maxTokens: number;
  /** 本次调用覆盖的资料编号：Mock 按它取脚本，不发给对方。 */
  itemIds?: string[];
  /** 一次带多条：输出是 {items:[{id, …}]}。 */
  batched?: boolean;
};

export type ClaudeErrorKind =
  | "refusal"
  | "max_tokens"
  | "invalid_output"
  | "errored"
  | "overloaded"
  | "rate_limited"
  | "timeout"
  | "auth_failed"
  | "billing"
  | "invalid_request"
  | "other";

/** 拒绝之后停到什么时候：下个自然月、下个计费周期；workspace 是密钥不属于本环境的工作区，停到人工恢复。 */
export type ClaudeStop = "month" | "cycle" | "workspace";

export type ClaudeResult =
  | { ok: true; id: string | null; output: unknown; text: string; usage: Usage | null }
  | { ok: false; id: string | null; errorKind: ClaudeErrorKind; usage: Usage | null; retryAfterSeconds?: number; stop?: ClaudeStop };

/** 提交批次时对方明确拒绝（4xx），或批次建到了别的工作区：本环境里没有这个批次。其他错误结果不明，按意图找回。 */
export class ClaudeRejected extends Error {
  readonly errorKind: ClaudeErrorKind;
  readonly stop: ClaudeStop | undefined;
  constructor(errorKind: ClaudeErrorKind, stop?: ClaudeStop) {
    super(`Claude 拒绝了请求：${errorKind}`);
    this.errorKind = errorKind;
    this.stop = stop;
  }
}

export type BatchSummary = { id: string; createdAt: string; total: number; ended: boolean };

export type ClaudeApi = {
  send(request: ClaudeRequest): Promise<ClaudeResult>;
  createBatch(requests: { customId: string; request: ClaudeRequest }[]): Promise<{ id: string; createdAt: string }>;
  listBatches(): Promise<BatchSummary[]>;
  retrieveBatch(id: string): Promise<BatchSummary>;
  batchResults(id: string): Promise<{ customId: string; result: ClaudeResult }[]>;
};
