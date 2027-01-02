// sync-env-local：按清单整份重写、权限 600、敏感项和正式库的值不复制（合成值）。
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseDotenv } from "../.ai/bin/dotenv.mjs";
import { selectEnv, syncEnvLocal } from "./sync-env-local.mjs";

const SOURCE = [
  "# 合成值",
  "ADAPTER_MODE=mock",
  "AUTH_ADAPTER=mock",
  'MAINTAINER_USER_ID="maintainer-1"',
  "export E2E_FIXTURE_TOKEN='tok en#1'",
  "DATABASE_URL=postgresql://test_web:pw@127.0.0.1:5432/app",
  "WORKER_DATABASE_URL=postgresql://prod_worker:pw@db.example.test/app",
  "SCHEMA_DATABASE_URL=postgresql://owner:pw@127.0.0.1:5432/app",
  "REAL_CHAIN_TOKEN=abc",
  "E3_LOGIN_PASSWORD=abc",
  "VERCEL_AUTOMATION_BYPASS_SECRET=abc",
  "CLAUDE_CODE_OAUTH_TOKEN=abc",
  "NOT_IN_MANIFEST=1",
].join("\n");

const work = mkdtempSync(join(tmpdir(), "sync-env-"));
const source = join(work, "source.env");

beforeAll(() => {
  execFileSync("git", ["init", "-q", work]);
  writeFileSync(join(work, ".gitignore"), ".env.local\n");
  writeFileSync(source, SOURCE);
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe("sync-env-local", () => {
  it("只复制清单里本机要的值，整份重写，权限 600", () => {
    writeFileSync(join(work, ".env.local"), "OLD_RETIRED=1\n");
    const { copied, skipped } = syncEnvLocal({ from: source, to: work });
    expect(copied.sort()).toEqual(["ADAPTER_MODE", "AUTH_ADAPTER", "DATABASE_URL", "E2E_FIXTURE_TOKEN", "MAINTAINER_USER_ID"]);
    const written = parseDotenv(readFileSync(join(work, ".env.local"), "utf8"));
    expect(written.get("E2E_FIXTURE_TOKEN")).toBe("tok en#1");
    expect(written.has("OLD_RETIRED")).toBe(false);
    expect(skipped.map((entry) => entry.name).sort()).toEqual([
      "CLAUDE_CODE_OAUTH_TOKEN",
      "E3_LOGIN_PASSWORD",
      "NOT_IN_MANIFEST",
      "REAL_CHAIN_TOKEN",
      "SCHEMA_DATABASE_URL",
      "VERCEL_AUTOMATION_BYPASS_SECRET",
      "WORKER_DATABASE_URL",
    ]);
    expect(statSync(join(work, ".env.local")).mode & 0o777).toBe(0o600);
  });

  it("目标没有排除 .env.local 时不写", () => {
    const plain = mkdtempSync(join(tmpdir(), "sync-env-plain-"));
    try {
      expect(() => syncEnvLocal({ from: source, to: plain })).toThrow("排除");
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it("值里有引号和换行时原样保留", () => {
    const text = "MAINTAINER_USER_ID='a\nb'\nALERT_RECIPIENTS=\"x@example.invalid\\ny\"\n";
    const picked = selectEnv(text);
    const written = parseDotenv(picked.text);
    expect(written.get("MAINTAINER_USER_ID")).toBe("a\nb");
    expect(written.get("ALERT_RECIPIENTS")).toBe("x@example.invalid\ny");
  });
});
