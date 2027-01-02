// 名称和顺序照计划"界面名称表"的 nav.*。没交付的板块页面是 404。
export const NAV_ITEMS = [
  { href: "/", label: "检索" },
  { href: "/topics", label: "课题" },
  { href: "/feed", label: "投喂" },
  { href: "/radar", label: "前沿议题" },
  { href: "/notes", label: "研究日志" },
  { href: "/alerts", label: "提醒" },
  { href: "/strategy", label: "策略" },
  { href: "/lab", label: "实验台" },
  { href: "/budget", label: "预算" },
  { href: "/status", label: "运行状态" },
  { href: "/settings", label: "设置" },
] as const;
