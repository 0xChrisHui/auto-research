import type { Metadata } from "next";
import { authAdapter } from "@/lib/auth/config";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "登录" };
export const dynamic = "force-dynamic";

export default function LoginPage() {
  return (
    <section aria-labelledby="login-title" className="flex flex-col gap-4">
      <h1 id="login-title" className="font-heading text-2xl font-semibold">
        登录
      </h1>
      <LoginForm mode={authAdapter(process.env)} />
    </section>
  );
}
