// 预审摘要与批量决定（M6B 2.24b）：把真正要你的事列成一张单子，逐项绑定提交号，在你自己的终端里批量决定。
//   node .ai/bin/approvals.mjs digest [--json] [--executor cloud|local] [--ledger <台账文件>]
//   node .ai/bin/approvals.mjs decide <digest.json> [--approve 1,3] [--reject 2] [--answer 4="<文字>"]
//   node .ai/bin/approvals.mjs read-decision --pr <n> [--json]
//   node .ai/bin/approvals.mjs override --child <PR 编号> [--lift]      # 叫停（或解除叫停）一个 fix/foundation-<序号> 的 PR，只在你自己的终端
//   node .ai/bin/approvals.mjs read-veto --pr <n> [--json]             # 退出 0 没叫停；10 叫停了；其余（2 用法错误或读不出）调用方当作读不出、不合
// 谁要你：搁置的决定（台账里 parked 的行、标题以 [需要你决定] 开头的 PR）；merge-gate.mjs 默认判定带 handoff: "maintainer" 的 PR（高保障档守卫为红的类别、
// 改护栏、发布和只改豁免文件的 PR，改档位与授权文件的 PR，以及只因新增生产迁移数超出授权上限而被自动合并拒绝的发布 PR；草稿也收，并标明现在能不能决定）；
// 待验收的地基草稿（只读提醒）。极简、标准档的 A、B 类和改豁免文件的 PR、总报告 PR 由合并入口审查后自动合并，不进这张单子。
// 合并项的证据只有一份：可信副本（origin/main 导出）里 merge-gate.mjs --as maintainer --expect-head --expect-target 的判定；通过后合并只经 merge-pr.sh --as-maintainer --sha <头>。
// 本脚本不直接调用任何合并接口，不运行工作树里的 merge-gate.mjs、review-record.mjs、release-preview.mjs、debt.mjs。
// decide 只能在你自己的终端里运行（标准输入、输出都是终端，并要输入摘要编号前 6 位）。本地版 AI 用你的登录，这只防失误、不防恶意。
// 决定评论固定三段：第一行标记（含 ticket=<人工单版本>），"决定：…"，"事项：…""推荐：…"（你在摘要里看到的那份人工单的快照）。恢复时只用这份快照，不再读 PR 正文里现在的人工单。
// read-decision 退出码：0 有可信的决定；1 没有；3 PR 头在决定之后变了，或 PR 正文里的人工单和你决定时看到的不是同一版（result 为 stale，staleReason 写哪一种）；
//   4 计划或配置在决定之后变了（result 照填，恢复前要重核）；2 用法错误或读取失败。获批的事项与推荐在返回值的 approved 里，打印的文字也带着它们。
// 叫停（搁置后自动处理，授权清单 A13；手册 3.5.4）：分支是 fix/foundation-<序号> 的 PR（提交服务自动开的子任务，也包括地基单独的迁移 PR），
//   你在终端运行 override 就在 PR 上写一条叫停评论。merge-pr.sh 合这种 PR 前（开头一次、拿到合并锁后调用合并接口前再一次）用可信副本里的
//   read-veto 查它：叫停了不合（退出 6 vetoed），读不出也不合（退出 5 veto-unreadable）。叫停不随换头过期，直到你 override --lift。
//   override 先拿同一把合并锁再写评论，所以它要么赶在合并之前，要么看到"已合并"：已合并的只记下叫停（撤不回，要撤回另做一次地基修订），
//   写完从 GitHub 读回来核对；现在 gh 登录的不是仓库管理员就不写（合并入口不认）。
//   提交服务读到叫停：那个子任务停下后原板块回到"等你决定"，这一批不再替它自动开子任务。
//   叫停防的是自动处理做错了事，不防恶意：有写权限的账号能删改别人的评论。所以改过的评论（叫停或解除）一律按叫停算。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { POLICY_FILES } from "../../.github/scripts/review-record.mjs";
import { GATE_END_TO_END_TIMEOUT_MS, GATE_MERGE_ENTRY_TIMEOUT_MS } from "../../.github/scripts/tier.mjs";
import { readLedger } from "./batch-state.mjs";
import { findLedger, rowsFromCloud, rowsFromLocal } from "./status.mjs";

