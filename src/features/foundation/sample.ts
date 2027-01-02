// 样板来源和样板入库任务（计划 3.1 第 8 项）：证明"来源 → 入库 → 运行记录"这条链路通。
import type { JobContext } from "@/lib/contracts/context";
import type { JobResult } from "@/lib/contracts/registry";
import type { Candidate, SourceAdapter } from "@/lib/contracts/source-adapter";
import { guardedFetch } from "@/lib/net/guarded-fetch";
import { bodyText } from "@/lib/adapters/transport";

const CANDIDATES_URL = "https://sample.invalid/candidates";

export const sampleAdapter: SourceAdapter = {
  id: "sample",
  title: "样板",
  plan: () => [{ key: "sample", params: {} }],
  async fetch(_task, checkpoint, context) {
    const seen = new Set((checkpoint as { seen?: string[] } | null)?.seen ?? []);
    const response = await guardedFetch(context, CANDIDATES_URL);
    const body = JSON.parse(bodyText(response)) as { candidates?: Partial<Candidate & { url: string }>[] };
    const candidates: Candidate[] = [];
    const problems: string[] = [];
    for (const entry of body.candidates ?? []) {
      if (!entry.url) {
        problems.push("候选缺链接");
        continue;
      }
      if (seen.has(entry.url)) continue;
      seen.add(entry.url);
      candidates.push({ url: entry.url, title: entry.title ?? entry.url, snippet: entry.snippet ?? null, method: "sample:candidates" });
    }
    return { candidates, problems, nextCheckpoint: { seen: [...seen].slice(-200) } };
  },
};

export async function ingestSampleSource(context: JobContext): Promise<{ added: number; problems: string[] }> {
  const checkpoint = await context.checkpoint.get();
  const { candidates, problems = [], nextCheckpoint } = await sampleAdapter.fetch(sampleAdapter.plan(null as never)[0]!, checkpoint, context);
  let added = 0;
  await context.db.tx(async (t) => {
    for (const candidate of candidates) {
      const item = await t.insert(
        "items",
        {
          url: candidate.url,
          canonical_url: candidate.url,
          title: candidate.title,
          body: candidate.snippet,
          source_name: sampleAdapter.title,
          fixture_run: context.run,
        },
        "on conflict do nothing",
      );
      if (!item) continue;
      added += 1;
      await t.insert("item_origins", {
        item_id: item.id,
        adapter: sampleAdapter.id,
        source_name: sampleAdapter.title,
        method: candidate.method,
        url: candidate.url,
        fixture_run: context.run,
      });
    }
  });
  await context.checkpoint.set(nextCheckpoint);
  return { added, problems };
}

export async function runSampleIngest(context: JobContext): Promise<JobResult> {
  const { added, problems } = await ingestSampleSource(context);
  for (const problem of new Set(problems)) context.note(problem);
  return added > 0 ? { outcome: "done", reason: `新增 ${added}` } : { outcome: "nothing-to-do", reason: "没有新资料" };
}
