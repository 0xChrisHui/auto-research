// 叫停 fix/foundation-<n> 的 PR（approvals.mjs read-veto、override；手册 3.5.4"搁置后自动处理"）。VT-1 起。
// 假 gh、假合并锁（claim）、假终端；不碰网络。merge-pr.sh 那一侧的查法在 merge-pr-cases.mjs 的 MP-V 组。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, describe, test } from "node:test";
import { CHILD_BRANCH, VETO_PREFIX, confirmCode, listPending, main, maybeNotifyDigest, readVeto, renderItem } from "../../../.ai/bin/approvals.mjs";
import { makeFixtureDir, removeFixtureDir } from "./helpers/fixture-root.mjs";

const dirs = [];
after(() => dirs.forEach(removeFixtureDir));
let counter = 0;
const NOW = "2027-01-01T09:30:00.000Z";
const HEAD = "c".repeat(40);

const vetoComment = (action, { login = "owner", edited = false, repo = "o/r", pr = 20 } = {}) => ({
  user: { login }, created_at: "2027-01-01T08:00:00Z", updated_at: edited ? "2027-01-01T08:05:00Z" : "2027-01-01T08:00:00Z",
  body: `${VETO_PREFIX}repo=${repo} pr=${pr} action=${action} sha=${HEAD} -->\n决定：…\n`,
});

// pr：gh pr view 的返回（state、headRefName…）；comments：PR 20 上的评论；perms：login → 权限，或 { status, stderr } 表示读取失败。
// locks：lock-merge 逐次的结果（数字是退出码，或 { status, stderr }），用完取最后一个；login：现在 gh 登录的账号；写出的评论按它追加进评论列表（dropPosts 时不追加）。
function makeWorld({ pr = {}, comments = [], perms = { owner: "admin" }, tty = true, code = "auto", locks = [0], mergedAfterLock = false, login = "owner" } = {}) {
  const dir = makeFixtureDir("veto-" + ++counter);
  dirs.push(dir);
  const w = { dir, comments, perms, posted: [], calls: [], out: [], errs: [], asked: [], slept: 0, lockCalls: 0 };
  w.pr = { id: "PR_node", number: 20, state: "OPEN", title: "fix(foundation): 地基修订", headRefName: "fix/foundation-3", headRefOid: HEAD, baseRefName: "integration", isDraft: false, isCrossRepository: false, ...pr };
  const ok = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: "" });
  w.io = {
    root: dir, home: dir, env: {}, now: () => NOW, tmpDir: dir,
    git(args) {
      if (args[0] === "fetch") return "";
      if (args[0] === "rev-parse") return "a".repeat(40) + "\n";
      throw new Error("unexpected git " + args.join(" "));
    },
    gh(args) {
      w.calls.push(args.join(" ").slice(0, 80));
      if (args[0] === "repo") return { status: 0, stdout: "o/r\n", stderr: "" };
      if (args[0] === "pr" && args[1] === "view") {
        if (mergedAfterLock && w.lockCalls > 0) return ok({ ...w.pr, state: "MERGED" });
        return ok(w.pr);
      }
      if (args[0] === "pr" && args[1] === "list") return ok(w.list ?? []);
      if (args[0] === "pr" && args[1] === "comment") {
        const body = readFileSync(args[args.indexOf("--body-file") + 1], "utf8");
        w.posted.push({ pr: Number(args[2]), body });
        if (!w.dropPosts) w.comments.push({ user: { login }, created_at: "2027-01-01T09:00:00Z", updated_at: "2027-01-01T09:00:00Z", body });
        return ok({});
      }
      if (args[0] === "api" && args[1] === "user") return ok({ login });
      if (args[0] === "pr" && args[1] === "ready") return ok({});
      if (args[0] === "api") {
        let match;
        if ((match = /^repos\/o\/r\/issues\/(\d+)\/comments\?per_page=100&page=(\d+)$/.exec(args[1]))) {
          if (w.commentsFail) return { status: 1, stdout: "", stderr: "HTTP 502" };
          return ok(match[2] === "1" ? (match[1] === "20" ? w.comments : w.other?.[match[1]] ?? []) : []);
        }
        if ((match = /^repos\/o\/r\/collaborators\/([^/]+)\/permission$/.exec(args[1]))) {
          const perm = w.perms[decodeURIComponent(match[1])] ?? "write";
          return typeof perm === "string" ? ok({ permission: perm }) : { status: perm.status, stdout: "", stderr: perm.stderr };
        }
      }
      throw new Error("unexpected gh " + args.join(" "));
    },
    claim(args) {
      w.calls.push("claim " + args[0]);
      if (args[0] === "lock-merge") {
        const answer = locks[Math.min(w.lockCalls, locks.length - 1)];
        w.lockCalls++;
        const { status, stderr = "" } = typeof answer === "number" ? { status: answer } : answer;
        return status === 0 ? { status: 0, stdout: "tok-1\n", stderr: "" } : { status, stdout: "", stderr };
      }
      if (args[0] === "unlock-merge") return { status: 0, stdout: "", stderr: "" };
      throw new Error("unexpected claim " + args.join(" "));
    },
    runGate: () => { throw new Error("no gate here"); },
    isTTY: () => tty,
    ask: async (prompt) => {
      w.asked.push(prompt);
      return code === "auto" ? /（([0-9a-f]{6})）/.exec(prompt)[1] : code;
    },
    sleep: async () => { w.slept++; },
    print: (line) => w.out.push(line),
    err: (line) => w.errs.push(line),
    close() {},
  };
  w.override = (...args) => main(["override", "--child", "20", ...args], w.io);
  return w;
}

