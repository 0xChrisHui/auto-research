// 拿到的结构化输出在应用里按同一个结构再校验一遍，不合格丢弃（CC-09；AI 输出必须过格式校验）。
import { z } from "zod";
import type { JsonSchema } from "../adapters/claude/types.ts";

export const matchesSchema = (schema: JsonSchema, output: unknown): boolean =>
  output !== undefined && output !== null && z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0]).safeParse(output).success;

/** 一次调用送进命令行的正文上限，远小于它的 10MB 限制（CC-15）。 */
export const MAX_CALL_INPUT_BYTES = 1_000_000;

/** 按条数和正文总字节数分组；单条就超限的单独返回，不发送。 */
export function groupByBytes<T>(items: readonly T[], maxItems: number, textOf: (item: T) => string): { groups: T[][]; tooLong: T[] } {
  const groups: T[][] = [];
  const tooLong: T[] = [];
  let bytes = 0;
  for (const item of items) {
    const size = Buffer.byteLength(textOf(item), "utf8");
    if (size > MAX_CALL_INPUT_BYTES) {
      tooLong.push(item);
      continue;
    }
    const last = groups.at(-1);
    if (last && last.length < maxItems && bytes + size <= MAX_CALL_INPUT_BYTES) {
      last.push(item);
      bytes += size;
    } else {
      groups.push([item]);
      bytes = size;
    }
  }
  return { groups, tooLong };
}
