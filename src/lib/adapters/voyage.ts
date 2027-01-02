// Voyage 嵌入和重排（VO-01～VO-14）。直接调 REST：SDK 会按 key 前缀改路由。
import { z } from "zod";
import { VOYAGE_DEFAULT_BASE_URL, voyageConfigProblem } from "../env/check.ts";
import { AdapterError, count, jsonRequest, parse, secret, send, type AdapterDeps } from "./common.ts";

export const EMBED_MODEL = "voyage-4";
export const RERANK_MODEL = "rerank-3-lite";
export const EMBED_DIMENSIONS = 1024;

const EmbedResponse = z.object({
  data: z.array(z.object({ embedding: z.array(z.number()), index: z.number().int().nonnegative() })),
  usage: z.object({ total_tokens: z.unknown().optional() }).optional(),
});

const RerankResponse = z.object({
  data: z.array(z.object({ index: z.number().int().nonnegative(), relevance_score: z.number() })),
  usage: z.object({ total_tokens: z.unknown().optional() }).optional(),
});

export type Voyage = ReturnType<typeof voyage>;

export function voyage(deps: AdapterDeps) {
  const base = () => (deps.env.VOYAGE_BASE_URL || VOYAGE_DEFAULT_BASE_URL).replace(/\/+$/, "");
  const headers = (model: string) => {
    const key = secret(deps, "VOYAGE_API_KEY");
    const problem = deps.mode === "mock" ? null : voyageConfigProblem(base(), key);
    if (problem) throw new AdapterError("voyage", "auth", problem);
    return { authorization: `Bearer ${key}`, "X-Voyage-Model": model };
  };

  return {
    async embed(texts: readonly string[], inputType: "document" | "query") {
      const url = `${base()}/embeddings`;
      const body = { input: texts, model: EMBED_MODEL, input_type: inputType, output_dimension: EMBED_DIMENSIONS };
      const response = await send(deps, "voyage", jsonRequest(url, body, headers(EMBED_MODEL)), {
        operation: "embed",
        url,
        model: EMBED_MODEL,
      });
      const data = parse("voyage", response, EmbedResponse);
      const ordered = [...data.data].sort((a, b) => a.index - b.index);
      if (ordered.length !== texts.length || ordered.some((entry, index) => entry.index !== index)) {
        throw new AdapterError("voyage", "invalid", "返回的条数或序号不对");
      }
      if (ordered.some((entry) => entry.embedding.length !== EMBED_DIMENSIONS)) {
        throw new AdapterError("voyage", "invalid", "向量维数不对");
      }
      return { vectors: ordered.map((entry) => entry.embedding), totalTokens: count(data.usage?.total_tokens) };
    },

    async rerank(query: string, documents: readonly string[], topK = documents.length) {
      const url = `${base()}/rerank`;
      const body = { query, documents, model: RERANK_MODEL, top_k: topK };
      const response = await send(deps, "voyage", jsonRequest(url, body, headers(RERANK_MODEL)), {
        operation: "rerank",
        url,
        model: RERANK_MODEL,
      });
      const data = parse("voyage", response, RerankResponse);
      const indexes = data.data.map((entry) => entry.index);
      if (new Set(indexes).size !== indexes.length || indexes.some((index) => index >= documents.length)) {
        throw new AdapterError("voyage", "invalid", "重排序号重复或越界");
      }
      return {
        results: data.data.map((entry) => ({ index: entry.index, score: entry.relevance_score })),
        totalTokens: count(data.usage?.total_tokens),
      };
    },
  };
}
