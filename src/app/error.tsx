"use client";

import { Button } from "@/components/ui/button";
import { OUTAGE_DIGEST, OUTAGE_TEXT } from "@/lib/db/outage";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // 服务端只把记号传过来：数据库读不了时说清楚（计划 1.9），别的错误不展开。
  const database = error.digest === OUTAGE_DIGEST;
  return (
    <section aria-labelledby="error-title" className="flex flex-col items-start gap-3">
      <h1 id="error-title" className="text-2xl font-semibold">
        {database ? OUTAGE_TEXT.unreachable : "出错了"}
      </h1>
      <p className="text-sm text-muted-foreground">
        {database ? "数据库额度用完或连不上。恢复以后这一页照常打开，稍后再试。" : "这一页暂时打不开，别的页面不受影响。稍后再试。"}
      </p>
      <Button variant="outline" onClick={reset}>
        重试
      </Button>
    </section>
  );
}
