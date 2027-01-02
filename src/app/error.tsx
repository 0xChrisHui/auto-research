"use client";

import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <section aria-labelledby="error-title" className="flex flex-col items-start gap-3">
      <h1 id="error-title" className="text-2xl font-semibold">
        出错了
      </h1>
      <p className="text-sm text-muted-foreground">这一页暂时打不开，别的页面不受影响。稍后再试。</p>
      <Button variant="outline" onClick={reset}>
        重试
      </Button>
    </section>
  );
}
