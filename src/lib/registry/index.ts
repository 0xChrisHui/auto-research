// 收集各板块的登记（W-03、W-06）。名字重复启动失败并报两个来源；地基占位被板块的同名项替换。
import { registration as access } from "@/features/access/jobs";
import { registration as assess } from "@/features/assess/jobs";
import { registration as collect } from "@/features/collect/jobs";
import { registration as feeds } from "@/features/feeds/jobs";
import { registration as foundation } from "@/features/foundation/jobs";
import { registration as kit } from "@/features/kit/jobs";
import { registration as lab } from "@/features/lab/jobs";
import { registration as library } from "@/features/library/jobs";
import { registration as memberSites } from "@/features/member-sites/jobs";
import { registration as notes } from "@/features/notes/jobs";
import { registration as radar } from "@/features/radar/jobs";
import { registration as sources } from "@/features/sources/jobs";
import { registration as strategy } from "@/features/strategy/jobs";
import { registration as topics } from "@/features/topics/jobs";
import type { ModuleRegistration } from "@/lib/contracts/registry";

export const CATEGORIES = ["jobs", "sourceAdapters", "api", "mcpTools", "cliCommands", "capabilities", "queues", "fixtures"] as const;
export type Category = (typeof CATEGORIES)[number];

type EntryOf<C extends Category> = NonNullable<ModuleRegistration[C]>[number];
export type Registered<C extends Category> = EntryOf<C> & { module: string };

export type Registry = { [C in Category]: Registered<C>[] };

export const MODULES: readonly (readonly [string, ModuleRegistration])[] = [
  ["foundation", foundation],
  ["topics", topics],
  ["collect", collect],
  ["sources", sources],
  ["feeds", feeds],
  ["member-sites", memberSites],
  ["assess", assess],
  ["library", library],
  ["access", access],
  ["radar", radar],
  ["notes", notes],
  ["strategy", strategy],
  ["lab", lab],
  ["kit", kit],
];

const nameOf = (category: Category, entry: object): string =>
  category === "sourceAdapters" ? (entry as { id: string }).id : (entry as { name: string }).name;

const isPlaceholder = (entry: object): boolean => (entry as { placeholder?: boolean }).placeholder === true;

export function collectRegistry(modules: readonly (readonly [string, ModuleRegistration])[] = MODULES): Registry {
  const registry = Object.fromEntries(CATEGORIES.map((category) => [category, []])) as unknown as Registry;
  for (const category of CATEGORIES) {
    const byName = new Map<string, Registered<Category>>();
    for (const [module, registration] of modules) {
      for (const entry of registration[category] ?? []) {
        const name = nameOf(category, entry);
        const existing = byName.get(name);
        if (existing && !isPlaceholder(existing) && !isPlaceholder(entry)) {
          throw new Error(`登记重名：${category} 的 ${name} 同时来自 ${existing.module} 和 ${module}`);
        }
        // 占位让位给真实现；两个占位留先来的。
        if (existing && isPlaceholder(entry)) continue;
        byName.set(name, { ...entry, module } as Registered<Category>);
      }
    }
    (registry[category] as Registered<Category>[]) = [...byName.values()];
  }
  return registry;
}

let cached: Registry | null = null;
export const registry = (): Registry => (cached ??= collectRegistry());

export const findJob = (name: string) => registry().jobs.find((job) => job.name === name) ?? null;

/** 夹具 inspect what=registry 的形状（见 e2e/support/fixtures.ts）。 */
export function registryView(source: Registry = registry()) {
  const flag = (entry: object) => (isPlaceholder(entry) ? { placeholder: true } : {});
  return {
    jobs: source.jobs.map((job) => ({ name: job.name, module: job.module, host: job.host, manual: job.manual, ...flag(job) })),
    sourceAdapters: source.sourceAdapters.map((entry) => ({ name: entry.id, module: entry.module, ...flag(entry) })),
    api: source.api.map((entry) => ({
      name: entry.name,
      module: entry.module,
      method: entry.method,
      path: `/api/v1${entry.path}`,
      scope: entry.scope,
      ...flag(entry),
    })),
    mcpTools: source.mcpTools.map((entry) => ({ name: entry.name, module: entry.module, ...flag(entry) })),
    cliCommands: source.cliCommands.map((entry) => ({ name: entry.name, module: entry.module })),
    capabilities: source.capabilities.map((entry) => ({ name: entry.name, module: entry.module })),
    queues: source.queues.map((entry) => ({ name: entry.name, module: entry.module, consumer: entry.consumer, ...flag(entry) })),
    fixtures: source.fixtures.map((entry) => ({ name: entry.name, module: entry.module })),
  };
}
