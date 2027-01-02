// 地基占位首页：资料库板块（library）交付时替换成检索和问答。
export default function HomePage() {
  return (
    <section aria-labelledby="home-title" className="flex flex-col gap-2">
      <h1 id="home-title" className="text-2xl font-semibold">
        研究工作台
      </h1>
      <p className="text-sm text-muted-foreground">检索和问答在资料库板块交付后出现在这里。</p>
    </section>
  );
}
