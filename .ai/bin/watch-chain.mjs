// 服务器看护（云端版，手册 3.5.3"服务器看护"）：watch-chain@<项目>.timer 每 10 分钟以 agent 运行一次 node .ai/bin/watch-chain.mjs <项目>。
// 只读加提醒：不重启、不取消、不改台账，也不碰 GitHub。它看提交服务自己看不到的事：
//   service-down  提交服务不在运行，批次又没收尾（正常停止、退出 78 的配置错误、台账已收尾的不算）
//   hung          提交服务在运行，但心跳（它每走一轮写的 ~/cezar-state/<项目>/<批次>.alive）超过 20 分钟没更新
//   stalled       2 小时里没收尾的条目一点没变（状态、尝试、PR、头、等待原因），没有条目在跑、在等你，也不是在等集成测试
//   child-idle    子任务已经合并，30 分钟后还有板块停在"等这个子任务"（提交服务本该让它接着做）
//   unpushed      服务器副本里某个条目的分支有没推送的提交，这个条目 15 分钟没变了（运行停在推送之前）
// 一次运行跑太久由提交服务里的看门狗（batch-watch.mjs）提醒，这里不重复；审查后台作业没人接也不在这里看。同一个问题每小时最多提醒一次。
// 状态（指纹、第一次看到的时间、提醒过的键）存在 ~/cezar-state/<项目>/watch-chain.json。设置取自提交服务的同一个设置文件（单元里 EnvironmentFile）。
// 导入本文件没有副作用；watchChain 是纯函数，外部读写都在 main 里。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FINAL, readLedger, workingParents } from './batch-state.mjs';

export const HUNG_MIN = 20;
export const STALL_MIN = 120;
export const CHILD_IDLE_MIN = 30;
export const UNPUSHED_MIN = 15;
export const REPEAT_MIN = 60;

const minutes = (fromIso, nowMs) => (Number.isFinite(Date.parse(fromIso)) ? (nowMs - Date.parse(fromIso)) / 60000 : 0);
const entriesOf = (ledger) => [...(ledger?.modules ?? []), ...(ledger?.repairs ?? [])];
const refOf = (entry) => entry?.ref ?? entry?.id ?? '?';
const shapeOf = (entry) => JSON.stringify([refOf(entry), entry.status, entry.attempt ?? null, entry.prNumber ?? null, entry.headSha ?? null,
  entry.runId ?? null, entry.waitReason ?? null, entry.handling ?? null]);

// 在等你：搁置（不是 AI 推迟到下一批、也没有子任务在替它做）、待对账、等外部 PR 合并。
function waitingForYou(ledger) {
  const working = workingParents(ledger);
  return entriesOf(ledger).filter((entry) => entry.status === 'reconcile' || entry.status === 'external' ||
    (entry.status === 'parked' && entry.parkCause !== 'ai-deferred' && !working.has(entry.ref)));
}

