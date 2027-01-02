// 搁置后自动处理（子任务）：策略表、改动种类、推送前核对、提交服务派发与收尾、显示。CT-1 起。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { matchesPathPattern } from "../path-pattern.mjs";
import { deliverModules } from "../../../.ai/bin/batch-cycle.mjs";
import { quiescence } from "../../../.ai/bin/batch-finish.mjs";
import { validateLedger } from "../../../.ai/bin/batch-state.mjs";
import { checkChildScope, checkEntry } from "../../../.ai/bin/child-scope.mjs";
import { emptyBoard, openBoardIo } from "../../../.ai/bin/claim.mjs";
import { KINDS, changeShape, childPaths, foundationPathsOf, parseParkPolicy, policyFor } from "../../../.ai/bin/park-policy.mjs";
import { rowsFromCloud } from "../../../.ai/bin/status.mjs";
import { makeFakeBoard, noSleep } from "./helpers/m6a-board.mjs";
import { fakeCezar, fakeForge, services, T0, at, entryOf, makeLedger, sha } from "./helpers/m6a-ledger.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path) => readFileSync(root + path, "utf8");
const AUTH = read("docs/ops/authorizations.md");
const MODULES = JSON.stringify({ modules: [{ id: "foundation", dependsOn: [], writablePaths: ["src/core/**"] }] });
const table = (rows) => "# 授权清单\n\n## 搁置后自动处理\n\n| 停因码 | 子任务 | 极简 | 标准 | 高保障 | 每批上限 |\n|---|---|---|---|---|---|\n" + rows.join("\n") + "\n\n## 预授权\n";

describe("CT 策略表（授权清单\"搁置后自动处理\"）", () => {
  test("CT-1 模板自带的表：三个码在极简、标准档开，高保障档关；要改数据库结构的不在表里", () => {
    const policy = parseParkPolicy(AUTH);
    assert.deepEqual(policy.problems, []);
    assert.deepEqual(Object.keys(policy.rows).sort(), ["contract-missing", "spec-suspect", "type-sync"]);
    for (const code of Object.keys(KINDS)) {
      assert.deepEqual(policyFor(policy, code, "standard"), { kind: KINDS[code], limit: 2 }, code);
      assert.deepEqual(policyFor(policy, code, "minimal"), { kind: KINDS[code], limit: 2 }, code);
      assert.equal(policyFor(policy, code, "high"), null, code);
    }
    assert.equal(policyFor(policy, "schema-change", "standard"), null);
    assert.match(AUTH, /^\| A13 \| 提交服务（云端版） \|/m, "授权依据 A13 在\"允许什么\"表里");
  });

  test("CT-2 缺这一节、表头不对 → 全部关；不认识的码、重复的码、格子写错的行不算", () => {
    assert.deepEqual(parseParkPolicy("# 授权清单\n\n## 预授权\n").rows, {});
    assert.deepEqual(parseParkPolicy(null).rows, {});
    const badHeader = parseParkPolicy("## 搁置后自动处理\n\n| 码 | 子任务 | 极简 | 标准 | 高保障 | 上限 |\n|---|---|---|---|---|---|\n| type-sync | x | 开 | 开 | 开 | 2 |\n");
    assert.deepEqual(badHeader.rows, {});
    assert.equal(badHeader.problems.length, 1);
    const mixed = parseParkPolicy(table([
      "| schema-change | 迁移 | 开 | 开 | 开 | 2 |",
      "| type-sync | 类型同步 | 开 | 开 | 开 | 2 |",
      "| type-sync | 类型同步 | 开 | 开 | 开 | 2 |",
      "| spec-suspect | 勘误 | 是 | 开 | 关 | 2 |",
      "| `contract-missing` | 地基修订 | 关 | 开 | 关 | 0 |",
    ]));
    assert.deepEqual(Object.keys(mixed.rows), ["contract-missing"]);
    assert.equal(mixed.problems.length, 3);
    assert.equal(policyFor(mixed, "contract-missing", "standard"), null, "上限 0 等于关");
    assert.equal(policyFor(mixed, "contract-missing", "bogus"), null);
  });
});

