// 地基登记的 API 和 MCP 工具（计划 3.1 第 8 项、3.4）：access 挂到 /api/v1；search、ask 由 library 替换。
// 出错时响应体只有 { error: 代码 }（access 锁定用例的约定）。
import { z } from "zod";
import type { RequestContext } from "@/lib/contracts/context";
import type { ApiRegistration, McpToolRegistration } from "@/lib/contracts/registry";
import { AddressNotAllowed } from "@/lib/net/address";
import { enqueueFetchRequest, IntakeRejected } from "@/lib/queue/enqueue";
import { LocalReport, reportLocalStatus } from "@/lib/reports/local";
import { keywordSearch, latestItem, type SearchHit } from "@/lib/search/keyword";

const refuse = (status: number, error: string) => Response.json({ error }, { status });

async function body<T>(request: Request, shape: z.ZodType<T>): Promise<T | null> {
  try {
    const parsed = shape.safeParse(await request.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const Ingest = z.strictObject({
  kind: z.enum(["text", "link", "file"]),
  text: z.string().max(200_000).optional(),
  url: z.string().max(4_000).optional(),
  uploadId: z.uuid().optional(),
  title: z.string().max(300).optional(),
  sourceName: z.string().max(100).optional(),
  private: z.boolean().optional(),
  topicId: z.uuid().optional(),
});

async function ingest(context: RequestContext, request: Request): Promise<Response> {
  const input = await body(request, Ingest);
  if (!input) return refuse(400, "bad_request");
  try {
    const result = await enqueueFetchRequest(context, input);
    return Response.json({ id: result.id, created: result.created, status: result.status }, { status: 202 });
  } catch (error) {
    if (error instanceof AddressNotAllowed) return refuse(422, "address_not_allowed");
    if (error instanceof IntakeRejected) return refuse(422, "bad_request");
    throw error;
  }
}

async function localReport(context: RequestContext, request: Request): Promise<Response> {
  const input = await body(request, LocalReport);
  if (!input) return refuse(400, "bad_request");
  await reportLocalStatus(context, input);
  return Response.json({ ok: true }, { status: 202 });
}

const SearchInput = z.object({
  query: z.string().trim().min(1).max(500),
  topicId: z.uuid().optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

async function search(context: RequestContext, input: z.infer<typeof SearchInput>): Promise<{ results: SearchHit[] }> {
  return { results: await context.db.tx((t) => keywordSearch(t, input.query, input)) };
}

const AskInput = z.object({ question: z.string().trim().min(1).max(2_000), topicId: z.uuid().optional() });

export type Answer = {
  answer: string | null;
  citations: { n: number; itemId: string; url: string; quote: string }[];
  refused: boolean;
};

/** 占位回答：固定的一句话加一条库里的出处，形状和正式的一样；库里什么都没有就拒答。 */
async function ask(context: RequestContext, input: z.infer<typeof AskInput>): Promise<Answer> {
  const source = await context.db.tx(async (t) => (await keywordSearch(t, input.question, { topicId: input.topicId, limit: 1 }))[0] ?? latestItem(t));
  if (!source) return { answer: null, citations: [], refused: true };
  return {
    answer: "占位回答：问答功能还没接上，下面是库里的一条资料 [1]。",
    citations: [{ n: 1, itemId: source.itemId, url: source.url, quote: source.snippet.slice(0, 80) || source.title }],
    refused: false,
  };
}

const searchRoute = async (context: RequestContext, request: Request): Promise<Response> => {
  const params = new URL(request.url).searchParams;
  const parsed = SearchInput.safeParse({
    query: params.get("q") ?? "",
    topicId: params.get("topicId") ?? undefined,
    limit: params.has("limit") ? Number(params.get("limit")) : undefined,
  });
  return parsed.success ? Response.json(await search(context, parsed.data)) : refuse(400, "bad_request");
};

const askRoute = async (context: RequestContext, request: Request): Promise<Response> => {
  const input = await body(request, AskInput);
  return input ? Response.json(await ask(context, input)) : refuse(400, "bad_request");
};

export const api: ApiRegistration[] = [
  { name: "ingest", method: "POST", path: "/ingest", scope: "ingest", placeholder: true, handle: ingest },
  { name: "local-report", method: "POST", path: "/local/report", scope: "ingest", placeholder: true, handle: localReport },
  { name: "search", method: "GET", path: "/search", scope: "read", placeholder: true, handle: searchRoute },
  { name: "ask", method: "POST", path: "/ask", scope: "read", placeholder: true, handle: askRoute },
];

export const mcpTools: McpToolRegistration[] = [
  {
    name: "search",
    description: "按关键词检索资料库",
    scope: "read",
    placeholder: true,
    inputSchema: SearchInput,
    call: (context, input) => search(context, SearchInput.parse(input)),
  },
  {
    name: "ask",
    description: "对资料库提问，回答带出处",
    scope: "read",
    placeholder: true,
    inputSchema: AskInput,
    call: (context, input) => ask(context, AskInput.parse(input)),
  },
];
