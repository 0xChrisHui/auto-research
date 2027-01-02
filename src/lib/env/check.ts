// 对一组环境变量做启动校验（计划 1.10、1.14）。不读任何值以外的东西，也不在结果里带值。
// 只用相对路径和类型，让 scripts/check-stage0.mjs 能直接用 node 加载。
import {
  ADAPTER_MODES,
  AUTH_ADAPTERS,
  CLAUDE_BACKENDS,
  ENV_MANIFEST,
  requirementText,
  type EnvEntry,
} from "./manifest.ts";

export type EnvValues = Record<string, string | undefined>;

export type EnvProblem = {
  name: string;
  kind: "missing" | "forbidden" | "invalid";
  message: string;
  fix: string;
};

const SECRET_PUBLIC_NAME = /^NEXT_PUBLIC_.*(KEY|TOKEN|SECRET|PASSWORD|DATABASE)/;

function present(values: EnvValues, name: string): boolean {
  return (values[name] ?? "").trim() !== "";
}

export function adapterModeOf(values: EnvValues): (typeof ADAPTER_MODES)[number] {
  const raw = (values.ADAPTER_MODE ?? "").trim();
  return raw === "sandbox" || raw === "live" ? raw : "mock";
}

export function liveAllowed(values: EnvValues): boolean {
  return values.VERCEL_ENV === "production" || values.AR_ENV === "production";
}

export const VOYAGE_DEFAULT_BASE_URL = "https://api.voyageai.com/v1";

/** VO-01：两套平台的 key 不通用，Atlas 入口的 key 以 al- 开头。 */
export function voyageConfigProblem(baseUrl: string, key: string): string | null {
  const atlas = /^https:\/\/([a-z]+\.)?(ai\.mongodb\.com|aws\.ai\.mongodb\.com)\//.test(`${baseUrl}/`);
  return atlas === key.startsWith("al-") ? null : "VOYAGE_BASE_URL 和 VOYAGE_API_KEY 的前缀不配套";
}

/** 取值和组合方面的错误（缺项之外的）。应用启动时只用这一部分。 */
export function checkValues(values: EnvValues): EnvProblem[] {
  const problems: EnvProblem[] = [];
  const invalid = (name: string, message: string, fix: string) =>
    problems.push({ name, kind: "invalid", message, fix });

  const mode = (values.ADAPTER_MODE ?? "").trim();
  if (mode !== "" && !(ADAPTER_MODES as readonly string[]).includes(mode)) {
    invalid("ADAPTER_MODE", "只认 mock、sandbox、live", "改成其中一个。");
  }
  if (mode === "live" && !liveAllowed(values)) {
    invalid("ADAPTER_MODE", "live 只在正式环境允许", "本机、预览、CI 改成 mock 或 sandbox；正式采集器另设 AR_ENV=production。");
  }
  const backend = (values.CLAUDE_BACKEND ?? "").trim();
  if (backend !== "" && !(CLAUDE_BACKENDS as readonly string[]).includes(backend)) {
    invalid("CLAUDE_BACKEND", "只认 api、subscription", "删掉这一行（缺省 api）或改成其中一个。");
  }
  if (backend === "subscription" && values.VERCEL_ENV !== undefined && values.VERCEL_ENV !== "") {
    invalid("CLAUDE_BACKEND", "Vercel 部署里没有调用桥，不能用 subscription", "在 Vercel 上删掉这个变量。");
  }
  const auth = (values.AUTH_ADAPTER ?? "").trim();
  if (auth !== "" && !(AUTH_ADAPTERS as readonly string[]).includes(auth)) {
    invalid("AUTH_ADAPTER", "只认 mock、neon", "改成其中一个。");
  }
  if (auth === "mock" && values.VERCEL_ENV === "production") {
    invalid("AUTH_ADAPTER", "正式环境不能用模拟登录", "Production 设成 neon。");
  }
  for (const name of ["DATABASE_URL", "WORKER_DATABASE_URL"]) {
    const url = (values[name] ?? "").trim();
    if (url !== "" && !/^postgres(ql)?:\/\//.test(url)) {
      invalid(name, "不是 postgres 连接串", "填以 postgresql:// 开头的连接串。");
    }
  }
  if (present(values, "VOYAGE_API_KEY")) {
    const base = (values.VOYAGE_BASE_URL ?? "").trim() || VOYAGE_DEFAULT_BASE_URL;
    const problem = voyageConfigProblem(base, values.VOYAGE_API_KEY!.trim());
    if (problem) invalid("VOYAGE_API_KEY", problem, "api.voyageai.com 用 Voyage 平台建的 key，ai.mongodb.com 用 al- 开头的 key。");
  }
  // 两个都设时 SDK 会用 GOOGLE_API_KEY，可能用错项目的 key（GM-01）。
  if (present(values, "GEMINI_API_KEY") && present(values, "GOOGLE_API_KEY")) {
    invalid("GOOGLE_API_KEY", "和 GEMINI_API_KEY 同时存在", "删掉 GOOGLE_API_KEY，只留 GEMINI_API_KEY。");
  }
  for (const name of Object.keys(values)) {
    if (SECRET_PUBLIC_NAME.test(name)) {
      invalid(name, "密钥变量不能以 NEXT_PUBLIC_ 开头（会进浏览器包）", "换一个不带前缀的名字。");
    }
  }
  return problems;
}

function needed(entry: EnvEntry, values: EnvValues): boolean {
  switch (entry.required) {
    case "always":
      return true;
    case "adapter-real":
      return adapterModeOf(values) !== "mock";
    case "neon-auth":
      return (values.AUTH_ADAPTER ?? "").trim() === "neon";
    default:
      return false;
  }
}

/** 环境文件的完整校验：缺项、禁止项、取值错误。 */
export function checkEnvFile(values: EnvValues, entries: readonly EnvEntry[] = ENV_MANIFEST): EnvProblem[] {
  const problems: EnvProblem[] = [];
  for (const entry of entries) {
    if (entry.forbidden) {
      if (entry.name in values) {
        problems.push({
          name: entry.name,
          kind: "forbidden",
          message: "禁止出现在应用环境",
          fix: "从这个环境文件里删掉整行；订阅凭证只放调用桥用户自己的文件（ops/claude-run/README.md）。",
        });
      }
      continue;
    }
    if (entry.system || !needed(entry, values) || present(values, entry.name)) continue;
    problems.push({
      name: entry.name,
      kind: "missing",
      message: `${entry.description}（${requirementText(entry.required)}）`,
      fix: entry.howToFix ?? "按 .env.example 的说明填上。",
    });
  }
  return [...problems, ...checkValues(values)];
}
