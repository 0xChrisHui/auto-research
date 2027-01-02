import "server-only";
// 后台任务连接（worker 角色），读 WORKER_DATABASE_URL。高权限连接只经这个文件。
import { createDatabase } from "./database.ts";

type Holder = { __arAdminDb?: ReturnType<typeof createDatabase> };

export function adminDb(): ReturnType<typeof createDatabase> {
  const holder = globalThis as Holder;
  holder.__arAdminDb ??= createDatabase("worker");
  return holder.__arAdminDb;
}