describe("CT 改动种类（正向清单）", () => {
  const shape = (changes) => changeShape(changes, ["src/core/**"], matchesPathPattern);
  test("CT-3 类型同步、勘误、地基修订各自的形状；混改、越界、新增用例都不算", () => {
    assert.deepEqual(shape([{ status: "M", path: "src/lib/database.types.ts" }]), { kind: "type-sync" });
    assert.deepEqual(shape([{ status: "M", path: "e2e/acceptance/shop.spec.ts" }, { status: "M", path: "e2e/acceptance/cart/pay.spec.ts" }]), { kind: "erratum" });
    assert.deepEqual(shape([{ status: "M", path: "src/core/contracts/cart.ts" }, { status: "A", path: "docs/decisions/foundation.md" }]), { kind: "repair" });
    assert.equal(shape([{ status: "A", path: "e2e/acceptance/new.spec.ts" }]).kind, null, "勘误不增用例");
    assert.equal(shape([{ status: "M", path: "e2e/acceptance/delivered/shop.spec.ts" }]).kind, null, "交付开关不是勘误");
    assert.equal(shape(["a", "b", "c", "d"].map((n) => ({ status: "M", path: "e2e/acceptance/" + n + ".spec.ts" }))).kind, null, "勘误最多 3 个");
    assert.deepEqual(shape([{ status: "M", path: "src/core/x.ts" }, { status: "M", path: "src/lib/database.types.ts" }]), { kind: null, path: "src/lib/database.types.ts" });
    assert.deepEqual(shape([{ status: "M", path: "src/core/x.ts" }, { status: "M", path: "e2e/fixtures/a.json" }]), { kind: null, path: "e2e/fixtures/a.json" });
    assert.deepEqual(shape([{ status: "M", path: "src/app/shop/page.tsx" }]), { kind: null, path: "src/app/shop/page.tsx" });
    for (const path of [".ai/bin/merge-pr.sh", ".github/workflows/ci.yml", "AGENTS.md", "docs/ops/authorizations.md", "docs/modules.json", "db/migrations/1_x.sql"]) {
      assert.equal(changeShape([{ status: "M", path }], ["**"], matchesPathPattern).kind, null, path + " 即使落在地基的可写路径里也不算地基修订");
    }
    assert.deepEqual(shape([]), { kind: null, path: null });
  });

  test("CT-4 任务卡里的路径；main 上 modules.json 读不出 foundation 的可写路径就是 null", () => {
    assert.deepEqual(childPaths("repair", ["src/core/**"]), ["src/core/**", "docs/decisions/foundation.md"]);
    assert.deepEqual(childPaths("type-sync", []), ["src/lib/database.types.ts"]);
    assert.deepEqual(foundationPathsOf(MODULES), ["src/core/**"]);
    for (const text of [null, "{", JSON.stringify({ modules: [{ id: "shop", writablePaths: ["x"] }] }), JSON.stringify({ modules: [{ id: "foundation", writablePaths: [] }] })]) {
      assert.equal(foundationPathsOf(text), null);
    }
  });
});

describe("CT 推送前核对（child-scope.mjs）", () => {
  const MAIN = sha("a");
  function scopeIo({ branch = "fix/foundation-1", card = { kind: "repair", cause: "contract-missing", parents: ["shop"] }, tier = "standard", auth = AUTH, diff = "M\tsrc/core/x.ts\n" } = {}) {
    const files = { "docs/tier.md": "tier: " + tier + "\n", "docs/ops/authorizations.md": auth, "docs/modules.json": MODULES };
    return {
      root: "/repo",
      env: { CEZ_BRANCH: branch, CEZ_BASE: "origin/integration" },
      readFile: (path) => {
        if (card && path.replace(/\\/g, "/").endsWith("/.git/cezar-child/" + branch.replace("/", "-") + ".json")) return JSON.stringify(card);
        throw new Error("ENOENT " + path);
      },
      git: (...args) => {
        const line = args.join(" ");
        if (line === "branch --show-current") return branch + "\n";
        if (line === "rev-parse --git-common-dir") return ".git\n";
        if (args[0] === "fetch") return "";
        if (line.startsWith("show-ref --verify")) return MAIN + " refs/remotes/origin/main\n";
        if (line === "cat-file -t " + MAIN) return "commit\n";
        if (args[0] === "show") {
          const path = args[1].slice(MAIN.length + 1);
          if (Object.hasOwn(files, path)) return files[path];
          throw new Error("no " + args[1]);
        }
        if (args[0] === "diff") return diff;
        throw new Error("unexpected git " + line);
      },
    };
  }
  test("CT-5 派发的那一种 → 通过（表里的格子后来改成关也照常做完）；没有说明卡、分支不对、种类变了（降级或夹带）→ 不通过", () => {
    assert.deepEqual(checkChildScope(scopeIo()), { ok: true, kind: "repair" });
    assert.deepEqual(checkChildScope(scopeIo({ tier: "high", auth: "# 授权清单\n" })), { ok: true, kind: "repair" }, "策略表只在派发时看");
    assert.match(checkChildScope(scopeIo({ card: null })).reason, /说明卡/);
    assert.match(checkChildScope(scopeIo({ branch: "module/shop" })).reason, /不是子任务的分支/);
    assert.match(checkChildScope(scopeIo({ diff: "M\tsrc/core/x.ts\nM\tsrc/lib/database.types.ts\n" })).reason, /database\.types\.ts 不在允许的范围里/);
    assert.match(checkChildScope(scopeIo({ card: { kind: "erratum", cause: "spec-suspect", parents: ["shop"] } })).reason, /不是锁定用例勘误这一种/);
    assert.match(checkChildScope(scopeIo({ diff: "" })).reason, /没有改动/);
  });
});

// ───── 提交服务 ─────

const parkedShop = (ledger, extra = {}) => Object.assign(entryOf(ledger, "shop"), {
  status: "parked", parkedAt: T0, parkCause: "contract-missing", prNumber: 7, headSha: sha("d"), ...extra,
});
const childOn = (extra = {}) => ({ childGraph: true, tier: "standard", parkFiles: async () => ({ "docs/ops/authorizations.md": AUTH, "docs/modules.json": MODULES }), ...extra });
function childForge(overrides = {}) {
  const cards = [];
  const forge = fakeForge({
    writeChildCard: (branch, card) => { cards.push([branch, card]); },
    listPrsForBranch: () => [{ number: 7, state: "OPEN", headRefOid: sha("d"), headRefName: "module/shop", baseRefName: "integration", isCrossRepository: false }],
    fetchBranch: () => {},
    remoteBranchHead: () => sha("d"),
    localBranchHead: () => null,
    ...overrides,
  });
  forge.cards = cards;
  return forge;
}
async function cycle(ledger, minutes, { forge = childForge(), cezar = fakeCezar(), extra = childOn() } = {}) {
  const svc = services({ now: at(minutes), forge, cezar, extra });
  await deliverModules(ledger, svc);
  return { svc, forge, cezar };
}
const children = (ledger) => ledger.repairs.filter((entry) => entry.kind === "child");

