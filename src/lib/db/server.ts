// 应用运行时连接（web 角色），读 DATABASE_URL。
import "server-only";
import { createDatabase } from "./database.ts";

type Holder = { __arServerDb?: ReturnType<typeof createDatabase> };

export function serverDb(): ReturnType<typeof createDatabase> {
  const holder = globalThis as Holder;
  holder.__arServerDb ??= createDatabase("web");
  return holder.__arServerDb;
}
