import type { Metadata } from "next";
import { authAdapter } from "@/lib/auth/config";
import { manualOpen } from "@/lib/fixtures/gate";
import { LoginForm } from "./login-form";
import { ManualEntry } from "./manual-entry";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ ticket?: string | string[]; invalid?: string }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  // 响应头是 no-referrer，但那样浏览器提交表单时 Origin 会是 null；改成只发源站，仍然不带入场码。
  return (await searchParams).ticket ? { title: "登录", referrer: "strict-origin" } : { title: "登录" };
}

export default async function LoginPage({ searchParams }: Props) {
  const { ticket, invalid } = await searchParams;
  // 人工验收入场链接（计划 3.5）：只有带入场码、且入口开着时才有按钮。
  const entry = typeof ticket === "string" && ticket !== "" && (await manualOpen()) ? ticket : null;

  return (
    <section aria-labelledby="login-title" className="flex flex-col gap-4">
      <h1 id="login-title" className="font-heading text-2xl font-semibold">
        登录
      </h1>
      {invalid && (
        <p role="alert" className="text-sm text-destructive">
          入场链接无效或已用过
        </p>
      )}
      {entry ? <ManualEntry ticket={entry} /> : <LoginForm mode={authAdapter(process.env)} />}
    </section>
  );
}
