// 拒绝页的内容：陌生账号（403）和未登录（401）。各工作台页的 forbidden.tsx、unauthorized.tsx 直接用。
import Link from "next/link";
import { Button } from "@/components/ui/button";

export function ForbiddenNotice() {
  return (
    <section aria-labelledby="forbidden-title" className="flex flex-col gap-3">
      <h1 id="forbidden-title" className="font-heading text-2xl font-semibold">
        没有权限
      </h1>
      <p className="text-sm">只有维护者能使用这个工作台</p>
    </section>
  );
}

export function UnauthorizedNotice() {
  return (
    <section aria-labelledby="unauthorized-title" className="flex flex-col items-start gap-3">
      <h1 id="unauthorized-title" className="font-heading text-2xl font-semibold">
        需要登录
      </h1>
      <p className="text-sm text-muted-foreground">这个页面只给登录后的维护者看。</p>
      <Button asChild variant="outline">
        <Link href="/login">去登录</Link>
      </Button>
    </section>
  );
}
