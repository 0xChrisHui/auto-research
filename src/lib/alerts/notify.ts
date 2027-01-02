// 提醒（W-08、计划 1.9）：写 alerts 表，按去重键只记一次；经 Resend 发给名单内的地址。
// 429、5xx、超时：24 小时内用同一个幂等键最多重试 3 次；403 和校验错误不重试；过了窗口仍不明不自动重发。
import { AdapterError } from "../adapters/common.ts";
import type { Resend } from "../adapters/resend.ts";
import type { AdapterMode } from "../adapters/mode.ts";
import type { Tx } from "../db/types.ts";
import type { EnvLike } from "../runtime/environment.ts";

export type AlertKind = "major" | "failure" | "budget" | "relogin";

export type NotifyInput = {
  kind: AlertKind;
  title: string;
  body: string;
  /** 去重键，同时是邮件的 Idempotency-Key。 */
  key: string;
  topicId?: string | null;
  to?: string;
};

export type MailStatus = "pending" | "sent" | "failed" | "uncertain" | "skipped";

export type NotifyResult = { id: string; created: boolean; mailStatus: MailStatus };

const WINDOW_MS = 24 * 60 * 60_000;
const MAX_ATTEMPTS = 4; // 第一次加 3 次重试

export type NotifyDeps = {
  tx: <T>(work: (tx: Tx) => Promise<T>) => Promise<T>;
  run: string | null;
  env: EnvLike;
  now: () => Date;
  mode: AdapterMode;
  resend: Resend;
};

type AlertRow = {
  id: string;
  title: string;
  body: string;
  dedupe_key: string;
  mail_status: MailStatus;
  recipient: string | null;
  attempts: number;
  first_attempt_at: string | null;
};

export const allowedRecipients = (env: EnvLike): string[] =>
  (env.ALERT_RECIPIENTS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

/** 发件人；正式环境没有已验证的发信域名返回 null，只在工作台显示（RS-02）。 */
export function mailSender(env: EnvLike, mode: AdapterMode): string | null {
  const configured = (env.ALERT_FROM ?? "").trim();
  if (configured !== "") return configured;
  // 不依赖 resend.dev。
  return mode === "live" ? null : "研究工作台 <onboarding@resend.dev>";
}

export function createNotifier(deps: NotifyDeps) {
  const save = (id: string, fields: Partial<AlertRow> & { mail_reason?: string | null; provider_id?: string; sent_at?: string; last_attempt_at?: string }) =>
    deps.tx((t) => {
      const entries = Object.entries(fields);
      return t.exec(
        `update alerts set ${entries.map(([column], index) => `${column} = $${index + 2}`).join(", ")} where id = $1`,
        [id, ...entries.map(([, value]) => value)],
      );
    });

  async function deliver(row: AlertRow, from: string): Promise<MailStatus> {
    const now = deps.now();
    const attempts = row.attempts + 1;
    const first = row.first_attempt_at ?? now.toISOString();
    await save(row.id, { attempts, first_attempt_at: first, last_attempt_at: now.toISOString() });
    try {
      const { id } = await deps.resend.send({
        from,
        to: row.recipient!,
        subject: row.title,
        text: row.body,
        idempotencyKey: row.dedupe_key,
      });
      await save(row.id, { mail_status: "sent", provider_id: id, sent_at: now.toISOString(), mail_reason: null });
      return "sent";
    } catch (error) {
      const retryable = error instanceof AdapterError && ["rate_limit", "unavailable", "timeout"].includes(error.kind);
      const status: MailStatus = !retryable ? "failed" : attempts >= MAX_ATTEMPTS ? "uncertain" : "pending";
      const quota = error instanceof AdapterError && error.kind === "quota";
      const reason =
        status === "failed"
          ? quota
            ? "邮件配额用完，只在工作台显示"
            : "邮件没发出去"
          : status === "uncertain"
            ? "不确定是否已发出"
            : "邮件稍后重试";
      await save(row.id, { mail_status: status, mail_reason: reason });
      return status;
    }
  }

  /** 待发的：窗口内重试，过窗口标不确定。返回新状态。 */
  async function retry(row: AlertRow): Promise<MailStatus> {
    if (row.mail_status !== "pending") return row.mail_status;
    const from = mailSender(deps.env, deps.mode);
    if (!from) return row.mail_status;
    if (row.first_attempt_at && deps.now().getTime() - new Date(row.first_attempt_at).getTime() > WINDOW_MS) {
      await save(row.id, { mail_status: "uncertain", mail_reason: "不确定是否已发出" });
      return "uncertain";
    }
    return deliver(row, from);
  }

  const columns = "id, title, body, dedupe_key, mail_status, recipient, attempts, first_attempt_at";

  return {
    async notify(input: NotifyInput): Promise<NotifyResult> {
      const inserted = await deps.tx((t) =>
        t.insert(
          "alerts",
          {
            kind: input.kind,
            title: input.title,
            body: input.body,
            topic_id: input.topicId ?? null,
            dedupe_key: input.key,
            created_at: deps.now().toISOString(),
            fixture_run: deps.run,
          },
          "on conflict do nothing",
        ),
      );
      if (!inserted) {
        const existing = await deps.tx((t) => t.one<AlertRow>(`select ${columns} from alerts where dedupe_key = $1`, [input.key]));
        if (!existing) return { id: "", created: false, mailStatus: "skipped" };
        return { id: existing.id, created: false, mailStatus: await retry(existing) };
      }

      const allowed = allowedRecipients(deps.env);
      const recipient = input.to ?? allowed[0] ?? null;
      const from = mailSender(deps.env, deps.mode);
      const skip = !recipient
        ? "没有配置收件地址"
        : !allowed.includes(recipient)
          ? "收件地址不在已批准名单"
          : !from
            ? "没有已验证的发信域名"
            : null;
      if (skip) {
        await save(inserted.id, { mail_status: "skipped", mail_reason: skip, recipient });
        return { id: inserted.id, created: true, mailStatus: "skipped" };
      }
      await save(inserted.id, { recipient });
      const row: AlertRow = {
        id: inserted.id,
        title: inserted.title,
        body: inserted.body,
        dedupe_key: inserted.dedupe_key,
        mail_status: "pending",
        recipient,
        attempts: 0,
        first_attempt_at: null,
      };
      return { id: inserted.id, created: true, mailStatus: await deliver(row, from!) };
    },

    /** 运行器每轮补发还没发出去的。 */
    async retryPending(): Promise<number> {
      const rows = await deps.tx((t) => t.query<AlertRow>(`select ${columns} from alerts where mail_status = 'pending' order by seq limit 20`));
      for (const row of rows) await retry(row);
      return rows.length;
    },
  };
}
