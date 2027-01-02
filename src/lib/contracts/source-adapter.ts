// 来源适配器（计划 3.4）。适配器不直接写库，检查点由 collect 保存。
import type { EffectiveStrategy } from "../strategy/effective.ts";
import type { Context } from "./context.ts";

export type SourceTask = {
  /** 同一来源内稳定：用来存检查点（source:<来源 ID>:<游标>）。 */
  key: string;
  params: Record<string, unknown>;
};

export type Candidate = {
  /** 规范化链接；缺链接的候选不收，记一条原因。 */
  url: string;
  title: string;
  author?: string | null;
  publishedAt?: string | null;
  snippet?: string | null;
  /** 找到它的打法。 */
  method: string;
  private?: boolean;
};

export type FetchResult = {
  candidates: Candidate[];
  nextCheckpoint: unknown;
  /** 被丢掉的候选和原因（例如缺链接）。 */
  problems?: string[];
};

export type SourceAdapter = {
  id: string;
  /** 候选来源名，写进资料的 source_name。 */
  title: string;
  plan(strategy: EffectiveStrategy): SourceTask[];
  fetch(task: SourceTask, checkpoint: unknown, context: Context): Promise<FetchResult>;
};
