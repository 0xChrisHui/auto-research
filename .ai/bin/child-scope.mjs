// 子任务图（foundation-revision.yaml）推送前的核对：node .ai/bin/child-scope.mjs
// 这个分支（fix/foundation-<n>）相对交付分支的改动，要恰好是提交服务派发时定的那一种（说明卡 <公共 git 目录>/cezar-child/fix-foundation-<n>.json），
// 改动的形状由 park-policy.mjs 的 changeShape 判定（地基修订只许 main 上 docs/modules.json 里 foundation 的可写路径和 docs/decisions/foundation.md，
// 类型同步只许类型文件，勘误只许改 1～3 个已有的锁定用例）。策略表只在派发时看：已开的子任务，表里的格子后来改成"关"也照常做完。
// 退出码：0 合规；1 不合规或读不到（原因打印在标准错误）。导入本文件没有副作用，外部调用经可注入的 io。
//
// node .ai/bin/child-scope.mjs entry --pr <n> --head <40 位>：高保障档的维护者入口（trust-entry.sh maintainer-merge，授权清单 A14）用维护者令牌合并之前的核对。
// 在入口自己的仓库副本里运行（停在 origin/main）。只看能独立算出来的事实，不看台账、说明卡和评论：main 上的档位是 high；PR 开着、同仓库、
// 分支是 fix/foundation-<n>、目标是 integration、头等于 --head；相对 integration 的改动恰好是一种子任务（同一个 changeShape，地基可写路径取 main 上的
// docs/modules.json）；策略表（main 上的授权清单）里对应的停因码对高保障档是"开"。叫停、审查、批准记录、检查由 merge-pr.sh --as-maintainer 照常核对。
// 最后一行打印一行 JSON { ok, kind, reason }；退出 0 可以交给 merge-pr.sh；6 不合（交给你）；1 读不到（稍后再试）。
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { matchesPathPattern } from "../../.github/scripts/path-pattern.mjs";
import { KINDS, changeShape, foundationPathsOf, parseParkPolicy, policyFor } from "./park-policy.mjs";
import { readTier } from "../../.github/scripts/tier.mjs";
import { pinOriginMain } from "./delivery-base.mjs";

const BRANCH = /^fix\/foundation-[1-9][0-9]*$/;
const NAMES = { repair: "地基修订", erratum: "锁定用例勘误", "type-sync": "类型同步" };

