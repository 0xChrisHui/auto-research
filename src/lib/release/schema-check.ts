// 目标版本需要的表和列在库里都有，才算它需要的生产迁移已经成功（计划 1.16 第 4 条）。
// 清单取自由迁移生成的 src/lib/database.types.ts；查系统目录，不依赖本角色对每张表的权限。
import type { Tx } from "../db/types.ts";

/** 每张表的列名，从生成的类型文件里读 Row 部分。 */
export function requiredColumns(types: string): Map<string, string[]> {
  const tables = new Map<string, string[]>();
  for (const match of types.matchAll(/^ {6}"([a-z0-9_]+)": \{\n {8}Row: \{\n([\s\S]*?)\n {8}\};/gm)) {
    tables.set(match[1]!, [...match[2]!.matchAll(/^ {10}"([a-z0-9_]+)"\??:/gm)].map((column) => column[1]!));
  }
  return tables;
}

export async function missingColumns(t: Tx, required: ReadonlyMap<string, readonly string[]>): Promise<string[]> {
  const rows = await t.query<{ table: string; column: string }>(
    'select c.relname as "table", a.attname as "column" from pg_attribute a join pg_class c on c.oid = a.attrelid ' +
      "join pg_namespace n on n.oid = c.relnamespace where n.nspname = current_schema() and a.attnum > 0 and not a.attisdropped",
  );
  const present = new Set(rows.map((row) => `${row.table}.${row.column}`));
  return [...required].flatMap(([table, columns]) => columns.map((column) => `${table}.${column}`)).filter((name) => !present.has(name));
}
