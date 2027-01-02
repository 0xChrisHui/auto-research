// 批次入口（W-11、计划第 5 节）：`batches` 表（含提交意图）的提交和收取。业务板块调 runClaudeTasks，
// 由它按路由表走订阅通道或 API 批次。
export { collectBatches as collectBatch, submitBatch } from "./batches.ts";
export type { TaskContext, TaskInput, TaskOptions } from "./context.ts";
export { runClaudeTasks, type RunClaudeTasks, type TaskResult } from "./tasks.ts";
