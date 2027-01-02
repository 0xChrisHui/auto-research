"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";

const never = () => () => {};

/** “运行状态”页上的动作按钮：点一次发一个同源 POST，显示回话，再让服务端重新取数。 */
export function ActionButton({ path, body = {}, label }: { path: string; body?: Record<string, string>; label: string }) {
  const router = useRouter();
  const ready = useSyncExternalStore(never, () => true, () => false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function act() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = (await response.json().catch(() => ({}))) as { message?: string };
      setMessage(data.message ?? (response.ok ? "" : `没成功（${response.status}）`));
      router.refresh();
    } catch {
      setMessage("没成功：网络出错");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" disabled={!ready || busy} onClick={act}>
        {label}
      </Button>
      <span role="status" className="text-sm text-muted-foreground">
        {message}
      </span>
    </span>
  );
}
