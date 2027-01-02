// 服务器看护（.ai/bin/watch-chain.mjs，手册 3.5.3"服务器看护"）：每条规则的触发与不触发、排除项、去重；提交服务的心跳和两个单元文件的接线。WC-1 起。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { watchChain } from "../../../.ai/bin/watch-chain.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path) => readFileSync(root + path, "utf8");
const T0 = "2027-01-01T10:00:00.000Z";
const at = (minutes) => new Date(Date.parse(T0) + minutes * 60000).toISOString();
const UP = { active: true, result: "success", status: 0 };

const entry = (ref, status, extra = {}) => ({ ref, id: ref, kind: "module", status, attempt: 1, expectedBranch: "module/" + ref, ...extra });
const ledgerOf = (modules, repairs = [], extra = {}) => ({ batch: "b", deliveryBase: "integration", modules, repairs, ...extra });
// 连续跑几次（每次 minutes 分钟之后），把上一次的状态交给下一次；返回每一次的提醒键
function runs(base, times) {
  let state = {};
  const keys = [];
  for (const [minutes, over = {}] of times) {
    const got = watchChain({ project: "p", batch: "b", service: UP, aliveAt: at(minutes), aheadOf: () => 0, ...base, ...over, state, now: at(minutes) });
    state = got.state;
    keys.push(got.notices.map((notice) => notice.key));
  }
  return { keys, state };
}

describe("WC 看护规则", () => {
  test("WC-1 提交服务停了：批次没收尾就提醒；正常停止、退出 78（配置错误，服务自己通知过）、台账已收尾的不提醒；读不到 systemctl 也提醒", () => {
    const ledger = ledgerOf([entry("shop", "pending")]);
    const once = (service, over = {}) => watchChain({ project: "p", batch: "b", ledger, service, state: {}, now: T0, ...over }).notices.map((n) => n.key);
    assert.deepEqual(once({ active: false, result: "exit-code", status: 1 }), ["service-down"]);
    assert.deepEqual(once({ active: false, result: "signal", status: 9 }), ["service-down"]);
    assert.deepEqual(once({ active: false, result: "success", status: 0 }), []);
    assert.deepEqual(once({ active: false, result: "exit-code", status: 78 }), []);
    assert.deepEqual(once({ active: false, result: "exit-code", status: 1 }, { ledger: ledgerOf([], [], { closedAt: T0 }) }), []);
    assert.deepEqual(once(null), ["service-unreadable"]);
    const text = watchChain({ project: "p", batch: "b", ledger, service: { active: false, result: "exit-code", status: 1 }, state: {}, now: T0 }).notices[0].text;
    assert.match(text, /journalctl --user -u submit-modules@p/);
  });

  test("WC-2 卡住：服务在运行、心跳超过 20 分钟没更新才提醒；没有心跳文件（旧版服务）不判", () => {
    const ledger = ledgerOf([entry("shop", "running")]);
    const once = (aliveAt) => watchChain({ project: "p", batch: "b", ledger, service: UP, aliveAt, state: {}, now: at(30) }).notices.map((n) => n.key);
    assert.deepEqual(once(at(0)), ["hung"]);
    assert.deepEqual(once(at(15)), []);
    assert.deepEqual(once(null), []);
  });

  test("WC-3 没进展：2 小时里没收尾的条目一点没变，没有在跑的、等你的，也不是在等集成测试 → 提醒，列出在等的条目；有变化就重新计时", () => {
    const stuck = ledgerOf([entry("shop", "pending", { waitReason: "dispatch-stopped" }), entry("blog", "merged")]);
    const { keys } = runs({ ledger: stuck }, [[0], [60], [119], [121]]);
    assert.deepEqual(keys, [[], [], [], ["stalled"]]);
    const text = watchChain({ project: "p", batch: "b", ledger: stuck, service: UP, aliveAt: at(121), state: runs({ ledger: stuck }, [[0]]).state, now: at(121) }).notices[0].text;
    assert.match(text, /2 小时没有进展：shop（dispatch-stopped）在等/);
    // 中途有变化：从变化那一刻重新算
    const changed = ledgerOf([entry("shop", "pending", { waitReason: "other" }), entry("blog", "merged")]);
    assert.deepEqual(runs({ ledger: stuck }, [[0], [100, { ledger: changed }], [130, { ledger: changed }]]).keys.at(-1), []);
  });

  test("WC-4 不算没进展：有条目在跑（归服务里的看门狗）、有条目在等你（搁置、待对账、外部 PR）、在等集成测试、只剩 AI 推迟的搁置、服务没在运行", () => {
    const cases = [
      ["在跑", [entry("shop", "pending"), entry("blog", "running")]],
      ["搁置等你", [entry("shop", "pending"), entry("blog", "parked", { parkCause: "must-human:1" })]],
      ["待对账", [entry("shop", "pending"), entry("blog", "reconcile")]],
      ["外部 PR", [entry("shop", "pending"), entry("blog", "external")]],
      ["等集成", [entry("shop", "pending", { integrationWaitSince: T0 })]],
      ["只剩推迟", [entry("blog", "parked", { parkCause: "ai-deferred" })]],
    ];
    for (const [name, modules] of cases) {
      assert.deepEqual(runs({ ledger: ledgerOf(modules) }, [[0], [130]]).keys.at(-1), [], name);
    }
    // 子任务在替它做的搁置不算等你
    const working = ledgerOf([entry("shop", "pending"), entry("blog", "parked", { parkCause: "contract-missing", handling: "child:child-1" })],
      [{ kind: "child", ref: "child-1", id: "foundation", status: "pending", parents: ["blog"], waitReason: null }]);
    assert.deepEqual(runs({ ledger: working }, [[0], [130]]).keys.at(-1), ["stalled"]);
    assert.deepEqual(runs({ ledger: ledgerOf([entry("shop", "pending")]) }, [[0], [130, { service: { active: false, result: "success", status: 0 } }]]).keys.at(-1), []);
  });

  test("WC-5 子任务合并后 30 分钟还有板块在等它 → 提醒；板块接着做了就不提醒", () => {
    const child = { kind: "child", ref: "child-1", id: "foundation", status: "merged", parents: ["shop"] };
    const waiting = ledgerOf([entry("shop", "parked", { handling: "child:child-1" })], [child]);
    assert.deepEqual(runs({ ledger: waiting }, [[0], [20], [31]]).keys, [[], [], ["child-idle-child-1"]]);
    const resumed = ledgerOf([entry("shop", "pending", { attempt: 2 })], [child]);
    assert.deepEqual(runs({ ledger: resumed }, [[0], [31]]).keys.at(-1), []);
  });

  test("WC-6 分支有没推送的提交：条目 15 分钟没变、不在跑也不待提交，才去数；在跑的、刚变的、没有分支的不看", () => {
    const asked = [];
    const aheadOf = (branch) => { asked.push(branch); return ["module/shop", "module/done"].includes(branch) ? 2 : 0; };
    const ledger = ledgerOf([entry("shop", "parked", { parkCause: "must-human:1" }), entry("cart", "running"), entry("blog", "blocked", { expectedBranch: null }),
      entry("done", "merged")]);
    const { keys } = runs({ ledger, aheadOf }, [[0], [10], [16]]);
    assert.deepEqual(keys, [[], [], ["unpushed-shop"]]);
    assert.ok(!asked.includes("module/cart"), "在跑的不看");
    assert.ok(!asked.includes("module/done"), "已合并的不看（远端分支合并后常被删，squash 过的提交会被误当成没推送）");
  });

  test("WC-7 去重：同一个问题每小时最多一次；发不出去的由外面一层删掉键，下一次再发；换了批次从头算", () => {
    const down = { active: false, result: "exit-code", status: 1 };
    const ledger = ledgerOf([entry("shop", "pending")]);
    const { keys, state } = runs({ ledger, service: down }, [[0], [10], [59], [61]]);
    assert.deepEqual(keys, [["service-down"], [], [], ["service-down"]]);
    const other = watchChain({ project: "p", batch: "c", ledger, service: down, state, now: at(62) });
    assert.deepEqual(other.notices.map((n) => n.key), ["service-down"], "新批次不沿用旧批次的去重");
  });
});

