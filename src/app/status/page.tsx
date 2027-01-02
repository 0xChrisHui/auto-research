import type { Metadata } from "next";
import { requireMaintainerPage } from "@/lib/auth/guard";

export const metadata: Metadata = { title: "状态" };

export default async function StatusPage() {
  await requireMaintainerPage();
  return (
    <>
      <h1 className="font-heading text-2xl font-semibold">状态</h1>
      <section aria-labelledby="plan-title" className="flex flex-col gap-2">
        <h2 id="plan-title" className="font-heading text-lg font-semibold">
          采集计划
        </h2>
        <p className="text-sm text-muted-foreground">还没有课题。</p>
      </section>
      <section aria-labelledby="capability-title" className="flex flex-col gap-2">
        <h2 id="capability-title" className="font-heading text-lg font-semibold">
          能力开关
        </h2>
      </section>
      <section aria-labelledby="alerts-title" className="flex flex-col gap-2">
        <h2 id="alerts-title" className="font-heading text-lg font-semibold">
          最近提醒
        </h2>
        <p className="text-sm text-muted-foreground">还没有提醒。</p>
      </section>
    </>
  );
}
