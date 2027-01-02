import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <section aria-labelledby="not-found-title" className="flex flex-col items-start gap-3">
      <h1 id="not-found-title" className="text-2xl font-semibold">
        没有这个页面
      </h1>
      <p className="text-sm text-muted-foreground">这个地址不存在，或者对应的功能还没交付。</p>
      <Button asChild variant="outline">
        <Link href="/">回到首页</Link>
      </Button>
    </section>
  );
}
