// Mock 的向量和重排按内容算：字面越接近分越高，检索类用例才有可验的结果。结果确定。
import { createHash } from "node:crypto";

export const VECTOR_DIMENSIONS = 1024;

/** 拉丁词整词，中文按单字加相邻两字。 */
export function terms(text: string): string[] {
  const out: string[] = [];
  for (const word of text.toLowerCase().match(/[a-z0-9]+|[㐀-鿿]+/g) ?? []) {
    if (/^[a-z0-9]+$/.test(word)) out.push(word);
    else {
      const chars = [...word];
      for (const [index, char] of chars.entries()) {
        out.push(char);
        const following = chars[index + 1];
        if (following) out.push(char + following);
      }
    }
  }
  return out;
}

export function mockEmbedding(text: string): number[] {
  const vector = new Array<number>(VECTOR_DIMENSIONS).fill(0);
  for (const term of terms(text)) {
    const digest = createHash("sha1").update(term).digest();
    const index = digest.readUInt16BE(0) % VECTOR_DIMENSIONS;
    vector[index] = (vector[index] ?? 0) + (digest[2]! & 1 ? 1 : -1) * (term.length > 1 ? 2 : 1);
  }
  const norm = Math.hypot(...vector);
  // 空文本也给一个单位向量，免得余弦距离算出 NaN。
  if (norm === 0) vector[0] = 1;
  else for (const [index, value] of vector.entries()) vector[index] = value / norm;
  return vector;
}

/** 查询里的词有多少出现在文档里（0～1）。 */
export function overlapScore(query: string, document: string): number {
  const wanted = new Set(terms(query));
  if (wanted.size === 0) return 0;
  const found = new Set(terms(document));
  let hits = 0;
  for (const term of wanted) if (found.has(term)) hits += 1;
  return hits / wanted.size;
}
