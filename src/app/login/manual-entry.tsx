"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * 人工验收入场（计划 3.5）：原生表单提交，服务端回 303 到首页。只能以维护者进入。
 * 点过一次就禁用，免得连点两下把入场码用掉又丢了回应。
 */
export function ManualEntry({ ticket }: { ticket: string }) {
  const [sent, setSent] = useState(false);
  return (
    <form className="flex flex-col items-start gap-3" method="post" action="/api/debug/manual/enter" onSubmit={() => setSent(true)}>
      <p className="text-sm text-muted-foreground">人工验收入口：进去以后看到的是单独一份合成数据，外部服务都是模拟的。</p>
      <input type="hidden" name="ticket" value={ticket} />
      <Button type="submit" disabled={sent}>
        以维护者进入（模拟）
      </Button>
    </form>
  );
}
