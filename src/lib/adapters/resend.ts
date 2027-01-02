// Resend 发信（RS-01～RS-07）。直接调 REST，带 User-Agent 和幂等键；不自己重试。
import { z } from "zod";
import { AdapterError, bodyField, jsonRequest, parse, secret, send, type AdapterDeps, type AdapterErrorKind, type SendPolicy } from "./common.ts";
import type { HttpResponse } from "./transport.ts";

const SendResponse = z.object({ id: z.string().min(1) });

// 不在这里重试：提醒模块跨轮次、带同一个幂等键重试。403 多半是发信身份问题，不停服务（RS-06）。
const policy: SendPolicy = { refusal: () => null, retryAfter: () => null };

/** 按 name 分类；认不出的当不可重试。只有限速、500、503 和同键还在处理的可以重试（RS-05～RS-07）。 */
function errorKind(response: HttpResponse): AdapterErrorKind {
  const name = bodyField(response, "name");
  if (response.status === 401 || response.status === 403) return "auth";
  if (name === "daily_quota_exceeded" || name === "monthly_quota_exceeded") return "quota";
  if (response.status === 429 && name === "rate_limit_exceeded") return "rate_limit";
  if (response.status === 500 || response.status === 503 || name === "concurrent_idempotent_requests") return "unavailable";
  return "invalid";
}

export type Mail = { from: string; to: string; subject: string; text: string; idempotencyKey: string };

export type Resend = ReturnType<typeof resend>;

export function resend(deps: AdapterDeps) {
  return {
    async send(mail: Mail) {
      const url = "https://api.resend.com/emails";
      const request = jsonRequest(
        url,
        { from: mail.from, to: [mail.to], subject: mail.subject, text: mail.text },
        {
          authorization: `Bearer ${secret(deps, "RESEND_API_KEY")}`,
          "user-agent": "auto-research",
          "idempotency-key": mail.idempotencyKey.slice(0, 256),
        },
        20_000,
      );
      const response = await send(
        deps,
        "resend",
        request,
        { operation: "emails.send", url, idempotencyKey: mail.idempotencyKey },
        policy,
      );
      if (response.status >= 300) throw new AdapterError("resend", errorKind(response), `HTTP ${response.status}`);
      const { id } = parse("resend", response, SendResponse);
      if (deps.mode === "mock") {
        await deps.store.record("outbox", {
          service: "resend",
          operation: "emails.send",
          idempotencyKey: mail.idempotencyKey,
          data: { to: mail.to, subject: mail.subject, text: mail.text },
        });
      }
      return { id };
    },
  };
}