// 与手册 3.1c 的 classId 逐项对应（测试核对）。改动含 docs/tier.md 或授权文件的 PR 先判 M；classId 认不出的一律 B。
export const CLASS_LETTER = Object.freeze({
  "type-sync": "A", "foundation-migration": "A", skin: "A", "main-sync": "A", "d1-intake": "A",
  "foundation-repair": "B", "locked-test-erratum": "B", "destructive-migration": "B", "main-maintenance": "B", release: "B",
});
export const LETTER_ORDER = Object.freeze(["M", "R", "B", "C", "D", "A"]);
export const TICKET_FIELDS = Object.freeze(["类别", "待决定事项", "推荐", "证据", "最迟决定时间", "暂缓时继续项", "恢复条件", "撤销办法"]);
export const UNWRITTEN = "（未写）";
export const MARKER_PREFIX = "<!-- maintainer-decision v1 ";
export const VETO_PREFIX = "<!-- maintainer-veto v1 ";
export const CHILD_BRANCH = /^fix\/foundation-[1-9][0-9]*$/;
const SHA40 = /^[0-9a-f]{40}$/;
const SKIP_BRANCH = [/^module\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, /^fix\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*-[1-9][0-9]*$/, /^report\//, /^approval\//];
const PLAN_PATHS = Object.freeze(["docs/plan.md", "docs/modules.json", "docs/tier.md", "docs/ops/authorizations.md", "e2e/acceptance/"]);

const clip = (text, length) => String(text ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim().slice(0, length);
const emptyTicket = () => Object.fromEntries(TICKET_FIELDS.map((name) => [name, UNWRITTEN]));

// ───────── 人工单（纯函数） ─────────

// 读 "## 人工单" 一节的八行：`- 类别：…`；缺的写（未写）。节到下一个二级标题为止；字段只认一次、顺序不限。
export function parseTicket(text) {
  const result = emptyTicket();
  const lines = String(text ?? "").split(/\r?\n/);
  const at = lines.findIndex((line) => /^## 人工单\s*$/.test(line));
  if (at < 0) return result;
  for (const line of lines.slice(at + 1)) {
    if (/^## /.test(line)) break;
    const match = /^- (类别|待决定事项|推荐|证据|最迟决定时间|暂缓时继续项|恢复条件|撤销办法)：\s*(.*\S)\s*$/.exec(line);
    if (match && result[match[1]] === UNWRITTEN) result[match[1]] = clip(match[2], 300);
  }
  return result;
}

const letterOfTicket = (ticket) => /^[MRABCD]/.exec(ticket["类别"] ?? "")?.[0] ?? null;

// 人工单版本 = 八个字段按固定顺序的 JSON 的 SHA-256 前 16 位。摘要里的人工单、决定时 PR 正文里的人工单、决定评论里记的版本，都用它比较。
export function ticketVersion(ticket) {
  return createHash("sha256").update(JSON.stringify(TICKET_FIELDS.map((name) => String(ticket?.[name] ?? UNWRITTEN)))).digest("hex").slice(0, 16);
}

// 类别字母：改动含授权文件或档位文件 → M（最先判断）；否则 CLASS_LETTER；认不出 → B。
export function letterFor({ classId, files = [] } = {}) {
  if (files.some((path) => POLICY_FILES.includes(path))) return "M";
  return CLASS_LETTER[classId] ?? "B";
}

const deadlineOf = (ticket) => {
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC$/.exec(ticket["最迟决定时间"] ?? "");
  const time = match ? Date.parse(match[1] + "T" + match[2] + ":00Z") : NaN;
  return Number.isFinite(time) ? time : null;
};

// 排序：已过最迟决定时间的在前，其次按类别 M、R、B、C、D、A，同类别里可决定的在前，再按最迟决定时间；待验收放最后；同序按编号。
export function sortItems(items, now) {
  const nowMs = Date.parse(now);
  const rank = (item) => {
    const deadline = deadlineOf(item.ticket);
    const letter = LETTER_ORDER.indexOf(item.letter);
    return [item.type === "acceptance" || item.type === "child" ? 1 : 0, deadline !== null && deadline < nowMs ? 0 : 1, letter < 0 ? 9 : letter, item.decidable === false ? 1 : 0, deadline ?? Infinity];
  };
  return [...items].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] < rb[i] ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

// 摘要编号 = 各项 JSON 的 SHA-256 前 12 位（项按已排好的顺序）。
export function digestId(items) {
  return createHash("sha256").update(JSON.stringify(items)).digest("hex").slice(0, 12);
}

export function renderItem(item, index) {
  const head = item.head ? " @" + item.head.slice(0, 7) : "";
  const t = item.ticket;
  if (item.type === "acceptance") return `${index}. [验收] acceptance PR #${item.pr}${head} 待验收：${item.title}（走 E2，在这里不能决定）`;
  if (item.type === "child") {
    const state = item.veto === "vetoed" ? "你已叫停，合并入口不会合它；要解除：node .ai/bin/approvals.mjs override --child " + item.pr + " --lift"
      : item.veto === "unreadable" ? "叫停状态读不出（合并入口这时也不合它）"
        : "合进去之前你都可以叫停：node .ai/bin/approvals.mjs override --child " + item.pr;
    return `${index}. [地基小改] PR #${item.pr}${head}（${clip(item.title, 60)}）AI 在处理，不用你决定｜${state}`;
  }
  const where = item.pr ? ` PR #${item.pr}${head}` : ` 台账 ${item.id}`;
  let line = `${index}. [${item.letter}] ${item.type}${where} 待决定：${t["待决定事项"]}｜推荐：${t["推荐"]}｜影响：${t["暂缓时继续项"]}｜撤销：${t["撤销办法"]}｜最迟：${t["最迟决定时间"]}`;
  if (item.type === "merge" && item.notReady === GATE_UNAVAILABLE) return `${index}. [${item.letter}] merge PR #${item.pr}${head} 判定核验不可用：${item.reason}，稍后重跑 digest（${clip(item.title, 60)}）`;
  if (item.type === "merge" && item.notReady === GATE_TIMEOUT) return `${index}. [${item.letter}] merge PR #${item.pr}${head} 判定超时，暂不可决定：合并判定在限时内没有返回（${clip(item.title, 60)}）；稍后重跑 digest`;
  if (item.type === "merge") {
    line += "｜原因：" + (item.reason === "migration-cap" ? "新增生产迁移超出 prodMigrationMaxFiles" : item.reason);
    line += item.decidable ? "｜可决定" : "｜暂不能决定：" + (item.notReady ?? "unknown");
  }
  if (item.draft) line += "｜草稿";
  if (item.error) line += "｜取数错误：" + item.error;
  return line;
}

export function renderDigest({ id, generatedAt, items, partial }) {
  const lines = [];
  if (partial) lines.push("台账不在这台机器上，只列 GitHub 上的事项；没有 PR 的搁置项在服务器上运行 `node .ai/bin/status.mjs` 查看");
  lines.push(`预审摘要 ${id}（${generatedAt}），共 ${items.length} 项`);
  items.forEach((item, i) => lines.push(renderItem(item, i + 1)));
  return lines.join("\n");
}

// ───────── 云端提醒 ─────────

const WINDOW_HOURS = /^(?:[01]\d|2[0-3])(?:,(?:[01]\d|2[0-3]))*$/;

// services: { notifyOnce, save, env, now, listItems }；窗口是环境变量 CEZ_APPROVAL_WINDOWS（逗号分隔的 UTC 小时）；没设什么也不做。
// 当前小时在窗口里、且账本里没有这个小时的键：调一次 listItems()，无论有没有事项都记下键（没有事项记 empty，避免主循环每 30 秒重查一次）；有事项才发通知。
export async function maybeNotifyDigest(ledger, services) {
  const windows = String(services.env?.CEZ_APPROVAL_WINDOWS ?? "").replace(/\s/g, "");
  if (!WINDOW_HOURS.test(windows)) return;
  const now = new Date(services.now);
  const hour = String(now.getUTCHours()).padStart(2, "0");
  if (!windows.split(",").includes(hour)) return;
  const key = "digest-" + now.toISOString().slice(0, 10) + "-" + hour;
  ledger.notices ??= {};
  if (Object.hasOwn(ledger.notices, key)) return;
  const listed = await services.listItems();
  const items = (Array.isArray(listed) ? listed : listed?.items ?? []).filter((item) => item.type !== "acceptance" && item.type !== "child");
  if (items.length === 0) {
    ledger.notices[key] = { status: "empty", at: services.now };
    services.save(ledger);
    return;
  }
  const count = Object.fromEntries(LETTER_ORDER.map((letter) => [letter, items.filter((item) => item.letter === letter).length]));
  const deadlines = items.map((item) => deadlineOf(item.ticket)).filter((value) => value !== null).sort((a, b) => a - b);
  const earliest = deadlines.length > 0 ? new Date(deadlines[0]).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "无";
  const text = `待你决定 ${items.length} 项（M ${count.M}、R ${count.R}、B ${count.B}、C ${count.C}、D ${count.D}、A ${count.A}），最早到期 ${earliest}。在你的电脑上运行 node .ai/bin/approvals.mjs digest 查看并批量决定。`.slice(0, 500);
  services.notifyOnce(ledger, key, "digest", text, services);
}

// ───────── 取数 ─────────

function ghJson(io, args) {
  const result = io.gh(args);
  if (!result || result.status !== 0) throw new Error("gh " + args.slice(0, 2).join(" ") + " failed");
  return JSON.parse(result.stdout);
}

// 候选：所有打开的同仓库 PR（含草稿）。只省掉"分支名是板块、报告、批准记录，改动列表完整（少于 100 个）、又没碰两个配置文件"的那些：分支名只用来省调用，不用来认类别。
function isCandidate(pr) {
  if (pr.isCrossRepository === true) return false;
  const files = Array.isArray(pr.files) ? pr.files.map((file) => file.path) : null;
  const complete = files !== null && files.length < 100;
  const byName = SKIP_BRANCH.some((pattern) => pattern.test(pr.headRefName ?? ""));
  return !(byName && complete && !files.some((path) => POLICY_FILES.includes(path)));
}

function lastJsonLine(text) {
  const line = String(text ?? "").trim().split("\n").filter(Boolean).pop() ?? "";
  try {
    const value = JSON.parse(line);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function baseItem(over) {
  return {
    id: "", type: "decision", pr: null, head: null, base: null, target: null, classId: null, reason: null, checks: null, draft: false, decidable: null, notReady: null,
    letter: "B", title: "", ticket: emptyTicket(), error: null, ...over,
  };
}

function readNote(io, branch, id) {
  if (!branch) return "";
  try {
    return String(io.git(["show", `origin/${branch}:docs/decisions/${id}.md`]));
  } catch {
    return "";
  }
}

// 判定超时（外层限时内没拿到结果）：不能静默跳过，否则维护者看不到本该由自己处理的合并项；列为暂不可决定，写明 PR 编号和原因。
const GATE_TIMEOUT = "gate-timeout";
function gateTimeoutItem(pr) {
  return baseItem({
    id: `pr-${pr.number}-merge`, type: "merge", pr: pr.number, head: pr.headRefOid, base: pr.baseRefName, draft: pr.isDraft === true, decidable: false, notReady: GATE_TIMEOUT,
    reason: GATE_TIMEOUT, error: "判定超时：合并判定在限时内没有返回，请稍后重跑 digest", title: clip(pr.title, 120), ticket: parseTicket(pr.body),
  });
}

// 判定本身没能完成核验（债务门超时或不可用、必需检查读不到、档位读不到、判定内部出错）：merge-gate.mjs 给 deny 且 handoff 为空，但这不是"不用你处理"，
// 而是"现在不知道要不要你处理"，不能像普通 deny 一样被过滤掉。列为暂不可决定，写明 PR 编号和原因。
// 其余 handoff 为空的 deny 原因（pr-not-open、head-changed、target-changed、behind、merge-conflict、unclassified、ordinary-path、review-invalid、evidence-missing、
// bad-migration、debt-blocking、debt-ledger-missing、debt-ledger-stale、release-check、approval-record-*、maintainer-config-mixed）是明确的结论：该由合并入口或作者处理，仍静默过滤。
const GATE_UNAVAILABLE = "gate-unavailable";
export const GATE_UNAVAILABLE_REASONS = Object.freeze(["debt-gate-unavailable", "required-checks-unavailable", "tier-unavailable", "gate-error"]);
function gateUnavailableItem(pr, reason) {
  return baseItem({
    id: `pr-${pr.number}-merge`, type: "merge", pr: pr.number, head: pr.headRefOid, base: pr.baseRefName, draft: pr.isDraft === true, decidable: false, notReady: GATE_UNAVAILABLE,
    reason, error: "判定核验不可用：" + reason + "，请稍后重跑 digest", title: clip(pr.title, 120), ticket: parseTicket(pr.body),
  });
}

// 取数部分：返回 { items（已排序）、sources、partial、mainSha }。ledger 可以是台账对象（云端提交服务传进来）、台账文件路径或 null（找本机的）。
// 某项取数失败只标这一项 error，其余照出。
export async function listPending({ executor, ledger = null, io } = {}) {
  const now = io.now();
  try {
    io.git(["fetch", "origin", "--prune"]);
  } catch {
    // 取不到就用本地已有的引用。
  }
  const mainSha = (() => {
    try {
      return String(io.git(["rev-parse", "--verify", "origin/main"])).trim();
    } catch {
      return null;
    }
  })();
  // 台账（读得到才读）
  let rows = null;
  let batch = null;
  try {
    if (ledger && typeof ledger === "object") {
      ({ rows, batch } = rowsFromCloud(ledger));
    } else {
      const found = typeof ledger === "string"
        ? { file: ledger, kind: ledger.endsWith(".json") ? "cloud" : "local", batch: ledger.replace(/^.*[\\/]/, "").replace(/-ledger\.md$/, "") }
        : findLedger({ io: { root: io.root, home: io.home, env: io.env }, options: { batch: null, project: null }, executor });
      if (found) ({ rows, batch } = found.kind === "cloud" ? rowsFromCloud(readLedger(found.file)) : rowsFromLocal(readFileSync(found.file, "utf8"), found.batch));
    }
  } catch {
    rows = null;
  }
  const partial = rows === null;
  const items = [];
  let prs = [];
  try {
    prs = ghJson(io, ["pr", "list", "--state", "open", "--limit", "200", "--json", "number,title,body,headRefName,headRefOid,baseRefName,isDraft,isCrossRepository,files"]);
  } catch (error) {
    items.push(baseItem({ id: "github", error: "读不到 GitHub 上的 PR：" + clip(error.message, 80), ticket: { ...emptyTicket(), 待决定事项: "GitHub 上的事项没取到，重新运行 digest" } }));
  }
  const byNumber = new Map(prs.map((pr) => [pr.number, pr]));
  const parkedRows = (rows ?? []).filter((row) => row.cls === "parked");
  // 决定项（有 PR）：标题以 [需要你决定] 开头的打开 PR，加台账里 parked 且有 PR 号的行。
  // 搁置后开了子任务、子任务还在做的板块（row.child）：AI 在处理，它的草稿 PR 先不算要你决定
  const handled = new Set((rows ?? []).filter((row) => row.child && row.prNumber !== null).map((row) => row.prNumber));
  const decisionPrs = new Set(prs.filter((pr) => String(pr.title ?? "").startsWith("[需要你决定]") && !handled.has(pr.number)).map((pr) => pr.number));
  for (const row of parkedRows) if (row.prNumber !== null) decisionPrs.add(row.prNumber);
  for (const number of decisionPrs) {
    const pr = byNumber.get(number);
    if (!pr) {
      items.push(baseItem({ id: `pr-${number}-decision`, pr: number, error: "PR 不在打开列表里（已关闭或已合并），到台账里确认这一行", ticket: { ...emptyTicket(), 待决定事项: "台账里搁置的 PR #" + number } }));
      continue;
    }
    const ticket = parseTicket(pr.body);
    items.push(baseItem({ id: `pr-${number}-decision`, pr: number, head: pr.headRefOid, base: pr.baseRefName, draft: pr.isDraft === true, title: clip(pr.title, 120), ticket, letter: letterOfTicket(ticket) ?? "B" }));
  }
  // 决定项（没有 PR）
  for (const row of parkedRows.filter((entry) => entry.prNumber === null)) {
    const ticket = parseTicket(readNote(io, row.branch, row.ref.split("@")[0]));
    items.push(baseItem({ id: `ledger-${batch}-${row.ref}-a${row.attempt ?? 1}`, title: row.ref, ticket, letter: letterOfTicket(ticket) ?? "B" }));
  }
  // 合并项：先让可信的默认判定认出"要你"的（handoff === "maintainer"），再用 --as maintainer 标记现在能不能决定。
  for (const pr of prs.filter(isCandidate)) {
    const id = `pr-${pr.number}-merge`;
    try {
      const first = io.runGate(["--pr", String(pr.number)]);
      if (first.timedOut) {
        items.push(gateTimeoutItem(pr));
        continue;
      }
      const gate = lastJsonLine(first.stdout);
      if (gate && gate.decision === "deny" && gate.handoff !== "maintainer" && GATE_UNAVAILABLE_REASONS.includes(gate.reason)) {
        items.push(gateUnavailableItem(pr, gate.reason));
        continue;
      }
      if (!gate || gate.decision !== "deny" || gate.handoff !== "maintainer") continue;
      const files = (pr.files ?? []).map((file) => file.path);
      const item = baseItem({
        id, type: "merge", pr: pr.number, head: gate.head ?? pr.headRefOid, base: pr.baseRefName, target: gate.target ?? null, classId: gate.classId ?? null,
        reason: gate.reason ?? null, checks: gate.checks ?? null, draft: pr.isDraft === true, title: clip(pr.title, 120), ticket: parseTicket(pr.body),
        letter: letterFor({ classId: gate.classId, files }),
      });
      const marked = io.runGate(["--pr", String(pr.number), "--as", "maintainer", "--expect-head", String(gate.head), "--expect-target", String(gate.target)]);
      const mark = marked.timedOut ? null : lastJsonLine(marked.stdout);
      item.maintainerCheck = { decision: mark?.decision ?? "unknown", reason: mark?.reason ?? (marked.timedOut ? GATE_TIMEOUT : "gate-unavailable") };
      item.decidable = mark?.decision === "allow";
      item.notReady = item.decidable ? null : item.maintainerCheck.reason;
      items.push(item);
    } catch (error) {
      items.push(baseItem({ id, type: "merge", pr: pr.number, head: pr.headRefOid, base: pr.baseRefName, draft: pr.isDraft === true, decidable: false, notReady: "error", error: clip(error.message, 80), title: clip(pr.title, 120) }));
    }
  }
  // 待验收（只读，不能在这里决定）
  for (const pr of prs.filter((entry) => entry.headRefName === "stage-0" && entry.isDraft === true && String(entry.title ?? "").startsWith("[待验收]"))) {
    items.push(baseItem({ id: `pr-${pr.number}-acceptance`, type: "acceptance", pr: pr.number, head: pr.headRefOid, base: pr.baseRefName, draft: true, title: clip(pr.title, 120), decidable: false, notReady: "acceptance" }));
  }
  // AI 在处理的地基小改（分支 fix/foundation-<序号>：搁置后自动开的子任务，或地基单独的迁移 PR）：只读，列出叫停命令和现在叫停了没有。
  // 已经作为决定项、合并项列出来的（要你决定、要你合并）不再列一遍
  const listedPrs = new Set(items.map((item) => item.pr).filter((value) => value !== null));
  for (const pr of prs.filter((entry) => entry.isCrossRepository !== true && CHILD_BRANCH.test(entry.headRefName ?? "") && !listedPrs.has(entry.number))) {
    let veto;
    try {
      veto = readVeto({ pr: pr.number, io }).state;
    } catch {
      veto = "unreadable";
    }
    items.push(baseItem({ id: `pr-${pr.number}-child`, type: "child", pr: pr.number, head: pr.headRefOid, base: pr.baseRefName, draft: pr.isDraft === true, title: clip(pr.title, 120), decidable: false, notReady: "child", letter: "A", veto }));
  }
  return { items: sortItems(items, now), sources: { ledger: rows === null ? null : batch, github: true }, partial, mainSha };
}

// ───────── 可信副本与默认 io ─────────

function runCapture(file, args, options) {
  const result = spawnSync(file, args, { encoding: "utf8", timeout: 120000, maxBuffer: 64 * 1024 * 1024, ...options, windowsHide: true });
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "", timedOut: result.error?.code === "ETIMEDOUT" };
}

// 主副本：git worktree list --porcelain 第一条（在池位里运行时也指向主副本）；读不出就用 git rev-parse --show-toplevel。
export function mainCopyOf(io) {
  const top = String(io.git(["rev-parse", "--show-toplevel"])).trim().replace(/\\/g, "/");
  const first = /^worktree (.+)$/m.exec(String(io.git(["worktree", "list", "--porcelain"])));
  return (first ? first[1].trim() : top).replace(/\\/g, "/");
}

// 每次运行从 origin/main 导出 .ai/bin 与 .github/scripts 到 git 公共目录下的新临时目录，先自检；返回 { dir, mainSha, cleanup }。
export function exportTrusted(root) {
  const run = (file, args, options = {}) => runCapture(file, args, { cwd: root, ...options });
  if (run("git", ["fetch", "--no-tags", "origin", "main"]).status !== 0) throw new Error("trusted-fetch");
  const mainSha = run("git", ["rev-parse", "--verify", "origin/main"]).stdout.trim();
  if (!SHA40.test(mainSha)) throw new Error("trusted-rev");
  const common = resolve(root, run("git", ["rev-parse", "--git-common-dir"]).stdout.trim());
  const dir = mkdtempSync(join(common, "trusted-"));
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  try {
    const archive = spawnSync("git", ["archive", "--format=tar", mainSha, ".ai/bin", ".github/scripts"], { cwd: root, maxBuffer: 256 * 1024 * 1024, timeout: 120000, windowsHide: true });
    if (archive.status !== 0) throw new Error("trusted-archive");
    const extract = spawnSync("tar", ["-x", "-C", dir.replace(/\\/g, "/")], { input: archive.stdout, maxBuffer: 1024 * 1024, timeout: 120000, windowsHide: true });
    if (extract.status !== 0) throw new Error("trusted-extract");
    if (run(process.execPath, [join(dir, ".github", "scripts", "merge-gate.mjs"), "--self-check"]).status !== 0) throw new Error("trusted-self-check");
  } catch (error) {
    cleanup();
    throw error;
  }
  return { dir, mainSha, cleanup };
}

// 真实的 io：所有 git、gh 调用都带 cwd: repo，不依赖进程的当前目录。测试和云端提交服务可以覆盖任何一项。
export function openApprovalsIo(repo, extra = {}) {
  const root = repo ?? process.cwd();
  let trusted = null;
  const io = {
    root, home: process.env.HOME ?? homedir(), env: process.env, now: () => new Date().toISOString(),
    git(args) {
      const result = runCapture("git", args, { cwd: root });
      if (result.status !== 0) throw Object.assign(new Error("git " + args[0] + " failed"), { status: result.status });
      return result.stdout;
    },
    gh: (args, options = {}) => runCapture("gh", args, { cwd: root, input: options.input }),
    trusted() {
      trusted ??= exportTrusted(root);
      return trusted;
    },
    // 外层限时与 merge-gate.mjs 里债务门的内层限时同出 tier.mjs 的一处预算（外层 = 内层全量核验 + 余量）；timeScale 只给测试缩小时间用。
    gateTimeoutMs: Math.max(1, Math.round(GATE_END_TO_END_TIMEOUT_MS / (extra.timeScale ?? 1))),
    // 合并入口一次运行里串行做两次判定（各带全量核验），外层限时 = 两次判定各一份 + 余量（同出 tier.mjs）。
    mergeTimeoutMs: Math.max(1, Math.round(GATE_MERGE_ENTRY_TIMEOUT_MS / (extra.timeScale ?? 1))),
    runGate: (args) => runCapture(process.execPath, [join(io.trusted().dir, ".github", "scripts", "merge-gate.mjs"), ...args], { cwd: root, timeout: io.gateTimeoutMs }),
    mergePrExists: () => existsSync(join(root, ".ai", "bin", "merge-pr.sh")),
    // 合并锁（override 用）：和本文件同一份副本里的 claim.mjs，在仓库根目录运行（它用这里的 gh 登录读写 ops-board）。
    claim: (args) => runCapture(process.execPath, [fileURLToPath(new URL("./claim.mjs", import.meta.url)), ...args], { cwd: root }),
    // merge-pr.sh --as-maintainer 要求标准输入、输出都是终端（防 AI 冒充维护者，不能放松），所以这里把终端原样交给它（stdio: inherit），不接管道；
    // 读不到它的标准输出，结果行靠 MERGE_PR_RESULT_FILE 另存一份取回。超时只表示"结果未确认"，不当作合并成功。
    runMergePr(args) {
      const dir = mkdtempSync(join(io.tmpDir ?? tmpdir(), "approvals-merge-"));
      const resultFile = join(dir, "result.jsonl").replace(/\\/g, "/");
      try {
        const result = spawnSync("bash", [join(root, ".ai", "bin", "merge-pr.sh"), ...args], {
          cwd: root, stdio: "inherit", env: { ...process.env, MERGE_PR_RESULT_FILE: resultFile }, timeout: io.mergeTimeoutMs,
          windowsHide: true,
        });
        let stdout = "";
        try {
          stdout = readFileSync(resultFile, "utf8");
        } catch {
          stdout = "";
        }
        return { status: result.status ?? 1, stdout, timedOut: result.error?.code === "ETIMEDOUT" };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    isTTY: () => Boolean(process.stdin.isTTY && process.stdout.isTTY),
    ask: (prompt) => new Promise((resolveAnswer) => {
      process.stdout.write(prompt);
      process.stdin.setEncoding("utf8");
      process.stdin.once("data", (data) => {
        process.stdin.pause();
        resolveAnswer(String(data).trim());
      });
    }),
    print: (line) => process.stdout.write(line + "\n"),
    err: (line) => process.stderr.write(line + "\n"),
    close() {
      trusted?.cleanup();
      trusted = null;
    },
    ...extra,
  };
  return io;
}

// ───────── digest ─────────

const stamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

function safeExecutor(io) {
  try {
    const text = readFileSync(join(io.root, ".ai", "executor"), "utf8").trim();
    return text === "cloud" || text === "local" ? text : "local";
  } catch {
    return "local";
  }
}

const mkdirP = (io, path) => (io.mkdir ? io.mkdir(path) : mkdirSync(path, { recursive: true }));
const writeText = (io, path, text) => (io.writeFile ? io.writeFile(path, text) : writeFileSync(path, text));

async function runDigest(options, io) {
  const generatedAt = io.now();
  const listed = await listPending({ executor: options.executor ?? safeExecutor(io), ledger: options.ledger ?? null, io });
  const id = digestId(listed.items);
  const digest = { id, generatedAt, mainSha: listed.mainSha, partial: listed.partial, sources: listed.sources, items: listed.items };
  const dir = join(mainCopyOf(io), "local", "approvals");
  const file = join(dir, "digest-" + stamp(generatedAt) + ".json");
  mkdirP(io, dir);
  writeText(io, file, JSON.stringify(digest, null, 2) + "\n");
  io.print(options.json ? JSON.stringify(digest, null, 2) : renderDigest({ id, generatedAt, items: listed.items, partial: listed.partial }));
  if (!options.json) io.print("摘要文件：" + file);
  return 0;
}

// ───────── decide ─────────

const NOT_READY_TEXT = {
  "maintainer-config-mixed": "配置文件和别的改动混在一个 PR 里：拆成只改配置文件的 PR",
  [GATE_TIMEOUT]: "判定超时，暂不可决定：合并判定在限时内没有返回，稍后重跑 digest",
  [GATE_UNAVAILABLE]: "判定核验不可用，暂不可决定：稍后重跑 digest",
  "merge-entry-timeout": "合并入口在限时内没有返回，合并结果未确认：先到 PR 页面看是否已合并；没合并就稍后重跑 digest 再决定（合并入口重跑是安全的）",
  "approval-record-conflict": "同一个 PR、同一目标的批准记录已经在 main 上、绑的是旧头，不能再追加：关闭这个 PR，从当前头另开一个新 PR（新编号就是新键）",
};

function parseIndexList(text) {
  const list = String(text).split(",").map((part) => part.trim());
  return list.every((part) => /^[1-9][0-9]*$/.test(part)) ? list.map(Number) : null;
}

function parseDecideArgs(argv) {
  const [file, ...rest] = argv;
  if (!file || file.startsWith("--")) return { error: "用法：decide <digest.json> [--approve 1,3] [--reject 2] [--answer 4=\"<文字>\"]" };
  const approve = [];
  const reject = [];
  const answer = new Map();
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    const value = rest[++i];
    if (value === undefined) return { error: flag + " 需要一个值" };
    if (flag === "--approve" || flag === "--reject") {
      const list = parseIndexList(value);
      if (list === null) return { error: flag + " 的序号只能是逗号分隔的正整数" };
      (flag === "--approve" ? approve : reject).push(...list);
    } else if (flag === "--answer") {
      const match = /^([1-9][0-9]*)=([\s\S]+)$/.exec(value);
      if (!match) return { error: "--answer 的写法是 序号=\"文字\"" };
      answer.set(Number(match[1]), match[2].trim().slice(0, 500));
    } else return { error: "不认识的参数：" + clip(flag, 40) };
  }
  const all = [...approve, ...reject, ...answer.keys()];
  if (all.length === 0) return { error: "至少选一项：--approve、--reject 或 --answer" };
  if (new Set(all).size !== all.length) return { error: "同一项只能选一次" };
  return { file, approve, reject, answer };
}

// 现在的 PR：头提交号与人工单版本一次读出（同一次 gh 调用，不让头和正文各读一次）。
function currentPr(io, number) {
  const result = io.gh(["pr", "view", String(number), "--json", "headRefOid,state,body"]);
  if (!result || result.status !== 0) throw new Error("读不到 PR #" + number);
  const view = JSON.parse(result.stdout);
  return { head: view.headRefOid, ticket: ticketVersion(parseTicket(view.body)) };
}

function repoName(io) {
  const result = io.gh(["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"]);
  const text = String(result?.stdout ?? "").trim();
  if (result?.status !== 0 || !/^[\w.-]+\/[\w.-]+$/.test(text)) throw new Error("读不到仓库名");
  return text;
}

function postComment(io, number, body) {
  const dir = mkdtempSync(join(io.tmpDir ?? process.env.TMPDIR ?? process.env.TEMP ?? process.env.TMP ?? "/tmp", "approvals-"));
  try {
    const file = join(dir, "body.md");
    writeFileSync(file, body);
    const result = io.gh(["pr", "comment", String(number), "--body-file", file]);
    if (!result || result.status !== 0) throw new Error("评论没发出去（gh pr comment 退出 " + (result?.status ?? "?") + "）");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function decideMerge(io, item) {
  if (item.decidable !== true) return { result: "not-ready", reason: item.notReady === GATE_UNAVAILABLE ? NOT_READY_TEXT[GATE_UNAVAILABLE] + "（" + item.reason + "）" : item.notReady ?? "not-decidable" };
  let run;
  try {
    run = io.runGate(["--pr", String(item.pr), "--as", "maintainer", "--expect-head", item.head, "--expect-target", item.target]);
  } catch (error) {
    return { result: "not-ready", reason: "取证据失败：" + clip(error.message, 80), hint: "请在 GitHub 网页上核对后合并这个 PR" };
  }
  if (run.timedOut) return { result: "not-ready", reason: NOT_READY_TEXT[GATE_TIMEOUT] };
  const gate = lastJsonLine(run.stdout);
  if (run.status === 2 && gate === null) return { result: "not-ready", reason: "可信副本里的 merge-gate.mjs 太旧", hint: "请在 GitHub 网页上核对后合并这个 PR" };
  const reason = gate?.reason ?? "gate-unavailable";
  if (gate?.decision !== "allow") {
    if (reason === "head-changed" || reason === "target-changed") return { result: "stale", reason };
    if (reason === "approval-record-missing") {
      return { result: "not-ready", reason, hint: "生成批准记录：node .github/scripts/release-preview.mjs --pr " + item.pr + " --print-approval（你生成并合入记录后重跑）" };
    }
    return { result: "not-ready", reason: NOT_READY_TEXT[reason] ?? reason };
  }
  if (!io.mergePrExists()) return { result: "not-merged", reason: "no merge entry", hint: "请在 GitHub 网页上核对后合并这个 PR" };
  const merged = io.runMergePr([String(item.pr), "--as-maintainer", "--sha", item.head]);
  if (merged.timedOut) return { result: "not-merged", reason: NOT_READY_TEXT["merge-entry-timeout"] };
  const last = lastJsonLine(merged.stdout);
  if (merged.status === 0) {
    return {
      result: "merged", reason: item.reason ?? null,
      hint: item.reason === "migration-cap"
        ? "发布已合并；生产迁移不会自动执行，同一提交的 e2e 已绿后由你触发 migrate.yml 的生产模式（附录 B.5；你触发的不受 prodMigrationMaxFiles 限制）" : undefined,
    };
  }
  if (merged.status === 5) return { result: "waiting", reason: last?.reason ?? "waiting", next: last?.next ?? null };
  if (merged.status === 1 && last?.reason === "approval-record-conflict") return { result: "not-ready", reason: NOT_READY_TEXT["approval-record-conflict"] };
  return { result: "failed", reason: last?.reason ?? "exit-" + merged.status, next: last?.next ?? null, exit: merged.status };
}

async function runDecide(argv, io) {
  const parsed = parseDecideArgs(argv);
  if (parsed.error) {
    io.err("approvals: " + parsed.error);
    return 2;
  }
  if (!io.isTTY()) {
    io.err("approvals: 请在你自己的终端运行（标准输入、输出都要是终端）。");
    return 2;
  }
  let digest;
  try {
    digest = JSON.parse(readFileSync(parsed.file, "utf8"));
    if (!/^[0-9a-f]{12}$/.test(digest.id ?? "") || !Array.isArray(digest.items) || digestId(digest.items) !== digest.id) throw new Error("bad");
  } catch {
    io.err("approvals: 摘要文件读不出，或内容与摘要编号对不上；重新运行 digest。");
    return 2;
  }
  const chosen = [];
  for (const [list, kind] of [[parsed.approve, "approve"], [parsed.reject, "reject"], [[...parsed.answer.keys()], "answer"]]) {
    for (const index of list) {
      const item = digest.items[index - 1];
      if (!item) {
        io.err("approvals: 没有第 " + index + " 项。");
        return 2;
      }
      chosen.push({ index, kind, item, text: kind === "answer" ? parsed.answer.get(index) : null });
    }
  }
  chosen.sort((a, b) => a.index - b.index);
  for (const entry of chosen) {
    io.print(`${entry.index}. ${entry.kind === "approve" ? "采用/合并" : entry.kind === "reject" ? "不做/不合并" : "回答：" + entry.text} ← ${renderItem(entry.item, entry.index).slice(0, 200)}`);
  }
  const code = await io.ask("请输入摘要编号前 6 位确认（" + digest.id.slice(0, 6) + "）：");
  if (code !== digest.id.slice(0, 6)) {
    io.err("approvals: 确认码不符，没有做任何事。");
    return 2;
  }
  const results = [];
  let repo = null;
  let plan = null;
  for (const { index, kind, item, text } of chosen) {
    let fresh = null;
    const out = { index, id: item.id, type: item.type, choice: kind, result: null, reason: null };
    try {
      if (item.type === "acceptance") {
        out.result = "not-ready";
        out.reason = "待验收只读，走 E2";
      } else if (item.type === "child") {
        out.result = "not-ready";
        out.reason = "AI 在处理的地基小改不在这里决定；要叫停：node .ai/bin/approvals.mjs override --child " + item.pr;
      } else if (item.pr === null) {
        out.result = "recorded";
        out.reason = "没有 PR，决定只记在 decided 文件里，在服务器上按恢复命令处理";
        out.decision = kind === "approve" ? "采用推荐" : kind === "reject" ? "不做" : text;
      } else if ((fresh = currentPr(io, item.pr)).head !== item.head) {
        out.result = "stale";
        out.reason = "head-changed";
      } else if (fresh.ticket !== ticketVersion(item.ticket)) {
        out.result = "stale";
        out.reason = "ticket-changed";
      } else if (item.type === "merge" && kind === "answer") {
        out.result = "not-ready";
        out.reason = "合并项只接受 --approve 或 --reject";
      } else if (item.type === "merge" && kind === "approve") {
        const { hint, ...rest } = decideMerge(io, item);
        Object.assign(out, rest);
        if (hint) io.print(hint);
      } else {
        repo ??= repoName(io);
        plan ??= (() => {
          try {
            io.git(["fetch", "--no-tags", "origin", "main"]);
          } catch {
            // 用本地已有的 origin/main。
          }
          return String(io.git(["rev-parse", "--verify", "origin/main"])).trim();
        })();
        const line2 = item.type === "merge" ? "决定：不合并" : kind === "approve" ? "决定：采用推荐" : kind === "reject" ? "决定：不做，按'暂缓时继续项'继续" : "决定：" + clip(text, 500);
        // 决定评论带着你在摘要里看到的事项、推荐和人工单版本：恢复时只认这份快照（PR 正文之后被改，也不会变成"采用现在的推荐"）。
        const snapshot = `事项：${clip(item.ticket["待决定事项"], 300)}\n推荐：${clip(item.ticket["推荐"], 300)}\n`;
        postComment(io, item.pr, `${MARKER_PREFIX}repo=${repo} pr=${item.pr} sha=${item.head} item=${item.id} kind=${item.type} plan=${plan} ticket=${ticketVersion(item.ticket)} -->\n${line2}\n${snapshot}`);
        out.result = "commented";
      }
    } catch (error) {
      out.result = "failed";
      out.reason = clip(error.message, 120);
    }
    results.push(out);
    io.print(`${index}. ${out.result}${out.reason ? "：" + out.reason : ""}`);
  }
  const dir = join(mainCopyOf(io), "local", "approvals");
  mkdirP(io, dir);
  const file = join(dir, "decided-" + stamp(io.now()) + ".json");
  writeText(io, file, JSON.stringify({ digest: digest.id, decidedAt: io.now(), results }, null, 2) + "\n");
  io.print("结果：" + file);
  io.print(safeExecutor(io) === "cloud" ? "下一步：在服务器上用账本命令（ledger.sh）恢复这些条目。" : "下一步：用同一个批次名续做（.ai/goals/module.md 第六节）。");
  return 0;
}

// ───────── read-decision ─────────

function parseMarker(body, prefix = MARKER_PREFIX) {
  const first = String(body ?? "").split("\n")[0].trim();
  if (!first.startsWith(prefix) || !first.endsWith(" -->")) return null;
  const fields = {};
  for (const token of first.slice(prefix.length, -4).trim().split(/\s+/)) {
    const at = token.indexOf("=");
    if (at > 0) fields[token.slice(0, at)] = token.slice(at + 1);
  }
  return fields;
}

// PR 上的全部评论（按时间先后）；任何一页读不出都抛错。
function listComments(io, repo, pr) {
  const comments = [];
  for (let page = 1; page <= 20; page++) {
    const list = ghJson(io, ["api", `repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`]);
    if (!Array.isArray(list)) throw new Error("PR #" + pr + " 的评论读不出");
    comments.push(...list);
    if (list.length < 100) break;
  }
  return comments;
}

// ───────── 叫停（read-veto、override）─────────

// 谁是管理员：不是协作者（404）算不是；别的读取失败抛错（叫停读取失败即拒）。
function adminChecker(io, repo) {
  const cache = new Map();
  return (login) => {
    if (!cache.has(login)) {
      const result = io.gh(["api", `repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`]);
      if (!result || result.status !== 0) {
        if (!/HTTP 404/.test(String(result?.stderr ?? ""))) throw new Error("读不到 " + clip(login, 40) + " 的权限");
        cache.set(login, false);
      } else {
        let permission;
        try {
          permission = JSON.parse(result.stdout).permission;
        } catch {
          throw new Error("读不出 " + clip(login, 40) + " 的权限");
        }
        cache.set(login, permission === "admin");
      }
    }
    return cache.get(login);
  };
}

// 这个 PR 现在有没有被你叫停：管理员写的叫停、解除评论里最新的一条算数。返回 { vetoed, state: none|vetoed|lifted, at, by }；读不出抛错。
// 开发账号有写权限就能改别人的评论：改过的叫停照样算叫停；改过的解除也按叫停算（它可能原来是一条叫停）。
export function readVeto({ pr, io }) {
  const repo = repoName(io);
  const isAdmin = adminChecker(io, repo);
  let state = "none";
  let at = null;
  let by = null;
  for (const comment of listComments(io, repo, pr)) {
    const marker = parseMarker(comment?.body, VETO_PREFIX);
    if (!marker || marker.repo !== repo || marker.pr !== String(pr) || !["veto", "lift"].includes(marker.action)) continue;
    const login = comment?.user?.login;
    if (typeof login !== "string" || !isAdmin(login)) continue;
    const edited = comment.updated_at !== comment.created_at;
    state = marker.action === "lift" && !edited ? "lifted" : "vetoed";
    at = comment.created_at ?? null;
    by = login;
  }
  return { vetoed: state === "vetoed", state, at, by };
}

const shortSha = (sha) => String(sha ?? "").slice(0, 7);
const pause = (io, ms) => (io.sleep ? io.sleep(ms) : new Promise((resolveWait) => setTimeout(resolveWait, ms)));
export const confirmCode = (parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 6);

function viewChild(io, number) {
  const result = io.gh(["pr", "view", String(number), "--json", "number,state,title,headRefName,headRefOid,baseRefName,isDraft,isCrossRepository"]);
  if (!result || result.status !== 0) throw new Error("读不到 PR #" + number);
  return JSON.parse(result.stdout);
}

const vetoBody = (repo, pr, action, head) => `${VETO_PREFIX}repo=${repo} pr=${pr} action=${action} sha=${head} -->\n` +
  (action === "veto" ? "决定：叫停，不合并（approvals.mjs override）\n" : "决定：解除叫停（approvals.mjs override --lift）\n");

// 取合并锁（claim.mjs，与 merge-pr.sh 同一把）：被占着（退出 3）、看板一时读写冲突或连不上（busy、unreachable）就每 15 秒再试，最多 4 分钟。
// 别的失败（权限、规则集、看板格式）不再试，返回 { token: null, error }；一直被占返回 { busy: true }。
async function takeMergeLock(io, base, pr, head) {
  for (let round = 0; round < 16; round++) {
    const result = io.claim(["lock-merge", "--base", base, "--pr", String(pr), "--holder", "session:override", "--head", head]);
    if (result.status === 0 && /^\S+$/.test(result.stdout.trim())) return { token: result.stdout.trim() };
    const kind = String(result.stderr ?? "").split("\n")[0].trim();
    if (result.status !== 3 && !(result.status === 1 && /^(busy|unreachable)\b/.test(kind))) return { token: null, error: clip(kind || "exit " + result.status, 80) };
    if (round === 0) io.print(result.status === 3 ? "有合并正在进行（合并锁被占着），等它做完……" : "合并锁一时拿不到（" + clip(kind, 40) + "），再试……");
    await pause(io, 15000);
  }
  return { busy: true };
}

// 写完叫停或解除，从 GitHub 读回来核对：合并入口只认管理员写的、读得到的那一条。
function confirmed(io, number, want) {
  try {
    return readVeto({ pr: number, io }).state === want;
  } catch {
    return false;
  }
}

async function runOverride(argv, io) {
  const at = argv.indexOf("--child");
  const number = /^[1-9][0-9]{0,8}$/.test(argv[at + 1] ?? "") ? Number(argv[at + 1]) : null;
  const lift = argv.includes("--lift");
  const strays = argv.filter((arg, i) => arg !== "--child" && arg !== "--lift" && argv[i - 1] !== "--child");
  if (at < 0 || number === null || strays.length > 0) {
    io.err("approvals: 用法：override --child <PR 编号> [--lift]");
    return 2;
  }
  if (!io.isTTY()) {
    io.err("approvals: 请在你自己的终端运行（标准输入、输出都要是终端）。");
    return 2;
  }
  const repo = repoName(io);
  let pr = viewChild(io, number);
  if (pr.isCrossRepository === true || !CHILD_BRANCH.test(pr.headRefName ?? "")) {
    io.err(`approvals: PR #${number} 不是地基小改的 PR（分支 ${clip(pr.headRefName, 60)} 不是 fix/foundation-<序号>），这里叫停不了。`);
    return 2;
  }
  // 合并入口只认仓库管理员写的叫停：先看现在 gh 登录的是不是管理员，免得写了不算数
  let veto;
  try {
    const me = ghJson(io, ["api", "user"])?.login;
    if (typeof me !== "string" || !adminChecker(io, repo)(me)) {
      io.err(`approvals: 你现在的 gh 登录（${clip(me, 40)}）不是这个仓库的管理员，合并入口不认它写的叫停：用你自己的账号登录 gh（gh auth login）再运行。`);
      return 2;
    }
    veto = readVeto({ pr: number, io });
  } catch (error) {
    io.err("approvals: 读不出这个 PR 现在有没有叫停（" + clip(error.message, 80) + "）：稍后重跑。");
    return 2;
  }
  const base = pr.baseRefName;
  const title = clip(pr.title, 80);
  const merged = pr.state === "MERGED";
  const mergedText = `它已经合进 ${base}，这条命令撤不回。要撤回这次改动，当作一次新的地基修订来做：开一个 AI 会话，告诉它要撤回 PR #${number} 的改动（不要在 GitHub 上点 Revert：那样开出来的分支名合并入口认不出）。已经用上这次改动、正在接着做的板块照常做。`;
  if (lift && !veto.vetoed) {
    io.print(`PR #${number} 没有叫停，不用解除。`);
    return 0;
  }
  if (!lift && veto.vetoed) {
    io.print(`PR #${number} 已经叫停过（${veto.at}）。` + (merged ? mergedText : `合并入口不会合它。要解除：node .ai/bin/approvals.mjs override --child ${number} --lift`));
    return 0;
  }
  const action = lift ? "lift" : merged ? "record" : "veto";
  io.print(action === "lift" ? `解除对 PR #${number}（${title}）的叫停：合并入口又可以合它。`
    : action === "veto" ? `叫停 PR #${number}（${title}，头 ${shortSha(pr.headRefOid)}）：合并入口不再合它。它是子任务的话，停下后原板块回到"等你决定"，这一批不再替那个板块自动开子任务。`
      : `PR #${number}（${title}）已经合进 ${base}：只记下叫停，这一批不再替那个板块自动开子任务。`);
  const code = confirmCode([repo, number, pr.headRefOid, action]);
  if ((await io.ask(`请输入确认码（${code}）：`)) !== code) {
    io.err("approvals: 确认码不符，没有做任何事。");
    return 2;
  }
  if (action === "lift") {
    postComment(io, number, vetoBody(repo, number, "lift", pr.headRefOid));
    if (!confirmed(io, number, "lifted")) {
      io.err(`approvals: 解除评论写上了，但读回来还是叫停（读不到，或有更新的叫停）：到 PR #${number} 页面看一眼再重跑。`);
      return 1;
    }
    io.print(`已解除。合并入口下次合它时不再拦；它的子任务已经停下的话，原板块在"等你决定"，按那条通知里的办法处理。`);
    return 0;
  }
  if (action === "record") {
    postComment(io, number, vetoBody(repo, number, "veto", pr.headRefOid));
    if (!confirmed(io, number, "vetoed")) {
      io.err(`approvals: 叫停评论写上了，但读不回来：稍后重跑同一条命令核对。`);
      return 1;
    }
    io.print("已记下叫停。" + mergedText);
    return 0;
  }
  const lock = await takeMergeLock(io, base, number, pr.headRefOid);
  if (lock.busy) {
    io.err("approvals: 合并锁一直拿不到（等了 4 分钟）：过几分钟重跑同一条命令。什么也没做。");
    return 3;
  }
  try {
    // 拿到锁以后重读：确认前那一刻合进去了的，不写叫停，让你重跑（重跑会按"已合并"处理）
    pr = viewChild(io, number);
    if (pr.state === "MERGED") {
      io.err(`approvals: PR #${number} 在你确认的时候已经合进去了：重跑同一条命令，按"已合并"处理。`);
      return 3;
    }
    postComment(io, number, vetoBody(repo, number, "veto", pr.headRefOid));
    // 转回草稿只为在网页上看得出；叫停以评论为准（合并入口会把草稿转就绪）
    if (pr.state === "OPEN" && pr.isDraft !== true) io.gh(["pr", "ready", String(number), "--undo"]);
  } finally {
    if (lock.token) io.claim(["unlock-merge", "--base", base, "--token", lock.token]);
  }
  if (!confirmed(io, number, "vetoed")) {
    io.err(`approvals: 叫停评论写上了，但读不回来，合并入口可能看不到它：稍后重跑同一条命令核对。`);
    return 1;
  }
  if (!lock.token) {
    // 没拿到锁：这一刻要是正好有合并拿着锁、已经查过叫停，它可能照样合进去。重跑一次就知道（已合并的会提示你）。
    io.err(`approvals: 叫停已写上，但没拿到合并锁（${lock.error}），确认不了它没赶在叫停之前合进去：过两分钟重跑同一条命令核对。`);
    return 4;
  }
  io.print(`已叫停 PR #${number}。它是子任务的话会在走到合并那一步时停下，原板块回到"等你决定"，提交服务会发通知。要解除：node .ai/bin/approvals.mjs override --child ${number} --lift`);
  return 0;
}

// 取 PR 评论里最新一条可信的决定：作者对本仓库有管理员权限，标记里的 repo、pr 与当前仓库、PR 相同。返回 { code, value }。
export function readDecision({ pr, io }) {
  const none = { result: "none", decision: null, item: null, kind: null, decidedAt: null, sha: null, plan: null, planChanged: false };
  const repo = repoName(io);
  const comments = listComments(io, repo, pr);
  const permissions = new Map();
  const isAdmin = (login) => {
    if (!permissions.has(login)) {
      const result = io.gh(["api", `repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`]);
      let admin = false;
      try {
        admin = result.status === 0 && JSON.parse(result.stdout).permission === "admin";
      } catch {
        admin = false;
      }
      permissions.set(login, admin);
    }
    return permissions.get(login);
  };
  const trusted = [];
  for (const comment of comments) {
    const marker = parseMarker(comment?.body);
    if (!marker || marker.repo !== repo || marker.pr !== String(pr) || !SHA40.test(marker.sha ?? "") || !SHA40.test(marker.plan ?? "")) continue;
    if (!/^[0-9a-f]{16}$/.test(marker.ticket ?? "")) continue;
    // 第三、四行是决定时的事项与推荐快照；缺了这两行的评论（旧格式或手写的）不当作可信的决定。
    const lines = String(comment.body).split("\n");
    const matter = /^事项：(.*\S)\s*$/.exec(lines[2] ?? "")?.[1];
    const recommendation = /^推荐：(.*\S)\s*$/.exec(lines[3] ?? "")?.[1];
    if (matter === undefined || recommendation === undefined) continue;
    if (typeof comment.user?.login !== "string" || !isAdmin(comment.user.login)) continue;
    trusted.push({ comment, marker, approved: { matter: clip(matter, 300), recommendation: clip(recommendation, 300), ticket: marker.ticket } });
  }
  if (trusted.length === 0) return { code: 1, value: none };
  const { comment, marker, approved } = trusted[trusted.length - 1];
  const text = /^决定：(.+)$/.exec((String(comment.body).split("\n")[1] ?? "").trim())?.[1] ?? "";
  const result = text === "采用推荐" ? "adopted" : text === "不做，按'暂缓时继续项'继续" || text === "不合并" ? "rejected" : "answered";
  const value = { result, decision: clip(text, 500), item: marker.item ?? null, kind: marker.kind ?? null, decidedAt: comment.created_at ?? null, sha: marker.sha, plan: marker.plan, planChanged: false, approved };
  // PR 变了就不再认这份决定：头提交号变了，或 PR 正文里现在的人工单不是你决定时看到的那一版（提交号不变，正文也能被改）。
  const now = currentPr(io, pr);
  if (marker.sha !== now.head) return { code: 3, value: { ...value, result: "stale", staleReason: "head-changed" } };
  if (marker.ticket !== now.ticket) return { code: 3, value: { ...value, result: "stale", staleReason: "ticket-changed" } };
  let changed = true;
  try {
    changed = String(io.git(["diff", "--name-only", marker.plan, "origin/main", "--", ...PLAN_PATHS])).trim() !== "";
  } catch {
    changed = true;
  }
  value.planChanged = changed;
  return { code: changed ? 4 : 0, value };
}

// ───────── 入口 ─────────

export async function main(argv = process.argv.slice(2), io = openApprovalsIo()) {
  const [command, ...rest] = argv;
  try {
    if (command === "digest") {
      const options = { json: false, executor: null, ledger: null };
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === "--json") options.json = true;
        else if ((rest[i] === "--executor" || rest[i] === "--ledger") && rest[i + 1] !== undefined) options[rest[i].slice(2)] = rest[++i];
        else {
          io.err("approvals: 用法：digest [--json] [--executor cloud|local] [--ledger <台账文件>]");
          return 2;
        }
      }
      if (options.executor !== null && !["cloud", "local"].includes(options.executor)) {
        io.err("approvals: --executor 只能是 cloud 或 local");
        return 2;
      }
      return await runDigest(options, io);
    }
    if (command === "decide") return await runDecide(rest, io);
    if (command === "override") return await runOverride(rest, io);
    if (command === "read-veto") {
      const at = rest.indexOf("--pr");
      const number = /^[1-9][0-9]{0,8}$/.test(rest[at + 1] ?? "") ? Number(rest[at + 1]) : null;
      const strays = rest.filter((arg, i) => arg !== "--json" && arg !== "--pr" && rest[i - 1] !== "--pr");
      if (at < 0 || number === null || strays.length > 0) {
        io.err("approvals: 用法：read-veto --pr <n> [--json]");
        return 2;
      }
      const value = readVeto({ pr: number, io });
      io.print(rest.includes("--json") ? JSON.stringify(value) : value.vetoed ? `PR #${number} 叫停了（${value.at}）` : `PR #${number} 没有叫停`);
      return value.vetoed ? 10 : 0;
    }
    if (command === "read-decision") {
      const at = rest.indexOf("--pr");
      const number = /^[1-9][0-9]{0,8}$/.test(rest[at + 1] ?? "") ? Number(rest[at + 1]) : null;
      const strays = rest.filter((arg, i) => arg !== "--json" && arg !== "--pr" && rest[i - 1] !== "--pr");
      if (at < 0 || number === null || strays.length > 0) {
        io.err("approvals: 用法：read-decision --pr <n> [--json]");
        return 2;
      }
      const { code, value } = readDecision({ pr: number, io });
      if (rest.includes("--json")) io.print(JSON.stringify(value));
      else if (value.result === "none") io.print("没有可信的决定");
      else {
        // 恢复时照这里打印的事项与推荐做（决定时你看到的那一份），不要重读 PR 正文里的人工单。
        const snapshot = `事项：${value.approved.matter}；${value.result === "adopted" ? "采用的推荐" : "当时的推荐"}：${value.approved.recommendation}`;
        const stale = value.result === "stale" ? (value.staleReason === "ticket-changed" ? "；PR 正文里的人工单已改，决定作废" : "；PR 头已变，决定作废") : "";
        io.print(`${value.decision}｜${snapshot}（决定于 ${value.decidedAt}，计划提交 ${String(value.plan).slice(0, 7)}，人工单版本 ${value.approved.ticket.slice(0, 8)}${stale}${value.result !== "stale" && value.planChanged ? "；计划或配置在决定之后变过，恢复前先重核" : ""}）`);
      }
      return code;
    }
    io.err("approvals: 用法：approvals.mjs digest|decide|read-decision|override|read-veto（见文件头）");
    return 2;
  } catch (error) {
    io.err("approvals: " + clip(error?.message ?? error, 200));
    return 2;
  } finally {
    io.close?.();
  }
}

function isEntryPoint() {
  try {
    return Boolean(process.argv[1]) && realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) main().then((code) => { process.exitCode = code; });