describe("WC 接线", () => {
  test("WC-8 提交服务每走一轮写心跳 <批次>.alive；看护单元读同一个设置文件、只运行 watch-chain.mjs；计时器每 10 分钟一次", () => {
    const submit = read(".ai/bin/submit-modules.mjs");
    const loop = submit.indexOf("for (;;) {");
    const beat = submit.indexOf("fs.writeFileSync(join(directory, batch + '.alive')");
    assert.ok(loop > 0 && beat > loop && beat < submit.indexOf("await deliverModules(ledger, services);", loop), "心跳在每一轮开头");
    const unit = read(".ai/systemd/watch-chain@.service");
    assert.match(unit, /^Type=oneshot$/m);
    assert.match(unit, /^EnvironmentFile=%h\/cezar-state\/%i\/submit-modules\.env$/m);
    assert.match(unit, /exec node "\$CEZAR_PROJECT_ROOT\/\.ai\/bin\/watch-chain\.mjs" "\$1"' _ %i$/m);
    const timer = read(".ai/systemd/watch-chain@.timer");
    assert.match(timer, /^OnUnitActiveSec=10min$/m);
    assert.match(timer, /^Unit=watch-chain@%i\.service$/m);
    const code = read(".ai/bin/watch-chain.mjs");
    assert.ok(!/\bgh\b['"]/.test(code) && !/'(?:restart|stop|kill)'/.test(code), "不调用 gh，不重启、不停服务");
  });
});
