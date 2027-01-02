// 表的行类型来自迁移工作流生成的 database.types.ts。
import type { Database as Generated } from "../database.types.ts";

export type Tables = Generated["business"]["Tables"];
export type TableName = keyof Tables;
export type Row<T extends TableName> = Tables[T]["Row"];
export type Insert<T extends TableName> = Tables[T]["Insert"];
export type Update<T extends TableName> = Tables[T]["Update"];

export type Values = Readonly<Record<string, unknown>>;

/** 一个事务里能做的事。SQL 里不带 schema 名；运行编号和槽位由事务开头设好。 */
export interface Tx {
  query<R = Record<string, unknown>>(text: string, values?: readonly unknown[]): Promise<R[]>;
  one<R = Record<string, unknown>>(text: string, values?: readonly unknown[]): Promise<R | null>;
  /** 返回受影响的行数。 */
  exec(text: string, values?: readonly unknown[]): Promise<number>;
  /** 按表结构插一行；json 列自动序列化。onConflict 是 "on conflict …" 子句；被跳过时返回 null。 */
  insert<T extends TableName>(table: T, values: Insert<T>, onConflict?: string): Promise<Row<T> | null>;
}

export interface Db {
  readonly role: "web" | "worker";
  /** run 是夹具运行编号；null 是真实数据。 */
  tx<R>(run: string | null, work: (tx: Tx) => Promise<R>): Promise<R>;
  /** 当前连接实际用的业务 schema（判断是不是 business_prod）。 */
  schema(): Promise<string>;
}
