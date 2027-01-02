import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkEnvFile, checkValues } from "./check";
import { ENV_MANIFEST, renderEnvExample } from "./manifest";
import { assertStartupEnv } from "./startup";

const parse = (text: string) =>
  Object.fromEntries(
    text
      .split("\n")
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );

describe("变量清单", () => {
  it(".env.example 和清单一致（改清单后跑 node scripts/gen-env-example.mjs）", () => {
    expect(readFileSync(".env.example", "utf8")).toBe(renderEnvExample());
  });

  it("名字不重复，没有公开前缀的密钥", () => {
    const names = ENV_MANIFEST.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((n) => n.startsWith("NEXT_PUBLIC_"))).toEqual([]);
  });

  it("空值逐项报缺并给怎么改，订阅凭证报禁止", () => {
    const problems = checkEnvFile(parse(renderEnvExample()));
    const byName = Object.fromEntries(problems.map((p) => [p.name, p]));
    for (const name of ["DATABASE_URL", "WORKER_DATABASE_URL", "ADAPTER_MODE", "AUTH_ADAPTER", "MAINTAINER_USER_ID", "ALERT_RECIPIENTS"]) {
      expect(byName[name]?.kind).toBe("missing");
      expect(byName[name]?.fix).toBeTruthy();
    }
    expect(byName.CLAUDE_CODE_OAUTH_TOKEN?.kind).toBe("forbidden");
    // 适配器密钥在 mock 模式下不要求。
    expect(byName.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("sandbox 下要适配器密钥，可选项不报", () => {
    const problems = checkEnvFile({ ADAPTER_MODE: "sandbox" });
    const names = problems.map((p) => p.name);
    expect(names).toContain("ANTHROPIC_API_KEY");
    expect(names).toContain("HF_TOKEN");
    expect(names).not.toContain("SEMANTIC_SCHOLAR_API_KEY");
    expect(problems.map((p) => p.message).join()).not.toContain("fake");
  });
});

describe("启动校验", () => {
  it("live 只在正式环境", () => {
    expect(() => assertStartupEnv({ ADAPTER_MODE: "live" })).toThrow(/ADAPTER_MODE/);
    expect(() => assertStartupEnv({ ADAPTER_MODE: "live", VERCEL_ENV: "preview" })).toThrow();
    expect(() => assertStartupEnv({ ADAPTER_MODE: "live", VERCEL_ENV: "production" })).not.toThrow();
    expect(() => assertStartupEnv({ ADAPTER_MODE: "live", AR_ENV: "production" })).not.toThrow();
  });

  it("Vercel 部署里不能用订阅通道，取值要认得", () => {
    expect(() => assertStartupEnv({ CLAUDE_BACKEND: "subscription", VERCEL_ENV: "preview" })).toThrow(/CLAUDE_BACKEND/);
    expect(() => assertStartupEnv({ CLAUDE_BACKEND: "subscription" })).not.toThrow();
    expect(checkValues({ CLAUDE_BACKEND: "cli" })[0]?.name).toBe("CLAUDE_BACKEND");
    expect(checkValues({ DATABASE_URL: "mysql://x" })[0]?.name).toBe("DATABASE_URL");
    expect(checkValues({ NEXT_PUBLIC_API_KEY: "x" })[0]?.name).toBe("NEXT_PUBLIC_API_KEY");
  });

  it("服务器上的运行器启动时做同一套校验：通道名拼错就停，不悄悄走付费 API", () => {
    const run = spawnSync(process.execPath, ["--import", "tsx", "--conditions=react-server", "src/lib/runner/cli.ts", "tick", "--host", "local"], {
      env: { PATH: process.env.PATH, NODE_ENV: "test", CLAUDE_BACKEND: "subscripton" },
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("CLAUDE_BACKEND");
  }, 90_000);
});
