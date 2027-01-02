// 夹具接口共用：读并校验请求体，把已知错误换成状态码（不带数据库错误原文）。
import "server-only";
import type { z } from "zod";
import { CleanupBusyError } from "./cleanup.ts";
import { RunClosedError } from "./runs.ts";
import { SeedError } from "./seed.ts";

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

export function fixtureError(error: unknown): Response {
  if (error instanceof RunClosedError) return Response.json({ error: "run_closed" }, { status: 409 });
  if (error instanceof CleanupBusyError) return Response.json({ error: "run_busy" }, { status: 409 });
  if (error instanceof SeedError) return Response.json({ error: "bad_seed", detail: error.message }, { status: 400 });
  const code = (error as { code?: string }).code;
  console.error("fixture request failed", code ?? (error instanceof Error ? error.message : "unknown"));
  return Response.json({ error: "internal", code: code ?? null }, { status: 500 });
}
