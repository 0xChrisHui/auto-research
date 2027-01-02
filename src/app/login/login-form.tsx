"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// 邮箱密码登录走 /api/auth/*（Neon Auth）。模拟登录不收密码，只认人工验收的入场链接。
export function LoginForm({ mode }: { mode: "mock" | "neon" }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === "mock") {
      setMessage("这个环境用模拟登录，不收密码。用人工验收的入场链接进入。");
      return;
    }
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
      });
      if (response.ok) {
        // 会话 cookie 刚写好：跳过去并让服务端组件重新取数据。
        router.push("/status");
        router.refresh();
      } else setMessage("登录没成功：邮箱或密码不对。");
    } catch {
      setMessage("登录没成功：网络出错，稍后再试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex w-full max-w-sm flex-col gap-3" onSubmit={submit}>
      <div className="flex flex-col gap-2">
        <Label htmlFor="login-email">邮箱</Label>
        <Input id="login-email" name="email" type="email" autoComplete="username" required />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="login-password">密码</Label>
        <Input id="login-password" name="password" type="password" autoComplete="current-password" required />
      </div>
      <Button type="submit" disabled={busy}>
        登录
      </Button>
      <p role="status" className="text-sm text-muted-foreground">
        {message}
      </p>
    </form>
  );
}