describe("VT 读叫停（read-veto）", () => {
  test("VT-1 管理员写的叫停、解除，最新的一条算数；非管理员、别的仓库或 PR 的标记不算；改过的评论一律按叫停算", () => {
    const state = (comments, perms) => readVeto({ pr: 20, io: makeWorld({ comments, perms }).io }).state;
    assert.equal(state([]), "none");
    assert.equal(state([vetoComment("veto")]), "vetoed");
    assert.equal(state([vetoComment("veto"), vetoComment("lift")]), "lifted");
    assert.equal(state([vetoComment("veto"), vetoComment("lift", { edited: true })]), "vetoed", "改过的解除不算");
    assert.equal(state([vetoComment("lift", { edited: true })]), "vetoed", "改过的解除按叫停算（它可能原来是一条叫停）");
    assert.equal(state([vetoComment("veto", { edited: true })]), "vetoed", "改过的叫停照样算");
    assert.equal(state([vetoComment("veto", { login: "bot" })]), "none", "写权限的账号写的不算");
    assert.equal(state([vetoComment("veto"), vetoComment("lift", { login: "bot" })]), "vetoed", "非管理员解除不了");
    assert.equal(state([vetoComment("veto", { repo: "x/y" }), vetoComment("veto", { pr: 21 })]), "none");
    assert.equal(state([{ user: { login: "owner" }, body: "<!-- maintainer-decision v1 repo=o/r pr=20 -->\n决定：不合并\n" }]), "none", "决定评论不是叫停");
    assert.equal(state([vetoComment("veto", { login: "stranger" })], { owner: "admin", stranger: { status: 1, stderr: "gh: Not Found (HTTP 404)" } }), "none", "不是协作者（404）算不是管理员");
  });

  test("VT-2 读不出就抛错（调用方当作不合）：评论读不出、权限读取失败（不是 404）；命令行退出 0 没叫停、10 叫停了、2 读不出", async () => {
    const failing = makeWorld({ comments: [vetoComment("veto")] });
    failing.commentsFail = true;
    assert.throws(() => readVeto({ pr: 20, io: failing.io }));
    assert.throws(() => readVeto({ pr: 20, io: makeWorld({ comments: [vetoComment("veto")], perms: { owner: { status: 1, stderr: "HTTP 502" } } }).io }));
    assert.equal(await main(["read-veto", "--pr", "20"], makeWorld().io), 0);
    assert.equal(await main(["read-veto", "--pr", "20"], makeWorld({ comments: [vetoComment("veto")] }).io), 10);
    assert.equal(await main(["read-veto", "--pr", "20"], failing.io), 2);
    assert.equal(await main(["read-veto", "--pr", "x"], makeWorld().io), 2);
    const json = makeWorld({ comments: [vetoComment("veto")] });
    await main(["read-veto", "--pr", "20", "--json"], json.io);
    assert.deepEqual(JSON.parse(json.out[0]), { vetoed: true, state: "vetoed", at: "2027-01-01T08:00:00Z", by: "owner" });
  });

  test("VT-3 分支规则：只认 fix/foundation-<序号>", () => {
    for (const branch of ["fix/foundation-1", "fix/foundation-12"]) assert.ok(CHILD_BRANCH.test(branch), branch);
    for (const branch of ["fix/foundation-0", "fix/foundation-x", "fix/shop-1", "module/foundation", "fix/foundation-1/x"]) assert.ok(!CHILD_BRANCH.test(branch), branch);
  });
});

