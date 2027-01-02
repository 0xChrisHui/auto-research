// 任务和请求的上下文（计划 3.4）。由 src/lib/runtime/context.ts 建。
import type { TaskContext } from "../batches/context.ts";
import type { Gates } from "../gates/capability.ts";
import type { EnvLike } from "../runtime/environment.ts";

export type HostKind = "server" | "local";

export type Context = TaskContext & {
  env: EnvLike;
  gates: Gates;
  /** 运行日志：只写简短、不含原文和密钥的内容。 */
  log(message: string): void;
};

export type Checkpoint = {
  get<T = unknown>(): Promise<T | null>;
  set(value: unknown): Promise<void>;
};

export type JobContext = Context & {
  host: HostKind;
  payload: unknown;
  /** 到点要保存检查点退出。 */
  deadline: Date;
  invocationId: string | null;
  checkpoint: Checkpoint;
};

/** 请求身份：维护者会话，或 /api/v1 的令牌和范围。 */
export type RequestIdentity =
  | { kind: "maintainer"; userId: string }
  | { kind: "token"; tokenId: string; scope: "read" | "write" | "ingest" };

export type RequestContext = Context & { identity: RequestIdentity };
