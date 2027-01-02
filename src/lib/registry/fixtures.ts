// 各板块经 fixtures 登记的种入函数和清理顺序。
import type { TableCleaner } from "../fixtures/cleanup.ts";
import type { TableSeeder } from "../fixtures/seed.ts";
import { registry } from "./index.ts";

export function boardSeeders(): Map<string, TableSeeder> {
  return new Map(
    registry().fixtures.flatMap((entry) => Object.entries(entry.seeders ?? {}).filter((pair): pair is [string, TableSeeder] => Boolean(pair[1]))),
  );
}

export const boardCleaners = (): TableCleaner[] => registry().fixtures.flatMap((entry) => entry.cleaners ?? []);
