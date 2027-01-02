// 最小真实链路适配器（附录 B.2、计划“最小真实链路”），由 .ai/bin/real-chain.mjs 在受限子进程里调用：
// 请求只经 ctx.request，密钥只经 ctx.secret，不读环境变量和文件。callback、topology 两项计划写明不适用。
//
// E3 时把联调用的 Neon Auth 测试账号写进主副本根的 .env.local（运行器只从那里读，跑完删掉这两行）：
// E3_LOGIN_EMAIL、E3_LOGIN_PASSWORD；运行时加 --allow-secret E3_LOGIN_EMAIL --allow-secret E3_LOGIN_PASSWORD。
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

export const secrets = ["E3_LOGIN_EMAIL", "E3_LOGIN_PASSWORD"];

/** 登录接口限流时等一个限流窗口再试一次。 */
const RATE_LIMIT_WAIT_MS = 11_000;

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const json = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const binary = (body) => ({ method: "PUT", headers: { "content-type": "application/octet-stream" }, body });

let mainSignedIn = false;
/** 读回用的另一个会话，第一次读回时登录。 */
let reader = null;
const uploaded = new Map();

async function signIn(ctx) {
  const credentials = json({ email: await ctx.secret("E3_LOGIN_EMAIL"), password: await ctx.secret("E3_LOGIN_PASSWORD") });
  let response = await ctx.request("/api/auth/sign-in/email", credentials);
  if (response.status === 429) {
    await sleep(RATE_LIMIT_WAIT_MS);
    response = await ctx.request("/api/auth/sign-in/email", credentials);
  }
  // 报错只带状态码：响应正文可能带账号信息。
  if (response.status !== 200) throw new Error(`sign-in failed with status ${response.status}`);
}

async function asMaintainer(ctx) {
  if (mainSignedIn) return;
  await signIn(ctx);
  mainSignedIn = true;
}

async function createUpload(ctx, body) {
  const response = await ctx.request("/api/uploads", json(body));
  if (response.status !== 200) return { status: response.status, id: "", partSize: 0 };
  const { id, partSize } = await response.json();
  return { status: 200, id, partSize };
}

/** 按 1.12 节分片上传，完成时报整体 sha256。 */
export async function upload(ctx, { bytes, mime, name }) {
  await asMaintainer(ctx);
  const digest = sha256(bytes);
  const created = await createUpload(ctx, { filename: name, contentType: mime, size: bytes.length, sha256: digest });
  if (created.status !== 200) return { status: created.status, id: "", sentBytes: 0 };
  let sent = 0;
  for (let n = 0; sent < bytes.length; n += 1) {
    const part = bytes.subarray(sent, sent + created.partSize);
    const response = await ctx.request(`/api/uploads/${created.id}/parts/${n}`, binary(part));
    if (response.status !== 200) return { status: response.status, id: created.id, sentBytes: sent };
    sent += part.length;
  }
  const done = await ctx.request(`/api/uploads/${created.id}/complete`, json({ sha256: digest }));
  uploaded.set(created.id, digest);
  return { status: done.status, id: created.id, sentBytes: sent };
}

/** 建一个很小的上传，用错的 sha256 完成：得到 422 和一条失败记录。 */
export async function triggerFailure(ctx, { runId }) {
  await asMaintainer(ctx);
  const data = Buffer.from(`real-chain ${runId}`);
  const created = await createUpload(ctx, { filename: `${runId}-fail.png`, contentType: "image/png", size: data.length });
  if (created.status !== 200) throw new Error(`create upload failed with status ${created.status}`);
  await ctx.request(`/api/uploads/${created.id}/parts/0`, binary(data));
  const done = await ctx.request(`/api/uploads/${created.id}/complete`, json({ sha256: "0".repeat(64) }));
  if (done.status !== 422) throw new Error(`expected 422 from complete, got ${done.status}`);
  return { id: created.id };
}

/** “运行状态”页的“检查 Claude 连接”：联调分支是 sandbox 模式，这是一次对测试工作区的真实调用。 */
export async function externalRoundtrip(ctx, { runId }) {
  await asMaintainer(ctx);
  const response = await ctx.request("/status/claude-check", json({ ref: `${runId}-ext` }));
  if (response.status !== 200) return { ok: false, ref: "" };
  const body = await response.json();
  return { ok: body.ok === true, ref: body.ref };
}

/** 换一个新会话重新登录，用正常入口读回上传。 */
export async function readBack(ctx, { kind, id }) {
  if (kind !== "upload") return { found: false };
  if (!reader) {
    const fresh = ctx.newSession();
    await signIn(fresh);
    reader = fresh;
  }
  const path = `/api/uploads/${encodeURIComponent(id)}`;
  const meta = await reader.request(`${path}/meta`);
  if (meta.status === 404) return { found: false };
  if (meta.status !== 200) throw new Error(`read meta failed with status ${meta.status}`);
  const { size, sha256: digest, status } = await meta.json();
  if (status !== "complete" || (uploaded.has(id) && uploaded.get(id) !== digest)) return { found: false };
  const file = await reader.request(path);
  return { found: file.status === 200 && Number(file.headers["content-length"]) === size };
}
