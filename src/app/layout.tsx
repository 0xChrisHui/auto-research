import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { SiteHeader } from "@/components/shell/site-header";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "研究工作台", template: "%s · 研究工作台" },
  description: "调研资料库与研究工作台",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen">
        <Providers>
          <SiteHeader />
          <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6">{children}</main>
        </Providers>
      </body>
    </html>
  );
}
