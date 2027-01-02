// 八类登记（W-03、W-06、计划 3.4）。每个板块在 src/features/<板块ID>/jobs.ts 导出一份 registration。
import type { z } from "zod";
import type { SeedTable } from "../db/tables.ts";
import type { TableCleaner } from "../fixtures/cleanup.ts";
import type { TableSeeder } from "../fixtures/seed.ts";
import type { Context, HostKind, JobContext, RequestContext } from "./context.ts";
import type { SourceAdapter } from "./source-adapter.ts";

export type JobResult = {
  outcome: "done" | "nothing-to-do";
  reason?: string;
  /** 因为预算或通道停用而跳过：运行记录记"跳过"。 */
  skipped?: boolean;
};

export type ManualMode = "allowed" | "local-only" | "sandbox-only" | "disabled";

export type JobDefinition = {
  /** "<板块ID>.<任务>" */
  name: string;
  host: HostKind;
  /** 运行器按这个频率跑；不写只在被点名时跑。 */
  everyMinutes?: number;
  /** 单次最多花多少（微美元）。 */
  costCapMicro?: number;
  timeoutMs?: number;
  manual?: ManualMode;
  /** false：同一运行里允许并行（只给探针）。 */
  exclusive?: boolean;
  /** 失败时发提醒。 */
  alertOnFailure?: boolean;
  /** 不碰数据库和外部服务（例如从模板生成本地文件）：命令行没有连接串也能跑。 */
  offline?: boolean;
  placeholder?: boolean;
  run(context: JobContext): Promise<JobResult>;
};

export type TokenScope = "read" | "write" | "ingest";

export type ApiRegistration = {
  name: string;
  method: "GET" | "POST";
  /** 挂在 /api/v1 下的路径，例如 "/search"。 */
  path: string;
  scope: TokenScope;
  placeholder?: boolean;
  handle(context: RequestContext, request: Request): Promise<Response>;
};

export type McpToolRegistration = {
  name: string;
  description: string;
  scope: TokenScope;
  inputSchema: z.ZodObject;
  placeholder?: boolean;
  call(context: RequestContext, input: unknown): Promise<unknown>;
};

export type CliCommandRegistration = {
  name: string;
  summary: string;
  run(args: string[], io: { out(line: string): void; err(line: string): void }): Promise<number>;
};

export type CapabilityState = "ok" | "mock" | "unconfigured" | "disabled" | "paused";

export type CapabilityRegistration = {
  name: string;
  title: string;
  status(context: Context): Promise<{ state: CapabilityState; detail?: string }>;
};

export type QueueRegistration = {
  /** 例如 "fetch_requests:link"。 */
  name: string;
  /** 消费它的任务名。 */
  consumer: string;
  placeholder?: boolean;
};

export type FixtureRegistration = {
  name: string;
  seeders?: Partial<Record<SeedTable | (string & {}), TableSeeder>>;
  /** 清理顺序（先删子表）。 */
  cleaners?: TableCleaner[];
};

export type ModuleRegistration = {
  jobs?: JobDefinition[];
  sourceAdapters?: (SourceAdapter & { placeholder?: boolean })[];
  api?: ApiRegistration[];
  mcpTools?: McpToolRegistration[];
  cliCommands?: CliCommandRegistration[];
  capabilities?: CapabilityRegistration[];
  queues?: QueueRegistration[];
  fixtures?: FixtureRegistration[];
};
