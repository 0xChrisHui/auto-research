// 没有夹具规则时的默认应答：按主机分，形状照各家接口（样例见 adapters/samples/）。
import { createHash } from "node:crypto";
import { jsonResponse, textResponse, type HttpRequest, type HttpResponse } from "../transport.ts";
import { mockEmbedding, overlapScore } from "./text.ts";

const short = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 10);

function requestJson(request: HttpRequest): Record<string, unknown> {
  try {
    const text = typeof request.body === "string" ? request.body : new TextDecoder().decode(request.body);
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const usage = (texts: string[]) => ({ total_tokens: texts.reduce((sum, text) => sum + Math.ceil(text.length / 2), 0) });

function voyage(url: URL, request: HttpRequest): HttpResponse {
  const body = requestJson(request);
  if (url.pathname.endsWith("/rerank")) {
    const documents = (body.documents as string[] | undefined) ?? [];
    const query = String(body.query ?? "");
    const data = documents
      .map((document, index) => ({ index, relevance_score: overlapScore(query, document) }))
      .sort((a, b) => b.relevance_score - a.relevance_score || a.index - b.index)
      .slice(0, (body.top_k as number | undefined) ?? documents.length);
    return jsonResponse({ object: "list", data, model: body.model, usage: usage([query, ...documents]) });
  }
  const input = ([] as string[]).concat((body.input as string[] | string | undefined) ?? []);
  return jsonResponse({
    object: "list",
    data: input.map((text, index) => ({ object: "embedding", embedding: mockEmbedding(text), index })),
    model: body.model,
    usage: usage(input),
  });
}

export function defaultResponse(request: HttpRequest): HttpResponse {
  const url = new URL(request.url);
  const host = url.hostname;

  if (host === "api.voyageai.com" || host.endsWith("ai.mongodb.com")) return voyage(url, request);

  if (host === "api.exa.ai") {
    const query = String(requestJson(request).query ?? "");
    return jsonResponse({
      requestId: `mock-${short(query)}`,
      results: [{ title: `模拟搜索结果：${query}`, url: `https://example.com/exa/${short(query)}`, id: short(query) }],
      costDollars: { total: 0.005 },
    });
  }

  if (host === "api.search.brave.com") {
    const query = url.searchParams.get("q") ?? "";
    return jsonResponse({
      type: "search",
      query: { original: query, more_results_available: false },
      web: { type: "search", results: [{ title: `模拟网页结果：${query}`, url: `https://example.com/brave/${short(query)}` }] },
    });
  }

  if (host === "r.jina.ai") {
    const target = request.url.slice(request.url.indexOf("r.jina.ai/") + "r.jina.ai/".length);
    return jsonResponse({
      code: 200,
      status: 20000,
      data: { url: target, title: "模拟网页", content: `这是 Jina 模拟抽取的正文，来自 ${target}。`, usage: { tokens: 40 } },
    });
  }

  if (host === "api.x.ai" || host === "api.grok.com") {
    return jsonResponse({
      id: "resp_mock",
      status: "completed",
      output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "模拟检索结果", annotations: [] }] }],
      usage: {
        input_tokens: 100,
        output_tokens: 20,
        cost_in_usd_ticks: 1_000_000,
        server_side_tool_usage_details: { x_search_calls: 1, x_posts_fetched: 0, x_users_fetched: 0 },
      },
    });
  }

  if (host === "generativelanguage.googleapis.com") {
    if (url.pathname.endsWith(":countTokens")) return jsonResponse({ totalTokens: 1050 });
    return jsonResponse({
      candidates: [{ content: { role: "model", parts: [{ text: "模拟视频摘要" }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 50, totalTokenCount: 1050 },
    });
  }

  if (host === "api.openalex.org") return jsonResponse({ meta: { count: 1, per_page: 1, cost_usd: 0.0001 }, results: [{ id: "https://openalex.org/W0000000001" }] });

  if (host === "api.resend.com") return jsonResponse({ id: `mock-mail-${short(String(requestJson(request).subject ?? ""))}` });

  if (host === "api.meta.ai") {
    return jsonResponse({
      id: "chatcmpl-mock",
      model: requestJson(request).model,
      choices: [{ index: 0, message: { role: "assistant", content: "模拟回答" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });
  }

  if (host === "sample.invalid" && url.pathname === "/candidates") {
    return jsonResponse({
      candidates: [{ title: "样板资料", url: "https://sample.invalid/items/1", snippet: "样板来源给出的一条合成资料。" }],
    });
  }

  // 其余网页：一页确定的合成 HTML。
  const page = `${url.origin}${url.pathname}`.replace(/[<>&"]/g, "");
  return textResponse(
    `<!doctype html><html lang="zh"><head><title>模拟页面</title></head><body><article><h1>模拟页面</h1>` +
      `<p>这是模拟网页的正文，地址 ${page}。内容固定，只用于离线验收。</p></article></body></html>`,
    200,
    { "content-type": "text/html; charset=utf-8" },
  );
}