describe("VT 叫停命令（override）", () => {
  test("VT-4 开着的 PR：确认码对上 → 先拿合并锁、重读、写叫停评论、转回草稿、放锁；评论第一行是标记（仓库、PR、动作、头）", async () => {
    const w = makeWorld();
    assert.equal(await w.override(), 0, w.errs.join("\n"));
    assert.equal(w.posted.length, 1);
    assert.equal(w.posted[0].body.split("\n")[0], `${VETO_PREFIX}repo=o/r pr=20 action=veto sha=${HEAD} -->`);
    const order = w.calls.filter((call) => /^claim|^pr (comment|ready|view)/.test(call)).map((call) => call.split(" ").slice(0, 2).join(" "));
    assert.deepEqual(order, ["pr view", "claim lock-merge", "pr view", "pr comment", "pr ready", "claim unlock-merge"]);
    assert.equal(w.asked[0], "请输入确认码（" + confirmCode(["o/r", 20, HEAD, "veto"]) + "）：");
    assert.ok(w.out.some((line) => line.includes("已叫停 PR #20")));
    // 叫停之后再运行：不重复写
    const again = makeWorld({ comments: [vetoComment("veto")] });
    assert.equal(await again.override(), 0);
    assert.equal(again.posted.length, 0);
    assert.ok(again.out[0].includes("已经叫停过"));
  });

  test("VT-5 不在终端、不是地基小改的 PR、跨仓库、gh 登录的不是管理员、确认码不符、读不出现在的叫停：什么都不做", async () => {
    const cases = [
      ["不在终端", { tty: false }, 2],
      ["不是管理员", { login: "bot" }, 2],
      ["分支不对", { pr: { headRefName: "module/shop" } }, 2],
      ["跨仓库", { pr: { isCrossRepository: true } }, 2],
      ["确认码不符", { code: "000000" }, 2],
    ];
    for (const [name, options, expected] of cases) {
      const w = makeWorld(options);
      assert.equal(await w.override(), expected, name);
      assert.equal(w.posted.length, 0, name);
      assert.equal(w.lockCalls, 0, name);
    }
    const unreadable = makeWorld();
    unreadable.commentsFail = true;
    assert.equal(await unreadable.override(), 2);
    assert.equal(unreadable.posted.length, 0);
    assert.equal(await main(["override"], makeWorld().io), 2);
    assert.equal(await main(["override", "--child", "20", "--x"], makeWorld().io), 2);
  });

  test("VT-6 合并锁被占着、看板一时冲突或连不上：每 15 秒再试，拿到再写；一直拿不到（4 分钟）退出 3、不写；权限之类拿不到锁：照样写，但退出 4 让你过两分钟重跑核对", async () => {
    const busyThenOk = makeWorld({ locks: [3, { status: 1, stderr: "busy\nboard write conflict" }, { status: 1, stderr: "unreachable" }, 0] });
    assert.equal(await busyThenOk.override(), 0);
    assert.equal(busyThenOk.slept, 3);
    assert.equal(busyThenOk.posted.length, 1);
    const busy = makeWorld({ locks: [3] });
    assert.equal(await busy.override(), 3);
    assert.equal(busy.lockCalls, 16);
    assert.equal(busy.posted.length, 0);
    const denied = makeWorld({ locks: [{ status: 1, stderr: "permission\nThe token cannot write" }] });
    assert.equal(await denied.override(), 4);
    assert.equal(denied.lockCalls, 1, "权限问题不再试");
    assert.equal(denied.posted.length, 1);
    assert.ok(denied.errs.some((line) => line.includes("没拿到合并锁（permission）") && line.includes("重跑同一条命令核对")));
    assert.ok(!denied.calls.includes("claim unlock-merge"), "没拿到就不放");
  });

  test("VT-6b 写完读回来核对：读不到自己写的叫停（或解除）退出 1，说清楚", async () => {
    const w = makeWorld();
    w.dropPosts = true;
    assert.equal(await w.override(), 1);
    assert.equal(w.posted.length, 1);
    assert.ok(w.errs.some((line) => line.includes("读不回来")));
    const lift = makeWorld({ comments: [vetoComment("veto")] });
    lift.dropPosts = true;
    assert.equal(await lift.override("--lift"), 1);
  });

  test("VT-7 确认之后、拿到锁时它已经合进去了：不写叫停，放锁，退出 3 让你重跑（重跑按已合并处理）", async () => {
    const w = makeWorld({ mergedAfterLock: true });
    assert.equal(await w.override(), 3);
    assert.equal(w.posted.length, 0);
    assert.ok(w.calls.includes("claim unlock-merge"));
    assert.ok(w.errs.some((line) => line.includes("重跑同一条命令")));
  });

  test("VT-8 已合并的 PR：确认码按\"记下\"算，不拿锁；只记下叫停（读回核对），说清楚撤不回、要撤回另做一次地基修订；再运行只提示已叫停", async () => {
    const w = makeWorld({ pr: { state: "MERGED" } });
    assert.equal(await w.override(), 0, w.errs.join("\n"));
    assert.equal(w.asked[0], "请输入确认码（" + confirmCode(["o/r", 20, HEAD, "record"]) + "）：");
    assert.equal(w.lockCalls, 0, "已合并的不用拿锁");
    assert.equal(w.posted.length, 1);
    assert.match(w.posted[0].body, /action=veto/);
    assert.ok(w.out.some((line) => line.includes("这条命令撤不回") && line.includes("不要在 GitHub 上点 Revert")));
    assert.ok(!w.calls.some((call) => call.includes("graphql")), "不开撤销 PR");
    const again = makeWorld({ pr: { state: "MERGED" }, comments: [vetoComment("veto")] });
    assert.equal(await again.override(), 0);
    assert.equal(again.posted.length, 0);
    assert.equal(again.asked.length, 0);
    assert.ok(again.out[0].includes("已经叫停过") && again.out[0].includes("撤不回"));
  });

  test("VT-9 解除（--lift）：叫停着才写解除评论，不用拿锁；没叫停就说不用解除", async () => {
    const w = makeWorld({ comments: [vetoComment("veto")] });
    assert.equal(await w.override("--lift"), 0);
    assert.equal(w.posted.length, 1);
    assert.match(w.posted[0].body.split("\n")[0], /action=lift/);
    assert.equal(w.lockCalls, 0);
    assert.equal(w.asked[0], "请输入确认码（" + confirmCode(["o/r", 20, HEAD, "lift"]) + "）：");
    const none = makeWorld();
    assert.equal(await none.override("--lift"), 0);
    assert.equal(none.posted.length, 0);
    assert.ok(none.out[0].includes("不用解除"));
  });
});

