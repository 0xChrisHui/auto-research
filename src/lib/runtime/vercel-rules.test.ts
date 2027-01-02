import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { workspaceMatches } from "../adapters/claude/parse.ts";
import { scoped } from "../db/scope.ts";
import { checkValues } from "../env/check.ts";
import { enqueueFetchRequest } from "../queue/enqueue.ts";
import { testDatabase, type TestDatabase } from "../testing/database.ts";
import { sample } from "../testing/samples.ts";
import { PART_BYTES } from "../uploads/store.ts";
import { debugOpen, deployKind } from "./environment.ts";

// Vercel 的外部契约（VC-01、VC-03、VC-05 归地基的部分），用 src/lib/adapters/samples/vercel 的合成样例。

const APP = fileURLToPath(new URL("../../app/", import.meta.url));
const input = (name: string) => sample("vercel", name).input;

const appFiles = () =>
  (readdirSync(APP, { recursive: true }) as string[])
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => ({ file, source: readFileSync(join(APP, file), "utf8") }));

describe("按环境划分", () => {
  it("VC-01 用 VERCEL_ENV 认预览（不用 NODE_ENV）：自定义环境按非生产算，正式环境没有调试入口；预览只放测试值", () => {
    const custom = input("vc-custom-env") as Record<string, string>;
    expect(deployKind(custom)).toBe("preview");
    expect(debugOpen({ VERCEL_ENV: "preview", NODE_ENV: "production" })).toBe(true);
    expect(debugOpen({ VERCEL_ENV: "production", NODE_ENV: "development" })).toBe(false);
    expect(debugOpen({ NODE_ENV: "production" })).toBe(false);

    const preview = input("vc-env-preview-test") as { VERCEL_ENV: string; vars: Record<string, string> };
    expect(checkValues({ VERCEL_ENV: preview.VERCEL_ENV, ...preview.vars })).toEqual([]);
    expect(checkValues({ VERCEL_ENV: "preview", ADAPTER_MODE: "live" }).map((problem) => problem.name)).toContain("ADAPTER_MODE");

    const leaked = input("vc-prod-key-in-preview") as { workspace_header_seen: string };
    expect(workspaceMatches({ "anthropic-workspace-id": leaked.workspace_header_seen }, "wrkspc_test0001")).toBe(false);
  });
});

describe("函数大小与时长", () => {
  it("VC-03 一个上传请求最多一片（小于 4.5 MB），函数时长不超过 300 秒", () => {
    const limit = 4_500_000;
    expect((input("vc-upload-413").request_bytes as number)).toBeGreaterThan(limit);
    expect(PART_BYTES).toBeLessThan(limit);
    const durations = appFiles().flatMap(({ source }) => [...source.matchAll(/export const maxDuration = (\d+)/g)].map((match) => Number(match[1])));
    expect(durations.length).toBeGreaterThan(0);
    for (const seconds of durations) expect(seconds).toBeLessThanOrEqual(300);
  });
});

describe("合理使用", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await testDatabase();
  });
  afterAll(() => db.close());

  it("VC-05 投喂链接只入队，页面和接口里不抓网页", async () => {
    const outbound = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("不该外呼"));
    const { body } = input("vc-feed-link-no-fetch").request as { body: { url: string } };
    const result = await enqueueFetchRequest(scoped(db.web, "vc-05"), { kind: "link", url: body.url });
    expect(result.status).toBe("queued");
    expect(outbound).toHaveBeenCalledTimes(input("vc-feed-link-no-fetch").expected_outbound_requests as number);
    outbound.mockRestore();

    const fetching = /from "@\/lib\/net\/guarded-fetch"|adapters\.(jina|exa|brave)\./;
    expect(appFiles().filter(({ source }) => fetching.test(source)).map(({ file }) => file)).toEqual([]);
  });
});