// input: { project, batch, ledger（读不到是 null）, service（{ active, result, status } 或 null 表示读不到）, aliveAt（ISO 或 null）,
//          aheadOf（branch → 没推送的提交数；读不到返回 null）, state（上一次存下的，可以是 {}）, now（ISO） }
// → { notices: [{ key, text }], state }
export function watchChain({ project, batch, ledger, service, aliveAt = null, aheadOf = () => null, state = {}, now }) {
  const nowMs = Date.parse(now);
  const next = { batch, fingerprint: null, since: null, entries: {}, childSeen: {}, sent: { ...(state.batch === batch ? state.sent ?? {} : {}) } };
  const old = state.batch === batch ? state : {};
  const found = [];
  const head = '看护：项目 ' + project + ' 批次 ' + batch + '：';
  const closed = Boolean(ledger?.closedAt);

  // 提交服务停了 / 卡住了
  if (service === null) {
    found.push({ key: 'service-unreadable', text: head + '读不到提交服务 submit-modules@' + project + ' 的状态（systemctl），看护这一项没做成。' });
  } else if (!service.active) {
    const normal = (service.result === 'success' && service.status === 0) || service.status === 78;
    if (!closed && !normal) {
      found.push({ key: 'service-down', text: head + '提交服务停了（' + (service.result || '未知') + '，退出码 ' + (service.status ?? '未知') +
        '），批次还没收尾。看原因：journalctl --user -u submit-modules@' + project + ' -n 50；处理好后 systemctl --user restart submit-modules@' + project + '。' });
    }
  } else if (aliveAt !== null && minutes(aliveAt, nowMs) > HUNG_MIN) {
    found.push({ key: 'hung', text: head + '提交服务在运行，但 ' + Math.floor(minutes(aliveAt, nowMs)) + ' 分钟没走完一轮（卡住了）。看日志：journalctl --user -u submit-modules@' +
      project + ' -n 50；确认卡住后 systemctl --user restart submit-modules@' + project + '（台账会原样恢复）。' });
  }

  if (ledger && !closed) {
    const open = entriesOf(ledger).filter((entry) => !FINAL.has(entry.status));
    // 整批没进展
    const fingerprint = JSON.stringify(open.map(shapeOf));
    next.fingerprint = fingerprint;
    next.since = old.fingerprint === fingerprint && old.since ? old.since : now;
    const running = open.some((entry) => ['running', 'submitting'].includes(entry.status));
    const pending = open.filter((entry) => entry.status === 'pending' && !entry.integrationWaitSince);
    if (service?.active && !running && pending.length > 0 && waitingForYou(ledger).length === 0 && minutes(next.since, nowMs) >= STALL_MIN) {
      const list = pending.slice(0, 5).map((entry) => refOf(entry) + (entry.waitReason ? '（' + entry.waitReason + '）' : '')).join('、');
      found.push({ key: 'stalled', text: head + Math.floor(minutes(next.since, nowMs) / 60) + ' 小时没有进展：' + list + (pending.length > 5 ? ' 等 ' + pending.length + ' 项' : '') +
        '在等，没有在跑的、也没有等你的。看 bash .ai/bin/ledger.sh status 和提交服务的日志。' });
    }
    // 每个条目多久没变（unpushed 用）
    for (const entry of entriesOf(ledger)) {
      const shape = shapeOf(entry);
      const before = old.entries?.[refOf(entry)];
      next.entries[refOf(entry)] = { shape, since: before?.shape === shape && before.since ? before.since : now };
    }
    // 子任务合了，板块还在等它
    for (const child of (ledger.repairs ?? []).filter((entry) => entry.kind === 'child' && entry.status === 'merged')) {
      const stuck = (child.parents ?? []).filter((ref) => ledger.modules.some((module) => module.ref === ref && module.status === 'parked' && module.handling === 'child:' + child.ref));
      if (stuck.length === 0) continue;
      const since = old.childSeen?.[child.ref] ?? now;
      next.childSeen[child.ref] = since;
      if (minutes(since, nowMs) >= CHILD_IDLE_MIN) {
        found.push({ key: 'child-idle-' + child.ref, text: head + '子任务 ' + child.ref + ' 已经合并 ' + Math.floor(minutes(since, nowMs)) + ' 分钟，' + stuck.join('、') +
          ' 还停在等它，没有接着做。看提交服务的日志；要手动续做：bash .ai/bin/ledger.sh redo <板块> --keep-branch --reason "<一句话>"。' });
      }
    }
    // 分支有没推送的提交
    for (const entry of entriesOf(ledger)) {
      // 在跑、待提交的还没到推送；已合并、已跳过的分支合并后常被删掉，拿交付分支比会把 squash 过的提交当成没推送
      if (['running', 'submitting', 'pending', 'merged', 'skipped'].includes(entry.status) || typeof entry.expectedBranch !== 'string' || !entry.expectedBranch) continue;
      if (minutes(next.entries[refOf(entry)].since, nowMs) < UNPUSHED_MIN) continue;
      const ahead = aheadOf(entry.expectedBranch);
      if (Number.isSafeInteger(ahead) && ahead > 0) {
        found.push({ key: 'unpushed-' + refOf(entry), text: head + refOf(entry) + ' 的分支 ' + entry.expectedBranch + ' 在服务器副本里有 ' + ahead +
          ' 个没推送的提交（状态 ' + entry.status + '）：运行可能停在推送之前。先看 git -C <副本> log origin/' + entry.expectedBranch + '..' + entry.expectedBranch + '，不要直接删。' });
      }
    }
  }

  // 同一个问题每小时最多一次
  const notices = [];
  for (const item of found) {
    const last = next.sent[item.key];
    if (last && minutes(last, nowMs) < REPEAT_MIN) continue;
    next.sent[item.key] = now;
    notices.push(item);
  }
  for (const [key, at] of Object.entries(next.sent)) if (minutes(at, nowMs) > 24 * 60) delete next.sent[key];
  return { notices, state: next };
}

