// 审查回执 → 债务台账的行（纯函数；导入本文件没有任何副作用）。
// .ai/bin/debt.mjs 记台账、merge-gate.mjs 核对"欠账编号在地基审查里登记过"都从这里取，两边是同一套规则。
// 放在 .github/scripts/：merge-gate.mjs 从可信副本里运行，而 debt.mjs 在那里只作为子进程运行，不在判定进程里导入。

export const GATES = Object.freeze(["F2-testnet", "G2-prod", "none"]);
export const DEBT_ID = /^D-([1-9][0-9]*)-([A-Za-z0-9_-]{1,24})$/;
export const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

// 单元格：去换行与控制字符、| 换成 /、压空白、截 200 字；空了写 —。
export function cell(text, { repro = false } = {}) {
  let value = String(text ?? "").replace(CONTROL, " ");
  if (repro) value = value.replace(/`/g, "'");
  value = value.replace(/\|/g, "/").replace(/\s+/g, " ").trim().slice(0, 200).trim();
  if (value === "") return "—";
  return repro ? "`" + value.slice(0, 198) + "`" : value;
}

// record：签发后的回执（receipt-<头> 产物里的 JSON）。failed 为真：回执的状态是失败（被越过审查合并），处置为 open 的必修项也生成 open 行。
export function rowsFromReceipt(record, { pr, headSha, owner, module = owner, runId, failed = false } = {}) {
  const source = `PR #${pr} @${String(headSha).slice(0, 7)} run ${runId ?? "?"}`;
  const rows = [];
  for (const item of Array.isArray(record?.findings) ? record.findings : []) {
    const id = `D-${pr}-${String(item?.id ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24)}`;
    if (!DEBT_ID.test(id)) continue;
    let status = null;
    let gate = GATES.includes(item.gate) ? item.gate : "none";
    if (item.disposition === "deferred") status = "open";
    else if (item.disposition === "dismissed") status = "dismissed";
    else if (failed && item.disposition === "open" && item.kind === "must") {
      status = "open";
      gate = "F2-testnet";
    }
    if (status === null) continue;
    rows.push({
      id, module: cell(module), owner: cell(owner), severity: cell(item.severity), risk: cell(item.risk), gate, status, summary: cell(item.summary),
      repro: cell(item.repro, { repro: true }), source, closeEvidence: "—",
    });
  }
  return rows;
}