describe("VT 预审摘要里的地基小改", () => {
  test("VT-10 打开的 fix/foundation-<n> PR 列成只读项（放在最后，已是决定项的不重复）：写着叫停命令和现在叫停了没有；提醒不算它们；decide 选它只说去用 override", async () => {
    const w = makeWorld({ comments: [vetoComment("veto")] });
    w.list = [
      { number: 20, title: "fix(foundation): 地基修订", body: "", headRefName: "fix/foundation-3", headRefOid: HEAD, baseRefName: "integration", isDraft: true, isCrossRepository: false, files: [{ path: "src/core/a.ts" }] },
      { number: 21, title: "fix(foundation): 另一个", body: "", headRefName: "fix/foundation-4", headRefOid: HEAD, baseRefName: "integration", isDraft: false, isCrossRepository: false, files: [{ path: "src/core/b.ts" }] },
      { number: 22, title: "外部", body: "", headRefName: "fix/foundation-5", headRefOid: HEAD, baseRefName: "integration", isDraft: false, isCrossRepository: true, files: [] },
      { number: 23, title: "[需要你决定] foundation", body: "", headRefName: "fix/foundation-6", headRefOid: HEAD, baseRefName: "integration", isDraft: true, isCrossRepository: false, files: [{ path: "src/core/c.ts" }] },
    ];
    w.other = { 21: [] };
    const listed = await listPending({ executor: "cloud", ledger: { batch: "b", modules: [], repairs: [] }, io: w.io });
    const items = listed.items.filter((item) => item.type === "child");
    assert.deepEqual(items.map((item) => [item.pr, item.veto, item.decidable]), [[20, "vetoed", false], [21, "none", false]]);
    assert.deepEqual(listed.items.filter((item) => item.pr === 23).map((item) => item.type), ["decision"], "已经是决定项的不再列成地基小改");
    assert.match(renderItem(items[0], 1), /\[地基小改\] PR #20 .*你已叫停.*override --child 20 --lift/);
    assert.match(renderItem(items[1], 2), /合进去之前你都可以叫停：node \.ai\/bin\/approvals\.mjs override --child 21$/);
    const notices = [];
    const ledger = { notices: {} };
    await maybeNotifyDigest(ledger, { env: { CEZ_APPROVAL_WINDOWS: "09" }, now: NOW, save: () => {}, notifyOnce: (...args) => notices.push(args), listItems: async () => ({ items }) });
    assert.equal(notices.length, 0, "只有地基小改时不提醒");
    assert.equal(Object.values(ledger.notices)[0].status, "empty");
  });
});