// ───────── 外面一层：读设置、台账、systemd、git，发通知 ─────────

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function readService(project, env) {
  const scope = env.CEZ_WATCH_SYSTEMCTL === 'system' ? [] : ['--user'];
  const result = spawnSync('systemctl', [...scope, 'show', 'submit-modules@' + project + '.service', '-p', 'ActiveState', '-p', 'Result', '-p', 'ExecMainStatus'],
    { encoding: 'utf8', timeout: 20000, windowsHide: true });
  if (result.status !== 0) return null;
  const fields = Object.fromEntries(String(result.stdout).split(/\r?\n/).filter((line) => line.includes('=')).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  if (!fields.ActiveState) return null;
  return { active: ['active', 'activating', 'reloading'].includes(fields.ActiveState), result: fields.Result ?? '', status: Number(fields.ExecMainStatus ?? NaN) };
}

function aheadIn(root, deliveryBase) {
  const git = (...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 20000, windowsHide: true });
  return (branch) => {
    if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch.includes('..')) return null;
    if (git('rev-parse', '--verify', '--quiet', 'refs/heads/' + branch).status !== 0) return 0;
    const remote = git('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/' + branch).status === 0 ? 'refs/remotes/origin/' + branch : 'refs/remotes/origin/' + deliveryBase;
    const counted = git('rev-list', '--count', remote + '..refs/heads/' + branch);
    return counted.status === 0 ? Number(String(counted.stdout).trim()) : null;
  };
}

export function main(argv = process.argv.slice(2), env = process.env) {
  const project = argv[0];
  const batch = env.CEZAR_BATCH;
  const root = env.CEZAR_PROJECT_ROOT;
  if (!NAME.test(project ?? '') || env.CEZAR_PROJECT_NAME !== project || !NAME.test(batch ?? '') || !root) {
    console.error('usage: watch-chain.mjs <项目>（由 watch-chain@<项目>.service 运行，设置取自 ~/cezar-state/<项目>/submit-modules.env）');
    return 2;
  }
  const directory = join(homedir(), 'cezar-state', project);
  const stateFile = join(directory, 'watch-chain.json');
  let state = {};
  try {
    state = JSON.parse(readFileSync(stateFile, 'utf8'));
  } catch {
    state = {};
  }
  let ledger = null;
  try {
    ledger = existsSync(join(directory, batch + '.json')) ? readLedger(join(directory, batch + '.json')) : null;
  } catch {
    ledger = null;
  }
  let aliveAt = null;
  try {
    aliveAt = new Date(statSync(join(directory, batch + '.alive')).mtimeMs).toISOString();
  } catch {
    aliveAt = null;
  }
  const now = new Date().toISOString();
  const { notices, state: saved } = watchChain({
    project, batch, ledger, service: readService(project, env), aliveAt, aheadOf: aheadIn(root, ledger?.deliveryBase ?? 'integration'), state, now,
  });
  const script = join(homedir(), 'cezar-bin', 'notify.sh');
  for (const notice of notices) {
    console.log(notice.text);
    if (!existsSync(script)) continue;
    const sent = spawnSync('bash', [script, project, 'watch'], { input: notice.text.slice(0, 3200), timeout: 30000, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    // 没发出去就不记成"提醒过"，下一次（10 分钟后）再发
    if (sent.status !== 0) delete saved.sent[notice.key];
  }
  writeFileSync(stateFile, JSON.stringify(saved, null, 2) + '\n', { mode: 0o600 });
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main();
