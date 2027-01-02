// /status 的能力开关行（计划 1.10）：Mock 模式显示"模拟"，缺 key 显示"未开启"。
import type { Context } from "@/lib/contracts/context";
import type { CapabilityRegistration, CapabilityState } from "@/lib/contracts/registry";

const has = (context: Context, ...names: string[]) => names.some((name) => (context.env[name] ?? "").trim() !== "");

function capability(name: string, title: string, keys: string[]): CapabilityRegistration {
  return {
    name,
    title,
    async status(context) {
      const state: CapabilityState = context.adapters.mode === "mock" ? "mock" : has(context, ...keys) ? "ok" : "unconfigured";
      return { state };
    },
  };
}

const x = capability("x", "X", ["XAI_API_KEY"]);

export const capabilities: CapabilityRegistration[] = [
  capability("claude", "Claude", ["ANTHROPIC_API_KEY"]),
  capability("vector", "向量检索", ["VOYAGE_API_KEY"]),
  capability("search", "付费搜索", ["EXA_API_KEY", "BRAVE_API_KEY"]),
  capability("extract", "正文抽取", ["JINA_API_KEY"]),
  capability("video", "视频", ["GEMINI_API_KEY"]),
  {
    ...x,
    async status(context) {
      const base = await x.status(context);
      const open = await context.gates.isOpen("x_smoke_passed");
      return open ? base : { ...base, detail: "未开启（待小额实测）" };
    },
  },
  capability("mail", "邮件", ["RESEND_API_KEY"]),
];
