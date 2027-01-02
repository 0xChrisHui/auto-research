// 把一个连接和运行编号绑成"只在这个运行里开事务"的句柄（页面和接口用）。
import type { Db, Tx } from "./types.ts";

export const scoped = (db: Db, run: string | null) => ({ run, db: { tx: <T>(work: (tx: Tx) => Promise<T>) => db.tx(run, work) } });
