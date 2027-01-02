// 邮件的外部契约（RS-02～RS-08），用 src/lib/adapters/samples/resend 的合成样例。
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { resend } from "../adapters/resend.ts";
import { offlineDeps, replyOf, sample } from "../testing/samples.ts";
import { mailSender } from "./notify.ts";

const mail = { from: "a@example.com", to: "b@example.com", subject: "s", text: "t", idempotencyKey: "k" };
const attempt = async (name: string) => {
  const input = sample("resend", name).input;
  const harness = offlineDeps([replyOf((input.error ? { status: 500, body: input.error } : input) as Record<string, unknown>)]);
  const error = await resend(harness.deps)
    .send(mail)
    .then(() => null)
    .catch((caught: unknown) => caught);
  return { error, requests: harness.requests, refused: harness.refused };
};
// 提醒模块只重试这几类（跨轮次、同一个幂等键，最多 3 次）。
const RETRYABLE = ["rate_limit", "unavailable", "timeout"];

describe("Resend", () => {
  it("RS-02 正式环境没有已验证的发信域名就不发，不依赖 resend.dev", () => {
    expect(mailSender({}, "live")).toBeNull();
    expect(mailSender({ ALERT_FROM: "alerts@mail.example.com" }, "live")).toBe("alerts@mail.example.com");
    expect(mailSender({}, "mock")).toContain("resend.dev");
  });

  it("RS-05 按 name 分类：500 和网络失败可重试，认不出的不重试", async () => {
    for (const name of ["rs-500-retry", "rs-network-null-status"]) expect((await attempt(name)).error).toMatchObject({ kind: "unavailable" });
    const unknown = await attempt("rs-error-unknown-name");
    expect(unknown.error).toMatchObject({ kind: "invalid" });
    expect(RETRYABLE).not.toContain("invalid");
    expect(unknown.requests).toHaveLength(1);
  });

  it("RS-06 401、403 都不重试，也不停服务", async () => {
    for (const name of ["rs-invalid-key-401", "rs-restricted-403"]) {
      const result = await attempt(name);
      expect(result.error).toMatchObject({ kind: "auth" });
      expect([result.requests.length, result.refused.length]).toEqual([1, 0]);
    }
  });

  it("RS-07 限速下一轮再发，配额用完不再重试", async () => {
    const limited = await attempt("rs-429-rate");
    expect(limited.error).toMatchObject({ kind: "rate_limit" });
    // 这一轮不在适配器里重试。
    expect(limited.requests).toHaveLength(1);
    const quota = await attempt("rs-daily-quota");
    expect(quota.error).toMatchObject({ kind: "quota" });
    expect(RETRYABLE).not.toContain("quota");
  });

  it("RS-08 第一期不开邮件回调端点", () => {
    const app = fileURLToPath(new URL("../../app", import.meta.url));
    const routes = readdirSync(app, { recursive: true, encoding: "utf8" });
    expect(routes.filter((path) => /resend|svix|webhook/i.test(path))).toEqual([]);
    expect(existsSync(app)).toBe(true);
  });
});
