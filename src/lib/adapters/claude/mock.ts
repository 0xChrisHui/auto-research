// API 通道的 Mock：按夹具脚本应答（byItem、byModel、按顺序的 replies、default），没脚本就按输出结构造一个。
// 批次存在本运行里，下一次任务去收。只有真正调模型的两个操作记调用（messages.create、batches.create）。
import type { ClaudeReply, ClaudeScript } from "../../fixtures/mock-scripts.ts";
import type { MockStore } from "../mock/store.ts";
import type { BatchSummary, ClaudeApi, ClaudeRequest, ClaudeResult, JsonSchema } from "./types.ts";

export function exampleFromSchema(schema: JsonSchema | undefined): unknown {
  if (!schema) return "模拟回答";
  if (Array.isArray(schema.enum)) return schema.enum[0];
  switch (schema.type) {
    case "object": {
      const properties = (schema.properties ?? {}) as Record<string, JsonSchema>;
      return Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, exampleFromSchema(value)]));
    }
    case "array":
      return [];
    case "string":
      return "模拟";
    case "number":
    case "integer":
      return 0.5;
    case "boolean":
      return true;
    default:
      return null;
  }
}

type Scripts = Record<string, ClaudeScript> | undefined;

export async function scriptedReply(
  scripts: Scripts,
  store: MockStore,
  route: string,
  model: string,
  itemId: string | undefined,
): Promise<ClaudeReply | undefined> {
  const script = scripts?.[route];
  if (!script) return undefined;
  const byItem = itemId ? script.byItem?.[itemId] : undefined;
  if (byItem) return byItem;
  const byModel = script.byModel?.[model];
  if (byModel) return byModel;
  if (script.replies?.length) {
    const index = await store.next(`claude:${route}`);
    return script.replies[index] ?? script.default;
  }
  return script.default;
}

const ERRORS = { errored: "errored", timeout: "timeout", overloaded: "overloaded" } as const;

/** 一次带多条时，输出结构里 items 数组的单条结构。 */
export const itemSchema = (schema: JsonSchema | undefined): JsonSchema | undefined =>
  (schema?.properties as { items?: { items?: JsonSchema } } | undefined)?.items?.items;

export async function mockResult(scripts: Scripts, store: MockStore, request: ClaudeRequest): Promise<ClaudeResult> {
  const usage = (reply: ClaudeReply | undefined, output: unknown) => ({
    inputTokens: reply?.usage?.inputTokens ?? Math.ceil((request.system.length + request.input.length) / 2),
    outputTokens: reply?.usage?.outputTokens ?? Math.ceil(JSON.stringify(output ?? "").length / 2),
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 0,
  });
  const ok = (output: unknown, reply: ClaudeReply | undefined): ClaudeResult => ({
    ok: true,
    id: `msg_mock_${request.route}`,
    output,
    text: typeof output === "string" ? output : JSON.stringify(output),
    usage: usage(reply, output),
  });

  if (request.batched) {
    const items: unknown[] = [];
    for (const itemId of request.itemIds ?? []) {
      const reply = await scriptedReply(scripts, store, request.route, request.model, itemId);
      if (reply?.error || reply?.stop) continue;
      const output = reply?.output ?? exampleFromSchema(itemSchema(request.schema));
      items.push({ ...(output as Record<string, unknown>), id: itemId });
    }
    return ok({ items }, undefined);
  }

  const reply = await scriptedReply(scripts, store, request.route, request.model, request.itemIds?.[0]);
  if (reply?.error) return { ok: false, id: null, errorKind: ERRORS[reply.error], usage: null };
  if (reply?.stop) return { ok: false, id: "msg_mock", errorKind: reply.stop, usage: usage(reply, "") };
  return ok(reply?.output ?? exampleFromSchema(request.schema), reply);
}

type StoredBatch = { id: string; createdAt: string; requests: { customId: string; request: ClaudeRequest }[] };

export function claudeMock(options: { scripts: Scripts; store: MockStore; now: () => Date }): ClaudeApi {
  const { scripts, store, now } = options;
  const ids = async () => (await store.get<string[]>("mockBatches")) ?? [];
  const load = async (id: string): Promise<StoredBatch> => {
    const batch = await store.get<StoredBatch>(`mockBatch:${id}`);
    if (!batch) throw new Error(`Mock 里没有批次 ${id}`);
    return batch;
  };
  const summary = (batch: StoredBatch): BatchSummary => ({ id: batch.id, createdAt: batch.createdAt, total: batch.requests.length, ended: true });

  return {
    async send(request) {
      await store.record("call", {
        service: "claude",
        operation: "messages.create",
        backend: "api",
        route: request.route,
        model: request.model,
      });
      return mockResult(scripts, store, request);
    },
    async createBatch(requests) {
      const first = requests[0]!.request;
      await store.record("call", {
        service: "claude",
        operation: "batches.create",
        backend: "api",
        route: first.route,
        model: first.model,
        data: { count: requests.length },
      });
      const id = `msgbatch_mock_${(await store.next("batch")) + 1}`;
      const batch: StoredBatch = { id, createdAt: now().toISOString(), requests };
      await store.put(`mockBatch:${id}`, batch);
      await store.put("mockBatches", [...(await ids()), id]);
      return { id, createdAt: batch.createdAt };
    },
    async listBatches() {
      return Promise.all((await ids()).map(async (id) => summary(await load(id))));
    },
    async retrieveBatch(id) {
      return summary(await load(id));
    },
    async batchResults(id) {
      const batch = await load(id);
      const out = [];
      for (const { customId, request } of batch.requests) {
        out.push({ customId, result: await mockResult(scripts, store, request) });
      }
      return out;
    },
  };
}
