// 接口共用：读并按结构校验请求体。错误只回字段路径和校验说明，不回原文。
import type { z } from "zod";
import { OUTAGE_TEXT, outageFromDatabase } from "./db/outage.ts";

export async function readBody<T>(request: Request, shape: z.ZodType<T>): Promise<T | Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: "bad_json" }, { status: 400 });
  }
  const parsed = shape.safeParse(raw);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  return Response.json({ error: "bad_request", detail: `${issue?.path.join(".") ?? ""}：${issue?.message ?? ""}` }, { status: 400 });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: string): boolean => UUID.test(value);

/** 写操作撞上数据库额度用完或连不上时回一句明话（计划 1.9：暂时只读 / 数据库暂时连不上）；别的错误照常抛出。 */
export function databaseNotice<A extends unknown[]>(handler: (...args: A) => Promise<Response>): (...args: A) => Promise<Response> {
  return async (...args) => {
    try {
      return await handler(...args);
    } catch (error) {
      const kind = outageFromDatabase(error);
      if (!kind) throw error;
      return Response.json({ error: OUTAGE_TEXT[kind], message: OUTAGE_TEXT[kind] }, { status: 503 });
    }
  };
}