describe("CT 提交服务派子任务、收尾", () => {
  test("CT-6 标准档、停因码 contract-missing、表里开着：开 child-1 并先于新板块提交（图 foundation-revision，任务卡带种类、在等的板块、允许的路径），写说明卡，通知一次", async () => {
    const ledger = makeLedger();
    parkedShop(ledger);
    const { svc, forge, cezar } = await cycle(ledger, 1);
    const [child] = children(ledger);
    assert.equal(child.ref, "child-1");
    assert.deepEqual([child.childKind, child.cause, child.parents, child.expectedBranch, child.status], ["repair", "contract-missing", ["shop"], "fix/foundation-1", "running"]);
    assert.equal(entryOf(ledger, "shop").handling, "child:child-1");
    assert.equal(entryOf(ledger, "shop").autoChildren, 1);
    assert.equal(cezar.submitted[0].workflow, "foundation-revision");
    const task = cezar.submitted[0].task.split("\n");
    assert.equal(task[0], "Cezar batch p/b child 1");
    for (const line of ["Task branch: fix/foundation-1", "Module ID: foundation", "- shop: draft PR #7, branch module/shop", "- src/core/**", "- docs/decisions/foundation.md"]) assert.ok(task.includes(line), line);
    assert.ok(task.some((line) => line.startsWith("Child task: repair")));
    assert.deepEqual(forge.cards, [["fix/foundation-1", { kind: "repair", cause: "contract-missing", parents: ["shop"] }]]);
    assert.equal(svc.notices.filter((n) => /A13/.test(n.text)).length, 1);
    assert.equal(svc.notices.find((n) => /A13/.test(n.text)).event, "update");
    assert.deepEqual(ledger.events.at(-1).command === "child" || ledger.events.some((e) => e.command === "child"), true);
    validateLedger(ledger);
    await cycle(ledger, 2, { cezar });
    assert.equal(children(ledger).length, 1, "同一个板块不再开第二个");
  });

  test("CT-7 不开子任务：图没加载、高保障档、停因码不在表里、表读不到（通知）、派发时限过了", async () => {
    for (const [why, extra, change] of [
      ["图没加载", childOn({ childGraph: false }), null],
      ["高保障档", childOn({ tier: "high" }), null],
      ["停因码 judge-ask", childOn(), { parkCause: "judge-ask" }],
      ["策略表读不到", childOn({ parkFiles: async () => { throw new Error("fetch failed"); } }), null],
    ]) {
      const ledger = makeLedger();
      parkedShop(ledger, change ?? {});
      const { svc } = await cycle(ledger, 1, { extra });
      assert.equal(children(ledger).length, 0, why);
      assert.equal(entryOf(ledger, "shop").handling, undefined, why);
      if (why === "策略表读不到") assert.ok(svc.notices.some((n) => /读不了 main 上的授权清单/.test(n.text)));
    }
    const late = makeLedger();
    parkedShop(late);
    await cycle(late, 60 * 24 * 30);
    assert.equal(children(late).length, 0, "派发时限过了");
  });

  test("CT-8 子任务合进去：板块开第 2 次尝试，记续做（原 PR #7）、续做次数和子任务说明，同一轮在原分支提交；只处理一次", async () => {
    const ledger = makeLedger();
    parkedShop(ledger);
    const { cezar } = await cycle(ledger, 1);
    Object.assign(children(ledger)[0], { status: "merged", prNumber: 20, mergeSha: sha("e") });
    const { svc } = await cycle(ledger, 30, { cezar });
    const shop = entryOf(ledger, "shop");
    assert.equal(shop.attempt, 2);
    assert.deepEqual(shop.resumeOf, { pr: 7, head: sha("d"), branch: "module/shop" });
    assert.equal(shop.resumes, 1);
    assert.equal(shop.handling, undefined, "新的一次尝试不带旧的处理状态");
    assert.equal(shop.autoChildren, 1, "开过几个子任务跨尝试记着");
    assert.match(shop.childNote, /child-1 \(repair, PR #20\) merged into integration/);
    const task = cezar.submitted.find((item) => item.workflow === "module-delivery" && item.task.startsWith("Cezar batch p/b module shop attempt 2"));
    assert.ok(task, "续做的板块提交了");
    assert.match(task.task, /\nFoundation revision: child task child-1/);
    assert.match(task.task, /\nResume: module\/shop already carries an earlier attempt and its draft PR #7\./);
    assert.equal(children(ledger)[0].childDone, true);
    assert.ok(ledger.events.some((e) => e.command === "child-resume" && e.ref === "shop" && e.attempt === 2));
    assert.ok(svc.notices.some((n) => n.event === "update" && /child-1.*PR #20.*shop 在原分支、原 PR 上接着做/.test(n.text)));
    validateLedger(ledger);
  });

  test("CT-9 子任务没做成（受阻、搁置）：板块 to-human、通知等你；之后不再自动开", async () => {
    for (const status of ["blocked", "parked"]) {
      const ledger = makeLedger();
      parkedShop(ledger);
      const { cezar } = await cycle(ledger, 1);
      Object.assign(children(ledger)[0], { status, prNumber: 20 });
      const { svc } = await cycle(ledger, 30, { cezar });
      assert.equal(entryOf(ledger, "shop").handling, "to-human", status);
      assert.equal(entryOf(ledger, "shop").status, "parked");
      assert.ok(svc.notices.some((n) => n.event === "blocked" && /shop 搁置了，没有自动处理：子任务 child-1（地基修订）没做成，见 PR #20/.test(n.text)), status);
      await cycle(ledger, 60, { cezar });
      assert.equal(children(ledger).length, 1, status + "：不再开第二个");
    }
  });

  test("CT-10 上限：同一个板块开过 2 个、续做满 2 次、没有草稿 PR、这个码这一批到上限、地基可写路径读不到 → to-human 并说明", async () => {
    const cases = [
      ["已经为它开过 2 个子任务", { autoChildren: 2 }, childOn()],
      ["续做过 2 次", { resumes: 2 }, childOn()],
      ["没有草稿 PR", { prNumber: null }, childOn()],
      ["没有 foundation 的可写路径", {}, childOn({ parkFiles: async () => ({ "docs/ops/authorizations.md": AUTH, "docs/modules.json": "{}" }) })],
    ];
    for (const [text, change, extra] of cases) {
      const ledger = makeLedger();
      parkedShop(ledger, change);
      const { svc } = await cycle(ledger, 1, { extra });
      assert.equal(children(ledger).length, 0, text);
      assert.equal(entryOf(ledger, "shop").handling, "to-human", text);
      assert.ok(svc.notices.some((n) => n.text.includes(text)), text);
    }
    const ledger = makeLedger({ deps: { shop: [], blog: [] } });
    parkedShop(ledger);
    const limited = childOn({ parkFiles: async () => ({ "docs/ops/authorizations.md": table(["| contract-missing | 地基修订 | 开 | 开 | 关 | 1 |"]), "docs/modules.json": MODULES }) });
    const { cezar } = await cycle(ledger, 1, { extra: limited });
    Object.assign(children(ledger)[0], { status: "blocked" });
    Object.assign(entryOf(ledger, "blog"), { status: "parked", parkedAt: at(2), parkCause: "contract-missing", prNumber: 8, headSha: sha("8") });
    const { svc } = await cycle(ledger, 30, { cezar, extra: limited });
    assert.equal(children(ledger).length, 1);
    assert.equal(entryOf(ledger, "blog").handling, "to-human");
    assert.ok(svc.notices.some((n) => n.text.includes("这一批的子任务已经到上限 1 个")));
  });

  test("CT-11 一次只跑一个子任务：两个板块都在等，先开第一个，它结束前第二个不开，结束后开", async () => {
    const ledger = makeLedger({ deps: { shop: [], blog: [] } });
    parkedShop(ledger);
    Object.assign(entryOf(ledger, "blog"), { status: "parked", parkedAt: T0, parkCause: "type-sync", prNumber: 8, headSha: sha("8") });
    const { cezar } = await cycle(ledger, 1);
    assert.equal(children(ledger).length, 1);
    assert.equal(entryOf(ledger, "blog").handling, undefined);
    await cycle(ledger, 10, { cezar });
    assert.equal(children(ledger).length, 1, "child-1 还在跑");
    Object.assign(children(ledger)[0], { status: "blocked" });
    await cycle(ledger, 20, { cezar });
    const second = children(ledger)[1];
    assert.deepEqual([second.ref, second.childKind, second.parents, second.writablePaths], ["child-2", "type-sync", ["blog"], ["src/lib/database.types.ts"]]);
    assert.equal(second.expectedBranch, "fix/foundation-2", "不用认领看板时，序号接着台账里已有的分支往后排");
  });

  test("CT-12 极简档（认领看板，名额 1）：板块把名额让给子任务；子任务没做成，板块再把名额认领回来", async () => {
    const ledger = makeLedger({ deliveryBase: "main", deps: { shop: [] } });
    // shop 搁置、占着唯一的名额
    const board = emptyBoard();
    board.claims = [{ id: "c-shop", ref: "cezar:p/b:shop:attempt-1", kind: "module", module: "shop", branch: "module/shop", holder: "cezar:p/b", base: null, paths: ["src/shop"], startedAt: T0, heartbeatAt: T0, expiresAt: at(360), pr: null }];
    const fake = makeFakeBoard({ board, remote: {} });
    const io = openBoardIo(fake.invoke, { sleep: noSleep, random: () => 0, newOpId: () => "op-" + Math.random().toString(16).slice(2) });
    const extra = childOn({ tier: "minimal", board: io, claimCap: 1 });
    parkedShop(ledger, { claimId: "c-shop" });
    const cezar = fakeCezar();
    await cycle(ledger, 1, { cezar, extra });
    assert.equal(children(ledger).length, 1, "开了子任务");
    await cycle(ledger, 2, { cezar, extra });
    assert.equal(entryOf(ledger, "shop").claimId, undefined, "板块让出了名额");
    const child = children(ledger)[0];
    assert.equal(child.status, "running");
    assert.match(child.expectedBranch, /^fix\/foundation-[1-9][0-9]*$/);
    assert.ok(fake.state.board.claims.some((item) => item.kind === "fix" && item.module === "foundation"), "子任务认领了 fix/foundation");
    // 子任务搁置（比如核对后认为前提不成立）：它让出名额，板块认领回来
    Object.assign(child, { status: "parked", parkedAt: at(3) });
    await cycle(ledger, 3, { cezar, extra });
    assert.equal(entryOf(ledger, "shop").handling, "to-human");
    assert.ok(entryOf(ledger, "shop").claimId, "板块把名额认领回来");
    assert.equal(entryOf(ledger, "shop").reclaimSlot, undefined);
    assert.equal(child.claimId, undefined, "搁置的子任务不再占着名额");
    assert.deepEqual(fake.state.board.claims.map((item) => item.module), ["shop"]);
  });

  test("CT-12b 极简档：名额被别人占着时板块先等，每一轮再认领，拿到为止", async () => {
    const ledger = makeLedger({ deliveryBase: "main", deps: { shop: [] } });
    const board = emptyBoard();
    const fake = makeFakeBoard({ board, remote: {} });
    const io = openBoardIo(fake.invoke, { sleep: noSleep, random: () => 0, newOpId: () => "op-" + Math.random().toString(16).slice(2) });
    const extra = childOn({ tier: "minimal", board: io, claimCap: 1 });
    parkedShop(ledger);
    const cezar = fakeCezar();
    await cycle(ledger, 1, { cezar, extra });
    const child = children(ledger)[0];
    assert.equal(child.status, "running");
    Object.assign(child, { status: "blocked" });
    // 子任务结束的同时，别的会话抢先认领了唯一的名额
    const other = { id: "c-x", ref: "session:a:x", kind: "module", module: "x", branch: "module/x", holder: "session:a", base: null, paths: [], startedAt: at(2), heartbeatAt: at(2), expiresAt: at(400), pr: null };
    fake.state.board.claims = fake.state.board.claims.filter((item) => item.module !== "foundation").concat(other);
    await cycle(ledger, 2, { cezar, extra });
    const shop = entryOf(ledger, "shop");
    assert.equal(shop.handling, "to-human");
    assert.equal(shop.claimId, undefined);
    assert.equal(shop.reclaimSlot, true, "记着要认领回来");
    fake.state.board.claims = fake.state.board.claims.filter((item) => item.id !== "c-x");
    await cycle(ledger, 3, { cezar, extra });
    assert.ok(shop.claimId, "名额空出来以后认领回来");
    assert.equal(shop.reclaimSlot, undefined);
  });

  test("CT-12c 极简档子任务合进 main：合并凭据不要 guard 绿（这类 PR 的 guard 本来就红），子任务记为已合并、板块续做", async () => {
    const ledger = makeLedger({ deliveryBase: "main", deps: { shop: [] } });
    parkedShop(ledger);
    const asked = [];
    const forge = childForge({
      listPrsForBranch: () => [{ number: 7, state: "OPEN", headRefOid: sha("d"), headRefName: "module/shop", baseRefName: "main", isCrossRepository: false }],
      mergeEvidence: async (number, commit, opts) => {
        asked.push(opts ?? null);
        return opts?.guardExempt ? { ok: true, evidence: { prNumber: number, headSha: sha("e"), targetSha: sha("f"), mergeSha: commit, checks: ["verify", "guard"], at: T0, guardExempt: true } } : { ok: false, why: "checks-missing", missing: ["guard"] };
      },
    });
    const cezar = fakeCezar();
    await cycle(ledger, 1, { cezar, forge, extra: childOn({ tier: "minimal" }) });
    const child = children(ledger)[0];
    const run = cezar.runs.find((item) => item.workflow === "foundation-revision");
    Object.assign(run, { status: "done", prRef: { number: 20 } });
    forge.readPr = (number) => ({ number, state: "MERGED", baseRefName: "main", headRefName: child.expectedBranch, isCrossRepository: false, mergeCommit: { oid: sha("c") }, headRefOid: sha("e"), url: "https://github.com/o/r/pull/20" });
    await cycle(ledger, 30, { cezar, forge, extra: childOn({ tier: "minimal" }) });
    assert.deepEqual(asked, [{ guardExempt: true }]);
    assert.equal(child.status, "merged");
    assert.equal(child.mergeEvidence.guardExempt, true);
    assert.equal(entryOf(ledger, "shop").attempt, 2, "板块续做");
    validateLedger(ledger);
    // 普通板块的凭据照旧要 guard：同样的记录放到板块上不算
    const module = entryOf(ledger, "shop");
    assert.throws(() => validateLedger({ ...ledger, modules: [{ ...module, status: "merged", mergeSha: sha("c"), mergeEvidence: { ...child.mergeEvidence, checks: ["verify"], source: "merge" } }] }));
  });
});

describe("CT 显示", () => {
  test("CT-13 开了子任务的板块按在跑显示、备注写子任务；子任务在跑时批次不算停住；没做成后才是搁置等你", async () => {
    const ledger = makeLedger();
    parkedShop(ledger);
    await cycle(ledger, 1);
    const rows = rowsFromCloud(ledger).rows;
    const shop = rows.find((row) => row.ref === "shop");
    assert.deepEqual([shop.cls, shop.note], ["running", "子任务 child-1 在做（搁置后自动处理）"]);
    assert.equal(rows.find((row) => row.ref === "child-1").kind, "child");
    assert.equal(quiescence(ledger, at(2)), "active");
    // 子任务待对账、派发停了：板块照实算搁置（不再藏在"在跑"里）
    for (const change of [{ status: "reconcile", reconcileReason: "Cannot identify one accepted run" }, { status: "pending", waitReason: "dispatch-stopped" }]) {
      Object.assign(children(ledger)[0], change);
      assert.equal(rowsFromCloud(ledger).rows.find((row) => row.ref === "shop").cls, "parked", change.status);
    }
    Object.assign(children(ledger)[0], { status: "blocked" });
    await cycle(ledger, 3);
    assert.equal(rowsFromCloud(ledger).rows.find((row) => row.ref === "shop").cls, "parked");
  });

  test("CT-14 图、提示词、等检查：子任务图推送前跑 child-scope；等检查对 fix/foundation-* 不等 guard 和 e2e；提示词不让它自己推送、开 PR、合并", () => {
    const graph = read(".ai/cezar/workflows/foundation-revision.yaml");
    assert.match(graph, /\{ from: reverify\.pass, to: child_scope \}/);
    assert.match(graph, /\{ from: child_scope\.pass, to: push \}/);
    assert.match(graph, /command: "node \.ai\/bin\/child-scope\.mjs"/);
    assert.match(graph, /review-run\.mjs review '\{\{nodes\.pr\.number\}\}' --author anthropic/);
    assert.match(graph, /trusted-run\.sh/);
    assert.doesNotMatch(graph, /gh pr merge/);
    const wait = read(".ai/bin/wait-checks.sh");
    assert.match(wait, /\^fix\/foundation-\[1-9\]\[0-9\]\*\$ \]\]; then\n  checks=\$\(printf '%s' "\$checks" \| tr ',' '\\n' \| grep -vxE 'guard\|e2e' \| paste -sd, -\)/);
    const prompt = read(".ai/prompts/child-task.md");
    assert.match(prompt, /推送、开 PR、等检查、审查、合并都由图来做/);
    assert.match(prompt, /premise_rejected/);
  });
});

describe("CT 叫停（approvals.mjs override）", () => {
  const vetoOf = (map) => (pr) => {
    const value = map[pr];
    if (value instanceof Error) throw value;
    return { vetoed: value === true, state: value === true ? "vetoed" : "none" };
  };

  test("CT-15 子任务停下、它的 PR 被你叫停过：板块 to-human，通知写\"你叫停了\"、不教 adopt；这一批不再替它开子任务", async () => {
    const ledger = makeLedger();
    parkedShop(ledger);
    const { cezar } = await cycle(ledger, 1);
    Object.assign(children(ledger)[0], { status: "parked", prNumber: 20 });
    const { svc } = await cycle(ledger, 30, { cezar, extra: childOn({ readVeto: vetoOf({ 20: true }) }) });
    const shop = entryOf(ledger, "shop");
    assert.equal(shop.handling, "to-human");
    assert.equal(shop.noAutoChild, true);
    const notice = svc.notices.find((n) => n.event === "blocked" && n.text.includes("child-1"));
    assert.match(notice.text, /你叫停了子任务 child-1（PR #20），它没有合进去/);
    assert.doesNotMatch(notice.text, /adopt/);
    validateLedger(ledger);
  });

  test("CT-16 子任务合进去后你才叫停：板块续做的这一次照常；它再搁置时先查以前子任务的叫停，叫停过就不开、to-human", async () => {
    const ledger = makeLedger();
    parkedShop(ledger);
    const { cezar } = await cycle(ledger, 1);
    Object.assign(children(ledger)[0], { status: "merged", prNumber: 20, mergeSha: sha("e") });
    await cycle(ledger, 30, { cezar });
    assert.equal(entryOf(ledger, "shop").attempt, 2);
    Object.assign(entryOf(ledger, "shop"), { status: "parked", parkedAt: at(40), parkCause: "contract-missing", prNumber: 7, headSha: sha("f") });
    const calls = [];
    const readVeto = (pr) => { calls.push(pr); return vetoOf({ 20: true })(pr); };
    const { svc } = await cycle(ledger, 50, { cezar, extra: childOn({ readVeto }) });
    assert.equal(children(ledger).length, 1, "不开第二个");
    assert.deepEqual(calls, [20]);
    assert.equal(entryOf(ledger, "shop").handling, "to-human");
    assert.equal(entryOf(ledger, "shop").noAutoChild, true);
    assert.ok(svc.notices.some((n) => n.text.includes("你叫停过它的子任务，这一批不再替它自动处理")));
    // 它又回到没人处理的搁置（比如你改了 handling 之后）：记着 noAutoChild，不再查、直接 to-human（startAttempt 不清它，见 CT-15 的 validateLedger）
    Object.assign(entryOf(ledger, "shop"), { handling: undefined, parkedAt: at(70) });
    delete entryOf(ledger, "shop").handling;
    calls.length = 0;
    await cycle(ledger, 80, { cezar, extra: childOn({ readVeto }) });
    assert.equal(children(ledger).length, 1);
    assert.deepEqual(calls, []);
    assert.equal(entryOf(ledger, "shop").handling, "to-human");
  });

  test("CT-17 以前子任务的叫停读不出：这一轮不开（每小时提醒一次），读得出、没叫停再开；一次一个时不去读", async () => {
    const ledger = makeLedger({ deps: { shop: [], blog: [] } });
    parkedShop(ledger);
    const { cezar } = await cycle(ledger, 1);
    Object.assign(children(ledger)[0], { status: "merged", prNumber: 20, mergeSha: sha("e") });
    await cycle(ledger, 30, { cezar });
    Object.assign(entryOf(ledger, "shop"), { status: "parked", parkedAt: at(40), parkCause: "contract-missing", prNumber: 7, headSha: sha("f") });
    const broken = await cycle(ledger, 50, { cezar, extra: childOn({ readVeto: vetoOf({ 20: new Error("offline") }) }) });
    assert.equal(children(ledger).length, 1);
    assert.equal(entryOf(ledger, "shop").handling, undefined, "还没定，不转给你");
    assert.ok(broken.svc.notices.some((n) => n.text.includes("读不出子任务 PR 上有没有你的叫停")));
    const calls = [];
    const readVeto = (pr) => { calls.push(pr); return vetoOf({})(pr); };
    await cycle(ledger, 60, { cezar, extra: childOn({ readVeto }) });
    assert.equal(children(ledger).length, 2, "没叫停：开 child-2");
    assert.equal(entryOf(ledger, "shop").handling, "child:child-2");
    // child-2 在跑：另一个板块搁置了（它以前也开过子任务，本该要读叫停），一次一个，不去读
    // （另一个停因码，免得先撞上 contract-missing 这一批的上限）
    ledger.repairs.push({ ...children(ledger)[0], ref: "child-9", parents: ["blog"], prNumber: 30, childDone: true, status: "merged", cause: "spec-suspect", childKind: "erratum" });
    Object.assign(entryOf(ledger, "blog"), { status: "parked", parkedAt: at(61), parkCause: "spec-suspect", prNumber: 8, headSha: sha("8") });
    calls.length = 0;
    await cycle(ledger, 70, { cezar, extra: childOn({ readVeto }) });
    assert.deepEqual(calls, []);
    assert.equal(children(ledger).length, 3);
    // child-2 结束以后再开：这回要读 blog 以前那个子任务的叫停
    Object.assign(children(ledger).find((entry) => entry.ref === "child-2"), { status: "blocked", prNumber: 21 });
    await cycle(ledger, 80, { cezar, extra: childOn({ readVeto }) });
    assert.ok(calls.includes(30), JSON.stringify(calls));
  });
});

describe("CT 高保障档的维护者入口（child-scope.mjs entry，授权清单 A14）", () => {
  const MAIN = "a".repeat(40);
  const HEAD = "b".repeat(40);
  const highTable = table([
    "| contract-missing | 地基修订 | 开 | 开 | 开 | 2 |",
    "| spec-suspect | 锁定用例勘误 | 开 | 开 | 关 | 2 |",
  ]);
  // files：main 上的文件；view：gh pr view 的返回；diff：相对 integration 的改动（git diff --name-status 的原文）
  function entryIo({ files = {}, view = {}, diff = "M\tsrc/core/a.ts\n", prHead = HEAD, fetchFails = false } = {}) {
    const main = { "docs/tier.md": "tier: high\n", "docs/modules.json": MODULES, "docs/ops/authorizations.md": highTable, ...files };
    const calls = [];
    return {
      calls,
      git: (...args) => {
        calls.push(args.join(" "));
        if (args[0] === "fetch") {
          if (fetchFails) throw new Error("offline");
          return "";
        }
        if (args[0] === "show-ref") return MAIN + " refs/remotes/origin/main\n";
        if (args[0] === "cat-file") return "commit\n";
        if (args[0] === "show") {
          const path = args[1].slice(args[1].indexOf(":") + 1);
          if (!args[1].startsWith(MAIN + ":") || main[path] === null || main[path] === undefined) throw new Error("no blob " + args[1]);
          return main[path];
        }
        if (args[0] === "rev-parse") return prHead + "\n";
        if (args[0] === "diff") return diff;
        throw new Error("unexpected git " + args.join(" "));
      },
      gh: () => JSON.stringify({ state: "OPEN", isCrossRepository: false, headRefName: "fix/foundation-3", headRefOid: HEAD, baseRefName: "integration", ...view }),
    };
  }

  test("CT-18 全部对上（高保障档、子任务分支、目标 integration、头相符、地基修订、表里对高保障档开着）→ 可以合；改动种类按 main 上的可写路径算", () => {
    const io = entryIo();
    assert.deepEqual(checkEntry(io, { pr: 12, head: HEAD }), { ok: true, kind: "repair" });
    assert.ok(io.calls.some((call) => call.includes("+refs/pull/12/head:refs/remotes/pr/12")), "头从 GitHub 取");
    assert.ok(io.calls.includes("diff --name-status --no-renames refs/remotes/origin/integration..." + HEAD));
  });

  test("CT-19 不合（退出 6，交给你）：档位不是 high、表里这一类对高保障档关着、分支不是子任务、目标不是 integration、头变了、跨仓库、改动夹带或越界；读不到（退出 1）", () => {
    const refused = [
      ["档位", { files: { "docs/tier.md": "tier: standard\n" } }, /只用于高保障档/],
      ["档位读不出", { files: { "docs/tier.md": null } }, /读不出档位/],
      ["勘误关着", { diff: "M\te2e/acceptance/shop.spec.ts\n" }, /锁定用例勘误对高保障档没开/],
      ["表没有这一节", { files: { "docs/ops/authorizations.md": "# 授权清单\n" } }, /地基修订对高保障档没开/],
      ["分支", { view: { headRefName: "module/shop" } }, /只合子任务/],
      ["目标", { view: { baseRefName: "main" } }, /目标不是 integration/],
      ["头（PR 上）", { view: { headRefOid: "c".repeat(40) } }, /头已经不是/],
      ["头（取到的）", { prHead: "c".repeat(40) }, /头已经不是/],
      ["跨仓库", { view: { isCrossRepository: true } }, /不是开着的同仓库 PR/],
      ["已合并", { view: { state: "MERGED" } }, /不是开着的同仓库 PR/],
      ["夹带", { diff: "M\tsrc/core/a.ts\nM\t.github/workflows/ci.yml\n" }, /\.github\/workflows\/ci\.yml 不在允许的范围里/],
      ["越界", { diff: "M\tsrc/shop/a.ts\n" }, /src\/shop\/a\.ts 不在允许的范围里/],
      ["没有改动", { diff: "" }, /没有改动/],
    ];
    for (const [name, options, pattern] of refused) {
      const got = checkEntry(entryIo(options), { pr: 12, head: HEAD });
      assert.equal(got.ok, false, name);
      assert.equal(got.code, 6, name);
      assert.match(got.reason, pattern, name);
    }
    assert.deepEqual(checkEntry(entryIo({ fetchFails: true }), { pr: 12, head: HEAD }).code, 1);
    assert.equal(checkEntry(entryIo(), { pr: "x", head: HEAD }).code, 6);
    assert.equal(checkEntry(entryIo(), { pr: 12, head: "short" }).code, 6);
  });
});

describe("CT 一个子任务给几个板块（停因码相同的跟着等）", () => {
  const parkedBlog = (ledger, extra = {}) => Object.assign(entryOf(ledger, "blog"), {
    status: "parked", parkedAt: at(2), parkCause: "contract-missing", prNumber: 8, headSha: sha("8"), ...extra,
  });

  test("CT-20 两个板块同一轮搁置、停因码相同：只开 child-1，第二个跟着等；任务卡列出两个板块；第二个不算开过子任务、不占每批上限；看板上两个都在跑", async () => {
    const ledger = makeLedger({ deps: { shop: [], blog: [] } });
    parkedShop(ledger);
    parkedBlog(ledger);
    const { svc, cezar } = await cycle(ledger, 1);
    assert.equal(children(ledger).length, 1);
    assert.deepEqual(children(ledger)[0].parents, ["shop", "blog"]);
    assert.equal(entryOf(ledger, "blog").handling, "child:child-1");
    assert.equal(entryOf(ledger, "blog").autoChildren, undefined);
    const task = cezar.submitted.find((item) => item.workflow === "foundation-revision");
    assert.match(task.task, /Waiting modules:\n- shop: draft PR #7, branch module\/shop\n- blog: draft PR #8, branch module\/blog\n/);
    assert.ok(svc.notices.some((n) => n.event === "update" && /blog 停下的原因和正在做的子任务 child-1（地基修订）一样，先等它/.test(n.text)));
    assert.ok(ledger.events.some((e) => e.command === "child-join" && e.ref === "blog" && e.to === "child:child-1" && e.reason === "contract-missing"));
    const rows = rowsFromCloud(ledger).rows;
    assert.deepEqual(rows.filter((row) => row.child).map((row) => row.ref).sort(), ["blog", "shop"]);
    validateLedger(ledger);
  });

  test("CT-21 子任务合进去：两个板块都开下一次尝试续做；没做成：两个都回到等你决定（叫停只读一次）", async () => {
    const merged = makeLedger({ deps: { shop: [], blog: [] } });
    parkedShop(merged);
    parkedBlog(merged);
    const first = await cycle(merged, 1);
    Object.assign(children(merged)[0], { status: "merged", prNumber: 20, mergeSha: sha("e") });
    await cycle(merged, 30, { cezar: first.cezar });
    assert.deepEqual([entryOf(merged, "shop").attempt, entryOf(merged, "blog").attempt], [2, 2]);
    assert.deepEqual([entryOf(merged, "shop").resumes, entryOf(merged, "blog").resumes], [1, 1]);

    const failed = makeLedger({ deps: { shop: [], blog: [] } });
    parkedShop(failed);
    parkedBlog(failed);
    const again = await cycle(failed, 1);
    Object.assign(children(failed)[0], { status: "blocked", prNumber: 20 });
    const calls = [];
    const readVeto = (pr) => { calls.push(pr); return { vetoed: false, state: "none" }; };
    await cycle(failed, 30, { cezar: again.cezar, extra: childOn({ readVeto }) });
    assert.deepEqual([entryOf(failed, "shop").handling, entryOf(failed, "blog").handling], ["to-human", "to-human"]);
    assert.deepEqual(calls, [20], "同一个子任务的叫停只读一次");
  });

  test("CT-22 不跟着等：停因码不同的照旧排队（一次一个）；续做满 2 次、没有草稿 PR、你叫停过的 → 回到等你决定", async () => {
    const other = makeLedger({ deps: { shop: [], blog: [] } });
    parkedShop(other);
    parkedBlog(other, { parkCause: "type-sync" });
    await cycle(other, 1);
    assert.deepEqual(children(other)[0].parents, ["shop"]);
    assert.equal(entryOf(other, "blog").handling, undefined, "停因码不同：等 child-1 结束后再开自己的");
    for (const [text, change] of [["续做过 2 次", { resumes: 2 }], ["没有草稿 PR", { prNumber: null }], ["你叫停过它的子任务", { noAutoChild: true }]]) {
      const ledger = makeLedger({ deps: { shop: [], blog: [] } });
      parkedShop(ledger);
      parkedBlog(ledger, change);
      const { svc } = await cycle(ledger, 1);
      assert.deepEqual(children(ledger)[0].parents, ["shop"], text);
      assert.equal(entryOf(ledger, "blog").handling, "to-human", text);
      assert.ok(svc.notices.some((n) => n.text.includes(text)), text);
    }
  });
});
