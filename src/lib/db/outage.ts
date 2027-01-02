// 数据库额度用完或连不上的识别（计划 1.9，NP-02、NP-03、NP-09）。只看错误代码和固定的英文短语，不记原文。
// 纯逻辑，出错页（客户端组件）也引用这里的记号。

export type OutageKind = "quota" | "unreachable";

export const OUTAGE_TEXT: Record<OutageKind, string> = { quota: "暂时只读", unreachable: "数据库暂时连不上" };

/** 页面渲染时出错，Next 只把 digest 传给出错页。 */
export const OUTAGE_DIGEST = "ar-database-outage";

// 53000：计算时长用完；53100：存储到上限（文档只给了报错原文，所以下面再认短语）。
const QUOTA_CODES = new Set(["53000", "53100"]);
const QUOTA_TEXT = /project size limit|compute time quota|data transfer quota|HTTP (status )?402/i;
// 连接类：Node 的网络错误码、SQLSTATE 08 类、57P01～57P03、连接数满，和驱动、Neon 在唤醒时报的话。
const NETWORK_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "EPIPE"]);
const NETWORK_SQLSTATE = /^(08[0-9A-Z]{3}|57P0[123]|53300)$/;
const NETWORK_TEXT = /connection terminated|timeout exceeded when trying to connect|couldn'?t connect to compute node|connection timeout/i;
// 配置错误：同样要停下提醒，但重试没有用。
const CONFIG_TEXT = /connection is insecure/i;

const parts = (error: unknown) => {
  const { code, message, status, errors } = (error ?? {}) as { code?: unknown; message?: unknown; status?: unknown; errors?: unknown };
  return {
    code: typeof code === "string" ? code : "",
    text: typeof message === "string" ? message : "",
    status,
    // Node 连多个地址都失败时给 AggregateError。
    nested: Array.isArray(errors) ? errors : [],
  };
};

export function databaseOutage(error: unknown): OutageKind | null {
  if (!error || typeof error !== "object") return null;
  const { code, text, status, nested } = parts(error);
  if (QUOTA_CODES.has(code) || status === 402 || QUOTA_TEXT.test(text)) return "quota";
  if (NETWORK_CODES.has(code) || NETWORK_SQLSTATE.test(code) || NETWORK_TEXT.test(text) || CONFIG_TEXT.test(text)) return "unreachable";
  return nested.map(databaseOutage).find(Boolean) ?? null;
}

/** 值得马上再连一次的：连接类，且不是配置错误（NP-02、NP-03）。 */
export const retryableConnect = (error: unknown): boolean => databaseOutage(error) === "unreachable" && !CONFIG_TEXT.test(parts(error).text);

const MARK = Symbol.for("ar.database-error");

/** 数据库层抛出的错误打个记号，和任务自己连外部服务出的网络错误分开。 */
export function markDatabaseError<E>(error: E): E {
  if (error && typeof error === "object" && Object.isExtensible(error)) {
    const marked = error as E & { [MARK]?: boolean; digest?: string };
    marked[MARK] = true;
    if (databaseOutage(error)) marked.digest = OUTAGE_DIGEST;
  }
  return error;
}

/** 数据库层抛出、且属于额度或连接问题时返回种类。 */
export function outageFromDatabase(error: unknown): OutageKind | null {
  return error && typeof error === "object" && (error as { [MARK]?: boolean })[MARK] ? databaseOutage(error) : null;
}
