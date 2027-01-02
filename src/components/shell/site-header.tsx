import { SiteNav } from "./site-nav";

export function SiteHeader() {
  return (
    <header className="border-b border-border">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-2 px-4 py-3">
        <p className="font-heading text-sm font-semibold">研究工作台</p>
        <SiteNav />
      </div>
    </header>
  );
}