// → { ok: true, kind } 或 { ok: false, reason }
export function checkChildScope(io) {
  const branch = io.git("branch", "--show-current").trim();
  if (!BRANCH.test(branch) || (io.env.CEZ_BRANCH && io.env.CEZ_BRANCH !== branch)) return { ok: false, reason: "这不是子任务的分支（fix/foundation-<n>）：" + branch };
  const base = String(io.env.CEZ_BASE ?? "").replace(/^origin\//, "");
  if (base !== "integration" && base !== "main") return { ok: false, reason: "不知道交付分支（CEZ_BASE）" };
  let card;
  try {
    card = JSON.parse(io.readFile(join(resolve(io.root, io.git("rev-parse", "--git-common-dir").trim()), "cezar-child", branch.replace("/", "-") + ".json")));
  } catch {
    return { ok: false, reason: "没有提交服务写的子任务说明卡：子任务只由提交服务派发" };
  }
  let main;
  try {
    main = pinOriginMain(io);
    io.git("fetch", "-q", "--no-tags", "origin", "+refs/heads/" + base + ":refs/remotes/origin/" + base);
  } catch {
    return { ok: false, reason: "取不到最新的 main 或交付分支" };
  }
  const show = (path) => {
    try {
      return io.git("show", main + ":" + path);
    } catch {
      return null;
    }
  };
  const changes = io.git("diff", "--name-status", "--no-renames", "refs/remotes/origin/" + base + "...HEAD").split(/\r?\n/).filter(Boolean)
    .map((line) => {
      const [status, ...rest] = line.split("\t");
      return { status: status.charAt(0), path: rest.join("\t") };
    });
  const shape = changeShape(changes, foundationPathsOf(show("docs/modules.json")), matchesPathPattern);
  if (shape.kind !== card.kind) {
    return { ok: false, reason: "改动不是" + (NAMES[card.kind] ?? card.kind) + "这一种" + (shape.path ? "（" + shape.path + " 不在允许的范围里）" : shape.kind ? "（看起来是" + NAMES[shape.kind] + "）" : "（没有改动）") + "：撤回多出来的改动，要做别的就停下说明" };
  }
  return { ok: true, kind: card.kind };
}

const parseChanges = (text) => String(text).split(/\r?\n/).filter(Boolean).map((line) => {
  const [status, ...rest] = line.split("\t");
  return { status: status.charAt(0), path: rest.join("\t") };
});

// → { ok: true, kind } 或 { ok: false, code: 6（不合，交给你）| 1（读不到）, reason }
export function checkEntry(io, { pr, head }) {
  const refuse = (reason) => ({ ok: false, code: 6, reason });
  const unreadable = (reason) => ({ ok: false, code: 1, reason });
  if (!/^[1-9][0-9]{0,8}$/.test(String(pr)) || !/^[0-9a-f]{40}$/.test(head ?? "")) return refuse("用法：entry --pr <n> --head <40 位>");
  let main;
  try {
    main = pinOriginMain(io);
    io.git("fetch", "-q", "--no-tags", "origin", "+refs/heads/integration:refs/remotes/origin/integration", "+refs/pull/" + pr + "/head:refs/remotes/pr/" + pr);
  } catch {
    return unreadable("取不到最新的 main、integration 或这个 PR 的头");
  }
  const show = (path) => {
    try {
      return io.git("show", main + ":" + path);
    } catch {
      return null;
    }
  };
  let tier;
  try {
    tier = readTier(main, { git: (...args) => io.git(...args), show: (spec) => io.git("show", spec) });
  } catch {
    return refuse("main 上的 docs/tier.md 读不出档位");
  }
  if (tier !== "high") return refuse("维护者入口只用于高保障档（main 上的档位是 " + tier + "）");
  let view;
  try {
    view = JSON.parse(io.gh("pr", "view", String(pr), "--json", "state,isCrossRepository,headRefName,headRefOid,baseRefName"));
  } catch {
    return unreadable("读不到 PR #" + pr);
  }
  if (view.state !== "OPEN" || view.isCrossRepository !== false) return refuse("PR #" + pr + " 不是开着的同仓库 PR");
  if (!BRANCH.test(view.headRefName ?? "")) return refuse("PR #" + pr + " 的分支不是 fix/foundation-<n>：只合子任务");
  if (view.baseRefName !== "integration") return refuse("PR #" + pr + " 的目标不是 integration");
  if (view.headRefOid !== head || io.git("rev-parse", "--verify", "refs/remotes/pr/" + pr + "^{commit}").trim() !== head) return refuse("PR #" + pr + " 的头已经不是 " + head.slice(0, 7));
  const changes = parseChanges(io.git("diff", "--name-status", "--no-renames", "refs/remotes/origin/integration..." + head));
  const shape = changeShape(changes, foundationPathsOf(show("docs/modules.json")), matchesPathPattern);
  if (!shape.kind) return refuse("改动不是一种子任务" + (shape.path ? "（" + shape.path + " 不在允许的范围里）" : "（没有改动）"));
  const policy = parseParkPolicy(show("docs/ops/authorizations.md"));
  const open = Object.entries(KINDS).some(([code, kind]) => kind === shape.kind && policyFor(policy, code, "high") !== null);
  if (!open) return refuse("授权清单\"搁置后自动处理\"表里，" + (NAMES[shape.kind] ?? shape.kind) + "对高保障档没开");
  return { ok: true, kind: shape.kind };
}

function defaultIo() {
  return {
    root: process.cwd(),
    env: process.env,
    git: (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }),
    readFile: (path) => readFileSync(path, "utf8"),
    gh: (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href && process.argv[2] === "entry") {
  const args = process.argv.slice(3);
  const value = (name) => (args.indexOf(name) >= 0 ? args[args.indexOf(name) + 1] : undefined);
  let result;
  try {
    result = args.length === 4 ? checkEntry(defaultIo(), { pr: value("--pr"), head: value("--head") }) : { ok: false, code: 6, reason: "用法：entry --pr <n> --head <40 位>" };
  } catch (error) {
    result = { ok: false, code: 1, reason: "核对出错：" + String(error?.message ?? error).slice(0, 120) };
  }
  console.log(JSON.stringify({ ok: result.ok, kind: result.kind ?? null, reason: result.reason ?? null }));
  process.exitCode = result.ok ? 0 : result.code;
} else if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = checkChildScope(defaultIo());
  if (result.ok) {
    console.log("child scope ok: " + result.kind);
  } else {
    console.error(result.reason);
    process.exitCode = 1;
  }
}
