// 最小真实链路样板（计划 3.1 第 15 项）：投喂链接、上传截图、入库后能搜到。只在预览和本机可见。
import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireMaintainerPage } from "@/lib/auth/guard";
import { serverDb } from "@/lib/db/server";
import { debugOpen } from "@/lib/runtime/environment";
import { keywordSearch } from "@/lib/search/keyword";
import { SampleForms } from "./sample-forms";

export const metadata: Metadata = { title: "样板" };
export const dynamic = "force-dynamic";

export default async function SamplePage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  if (!debugOpen(process.env)) notFound();
  const me = await requireMaintainerPage({ anonymous: "unauthorized" });
  const raw = (await searchParams).q;
  const query = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
  const { image, results } = await serverDb().tx(me.run, async (tx) => ({
    image: await tx.one<{ id: string; filename: string }>(
      "select id, filename from uploads where status = 'complete' and content_type like 'image/%' order by completed_at desc limit 1",
    ),
    results: query ? await keywordSearch(tx, query) : [],
  }));

  return (
    <>
      <h1 className="font-heading text-2xl font-semibold">样板</h1>
      <SampleForms />
      <section aria-labelledby="latest-title" className="flex flex-col gap-2">
        <h2 id="latest-title" className="font-heading text-lg font-semibold">
          最近上传
        </h2>
        {image ? (
          <>
            <Image src={`/api/uploads/${image.id}`} alt="样板截图" width={320} height={320} unoptimized loading="eager" className="h-auto w-full max-w-xs" />
            <p className="text-sm text-muted-foreground break-all">{image.filename}</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">还没有截图。</p>
        )}
      </section>
      <section aria-labelledby="search-title" className="flex flex-col gap-2">
        <h2 id="search-title" className="font-heading text-lg font-semibold">
          检索
        </h2>
        <form className="flex flex-col gap-2 sm:flex-row sm:items-end" action="/debug/sample" method="get">
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="sample-query">检索样板</Label>
            <Input id="sample-query" type="search" name="q" defaultValue={query} />
          </div>
          <Button type="submit" variant="outline">
            搜索样板
          </Button>
        </form>
        {query && results.length === 0 && <p className="text-sm text-muted-foreground">没有找到。</p>}
        <ul className="flex flex-col gap-2">
          {results.map((result) => (
            <li key={result.itemId} className="rounded-md border border-border p-3 text-sm">
              <p className="font-medium break-all">{result.title}</p>
              {result.url && (
                <a href={result.url} className="text-primary underline break-all" rel="noreferrer">
                  {result.url}
                </a>
              )}
              {result.snippet && <p className="text-muted-foreground">{result.snippet}</p>}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
