"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";

const never = () => () => {};

async function send(path: string, init: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(path, init);
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `请求没成功（${response.status}）`);
  return body;
}

const json = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(data),
});

async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function SampleForms() {
  const router = useRouter();
  // 页面脚本接管之前按钮不可点，免得表单走浏览器默认提交。
  const ready = useSyncExternalStore(never, () => true, () => false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await work();
      setMessage({ ok: true, text: "已收到" });
      router.refresh();
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : "出错了，稍后再试" });
    } finally {
      setBusy(false);
    }
  }

  function submitLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const url = String(new FormData(form).get("url") ?? "");
    setProgress(null);
    void run(async () => {
      await send("/debug/sample/feed", json("POST", { url }));
      form.reset();
    });
  }

  function upload(chosen: File) {
    void run(async () => {
      setProgress({ done: 0, total: 1 });
      const bytes = await chosen.arrayBuffer();
      const sha256 = await sha256Hex(bytes);
      const created = await send(
        "/api/uploads",
        json("POST", { filename: chosen.name, contentType: chosen.type || "application/octet-stream", size: chosen.size, sha256 }),
      );
      const { id, partSize, parts } = created as { id: string; partSize: number; parts: number };
      setProgress({ done: 0, total: parts });
      for (let n = 0; n < parts; n += 1) {
        const part = bytes.slice(n * partSize, (n + 1) * partSize);
        await send(`/api/uploads/${id}/parts/${n}`, {
          method: "PUT",
          headers: { "content-type": "application/octet-stream", "x-part-sha256": await sha256Hex(part) },
          body: part,
        });
        setProgress({ done: n + 1, total: parts });
      }
      await send(`/api/uploads/${id}/complete`, json("POST", { sha256 }));
      await send("/debug/sample/feed", json("POST", { uploadId: id }));
    }).finally(() => {
      if (file.current) file.current.value = "";
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={submitLink}>
        <div className="flex flex-1 flex-col gap-2">
          <Label htmlFor="sample-link">链接</Label>
          <Input id="sample-link" name="url" inputMode="url" autoComplete="off" required />
        </div>
        <Button type="submit" disabled={!ready || busy}>
          投喂样板
        </Button>
      </form>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            if (chosen) upload(chosen);
          }}
        />
        <Button type="button" variant="outline" disabled={!ready || busy} onClick={() => file.current?.click()}>
          上传截图
        </Button>
        {progress && <Progress aria-label="上传进度" max={progress.total} value={progress.done} />}
      </div>
      <p role="status" className={message && !message.ok ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
        {message?.text}
      </p>
    </div>
  );
}
