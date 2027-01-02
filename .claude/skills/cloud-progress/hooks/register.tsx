// 开发进度侧边栏（云端版、本地版都能用，随模板放在项目的 .claude/skills/cloud-progress/，信任项目文件夹后自动加载）：
// 每隔几分钟跑一次项目的 progress.mjs（快照 progress/1），画在对话右边：
// 现在走到哪一阶段（E1 地基、E1b～E3、F1、F2）、一句话状况、预计完成时间（最初估计、已经跑了多久、完成了大约多少、
// 现在预计的大概时间和最晚时间）、地基按段的进度或批次里每个板块、要你做的事、最近的变化。
// 状况变了、写完一段、合并、搁置、预计时间大幅变动时弹一条提醒（放在提醒条上）。
// 状态栏一行摘要默认关（Claude Code 把插件的状态行画成黄色加 ⚠，像报警），用 /cloud-progress status on 打开。
// 自动接上：本地版项目在这个文件夹里直接跑；云端版读 D3 写下的 local/progress-target.json（不提交：SSH 的 Host 别名、服务器上的项目副本、
// 项目名、要不要 --as），经 SSH 跑。每次刷新都读阶段，这次会话第一次读到 E 或 F 时自动打开一次侧边栏（用 off 关过的不开，已经开着的不再开）。
// 终端不到约 144 列时，自动打开的侧边栏先不摆出来，等窗口拉宽；也可以直接输 /cloud-progress 打开。
//   /cloud-progress                         打开侧边栏并立即刷新
//   /cloud-progress set <ssh目标> <服务器上的项目副本> [项目名] [--as <用户>]   云端版：经 SSH 在服务器上跑。ssh 登进去的最好就是运行 Cezar 的用户（agent）；
//       不是的话加 --as agent，用 sudo -n -u agent 运行（要那个登录用户能免密码 sudo 成 agent）
//   /cloud-progress local                   本地版：在这个项目文件夹里直接跑 node .ai/bin/progress.mjs
//   /cloud-progress every <分钟>             刷新间隔，1～60，默认 2
//   /cloud-progress refresh                 立即刷新
//   /cloud-progress demo [e|f]              看示例数据（虚构）
//   /cloud-progress status on|off           状态栏那一行摘要的开关，默认关；关着时读不到会弹一条提醒（同一个错误只弹一次），侧边栏里照常显示
//   /cloud-progress off                     停止刷新、清掉状态栏、关侧边栏（设置留着，再打开 /cloud-progress 就恢复）
// 设置按项目文件夹分开存在本插件自己的存储里，不写进任何项目文件。progress.mjs 只写它自己的估算记录。
import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Batch, Config, Fill, FlowProps, Snapshot, View } from '../types'
import { drawFlow } from './flow'
import { remoteCommand } from './remote'

const PANE = 'cloud-progress'
const TITLE = '开发进度'
const view = atom({ plugin: 'cloud-progress', key: 'view' } as const, { snap: null, at: null, error: null, demo: null, events: [] } as View, {
  shape: 'view-2',
})

const WORKFLOW: Record<string, string> = {
  'foundation-delivery': '地基',
  'module-delivery': '板块',
  'final-report': '总报告',
  smoke: '冒烟',
}
const STEP: Record<string, string> = {
  start: '开始', scope: '核对范围', setup: '准备环境', implement: '写代码', verify: '本地检查', commit: '提交', sync: '合基线',
  reverify: '重新检查', disarm: '收尾检查', push: '推送', pr: '开 PR', ci: '等 CI', ci_red: 'CI 失败', ci_quota: 'CI 额度',
  ci_infra: 'CI 环境', infra_wait: '等环境恢复', review: '审查', review_changes: '按审查修改', rebut: '写异议', repro_check: '复现核对',
  arbitrate: '仲裁', retry: '重试', fix: '修复', decisions: '代决', decide: '代决', merge: '合并', wait_merged: '等合并',
  handoff: '交接', submit_review: '交审查', validate: '核对改动', writeup: '写失败说明', report: '写报告', facts: '事实表',
  checks: '等检查', notify: '发通知', judge_round: '宏观判断', round_move_on: '先往前走', judge_next: '判断下一步', next_wait: '等一等再试',
  next_move_on: '先往前走', judge_pause: '等一等再试', judge_retry: '换个修法', judge_wait: '等一等再试', next_defer: '记下停下的原因', next_ask: '记下停下的原因', park_infra: '记下停下的原因', park_deferred: '记下停下的原因', park_ask: '记下停下的原因', park_error: '记下停下的原因', park_other: '记下停下的原因', review_round: '按审查修改', move_on_note: '记下决定', reviewed: '看审查过没过', land: '推回 stage-0',
}
// 只有正常顺序上的步骤值得提醒；失败分支的节点不提
const MAIN_STEPS = new Set(['implement', 'verify', 'review', 'commit', 'push', 'pr', 'ci', 'merge', 'handoff', 'submit_review'])
const LEVEL: Record<string, [string, string]> = {
  done: ['✔', 'success'], error: ['✖', 'error'], you: ['●', 'warning'], waiting: ['◌', 'suggestion'],
  stuck: ['⚠', 'warning'], ok: ['●', 'success'], idle: ['○', 'inactive'],
}
const CLS: Record<string, [string, string, string]> = {
  merged: ['✔', '已合并', 'success'],
  running: ['●', '在跑', 'suggestion'],
  parked: ['⏸', '搁置', 'warning'],
  blocked: ['✖', '熔断', 'error'],
  pending: ['○', '排队', 'inactive'],
  skipped: ['–', '跳过', 'inactive'],
  reconcile: ['?', '待对账', 'warning'],
  unknown: ['?', '未知', 'warning'],
}
const STATUS_KEY = 'statusLine'

// 刷新和重启计时器的函数在 session.start 里造（它们直接用那次的 $），别的钩子通过这两个变量调用
let refreshNow: (() => Promise<void>) | null = null
let restart: (() => Promise<void>) | null = null
let timer: { cancel: () => void } | null = null
let busy = false
let prev: Snapshot | null = null
// 上一次刷新读不到时的错误（读到了就是 null）：状态行关着时，靠它判断要不要弹"读不到"的提醒
let lastError: string | null = null
// 设置按项目文件夹分开存：config:<文件夹>、off:<文件夹>
let cfgKey = 'config'
let offKey = 'off'
// 这次会话用的设置（手动设的，或每次启动重新认出的）
let cfgNow: Config | null = null
// 这次会话上一次读到的阶段（-1 是还没到 E，null 是还没读到）；从没到 E 变成 E、F 时自动打开一次侧边栏
let stageSeen: number | null = null
let autoOpened = false
let narrowTold = false
const TARGET_FILE = 'local/progress-target.json'
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const USER = /^[a-z_][a-z0-9_-]*$/
const HOST = /^[A-Za-z0-9][A-Za-z0-9._@-]*$/

// 云端版的连接文件（D3 由 AI 写，不提交）：{ "ssh": "<Host 别名>", "repo": "<服务器上的项目副本>", "project": "<项目名>", "as": "agent" 或 null }
export function targetFromFile(text: string, every: number): Config | string {
  let j: any
  try {
    j = JSON.parse(text)
  } catch {
    return TARGET_FILE + ' 不是合法的 JSON'
  }
  const ssh = j?.ssh
  const repo = j?.repo
  const project = j?.project ?? null
  const as = j?.as ?? null
  if (typeof ssh !== 'string' || !HOST.test(ssh)) return TARGET_FILE + ' 的 ssh 要写 ~/.ssh/config 里的 Host 别名'
  if (typeof repo !== 'string' || !repo || /[\n\r"'`$]/.test(repo)) return TARGET_FILE + ' 的 repo 要写服务器上项目副本的路径'
  if (project !== null && (typeof project !== 'string' || !SLUG.test(project))) return TARGET_FILE + ' 的 project 只能是小写字母、数字和短横线'
  if (as !== null && (typeof as !== 'string' || !USER.test(as))) return TARGET_FILE + ' 的 as 要写用户名或 null'
  const n = Number(j?.every)
  return { mode: 'ssh', target: ssh, repo, project, as, every: Number.isInteger(n) && n >= 1 && n <= 60 ? n : every, source: 'file' }
}

const stepName = (id: string | null | undefined) => (id ? STEP[id] ?? id : '未知步骤')
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s)
const pct = (f: number | null | undefined) => (typeof f === 'number' ? Math.round(f * 100) : 0)
const LOG_NOTE: Record<string, string> = {
  'seen-finished': '侧边栏第一次看到这次运行时它已经结束了，不知道实际用时，不记进估算记录',
  off: '这次没有写估算记录（--no-log）',
  'no-project': '读不到项目名，估算记录没地方写',
  'write-failed': '估算记录写不进去',
  'fix-not-estimated': '驾驶舱外的地基返修没有分段可估，不估完成时间，也不记进地基的估算记录',
}
const hhmm = (iso: string | null | undefined) => {
  if (!iso) return '--:--'
  const d = new Date(iso)
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}
// 不是今天的，前面加上几号
const when = (iso: string | null | undefined) => {
  if (!iso) return '--:--'
  const d = new Date(iso)
  const today = new Date()
  return (d.toDateString() === today.toDateString() ? '' : (d.getMonth() + 1) + '月' + d.getDate() + '日 ') + hhmm(iso)
}
const ago = (iso: string | null) => {
  if (!iso) return ''
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000))
  return m === 0 ? '刚刚' : m + ' 分钟前'
}
const dur = (min: number | null | undefined) => {
  if (min === null || min === undefined || !Number.isFinite(min)) return '--'
  const m = Math.round(min)
  return m >= 60 ? Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分' : m + ' 分钟'
}
// 提醒的 key 只能是 1～64 个英文字母、数字、_ 或 -（引擎规定，不合规的提醒直接丢掉）：用文字算一个短哈希
const toastKey = (text: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0
  return 'cloud-progress-' + h.toString(36)
}

// 流动进度条的填满过渡：和上一份快照比，这次新写完的段、新合并的板块，连同这次刷新的编号（真数据没有"什么时候合并的"）
let fillSeq = Date.now()
function fillOf(old: Snapshot | null, now: Snapshot): Fill | null {
  if (!old) return null
  fillSeq += 1
  const oldDone = new Set((old.foundation?.segments.done ?? []).map(d => d.n))
  const segs = (now.foundation?.segments.done ?? []).map(d => d.n).filter(n => !oldDone.has(n))
  const wasMerged = new Set((old.batch?.rows ?? []).filter(r => r.cls === 'merged').map(r => r.ref))
  const mods = (now.batch?.rows ?? []).filter(r => r.kind !== 'event' && r.cls === 'merged' && !wasMerged.has(r.ref)).map(r => r.ref)
  return { stamp: fillSeq, segs, mods }
}

// 流动进度条要的数据：只取快照里已有的字段
function flowProps(s: Snapshot, cols: number, fill: Fill | null): FlowProps {
  const f = s.foundation
  return {
    stage: s.stage, cols, level: s.health?.level ?? 'idle', text: s.health?.text ?? '',
    total: f?.segments.total ?? 0, done: (f?.segments.done ?? []).map(d => d.n),
    writing: Boolean(f && f.phase === 'implement' && f.active), fixing: Boolean(f?.fix && !f.fix.finished),
    mods: (s.batch?.rows ?? []).filter(r => r.kind !== 'event').map(r => ({ ref: r.ref, cls: deferred(r) ? 'pending' : r.cls })),
    fill,
  }
}

// AI 已决定推迟到下一批的搁置（停因码 ai-deferred）：不算等你，按"待开工"数
const deferred = (r: { cls: string; cause?: string | null }) => r.cls === 'parked' && r.cause === 'ai-deferred'

function counts(b: Batch | null | undefined) {
  const c = { merged: 0, running: 0, parked: 0, blocked: 0, pending: 0, total: 0 }
  if (!b) return c
  for (const r of b.rows ?? []) {
    if (r.kind === 'event') continue
    const k = (deferred(r) ? 'pending' : r.cls in c ? r.cls : 'pending') as keyof typeof c
    c[k]++
    c.total++
  }
  return c
}

function statusLine(v: View) {
  const s = v.snap
  if (!s) return v.error ? '开发进度：读不到（' + clip(v.error, 40) + '）' : undefined
  const parts: string[] = []
  const where = s.roadmap && s.roadmap.current >= 0 ? s.roadmap.steps[s.roadmap.current]?.label : null
  if (where) parts.push(where)
  const l = s.estimate?.live
  if (l && s.estimate?.kind === 'E1fix') parts.push('返修跑了 ' + dur(l.elapsedMin) + ' · 提交 ' + (s.estimate.fixCommits ?? 0) + ' 次')
  else if (l) {
    parts.push(l.finishedAt
      ? (l.outcome === 'failed' ? '停下时约 ' + pct(l.fraction) + '%' : hhmm(l.finishedAt) + ' 完成')
      : '约 ' + pct(l.fraction) + '% · 预计 ' + hhmm(l.p50At) + '（最晚 ' + hhmm(l.p80At) + '）')
  }
  if (s.health) parts.push(s.health.text)
  return (v.demo ? '示例 · ' : '') + parts.join(' · ')
}

// 和上一份快照比，挑出值得提醒的变化
function changes(old: Snapshot | null, now: Snapshot) {
  const out: View['events'] = []
  if (!old) return out
  const at = now.generatedAt
  const tone = (level: string): 'ok' | 'warn' | 'bad' | 'info' => (level === 'error' ? 'bad' : level === 'you' || level === 'stuck' ? 'warn' : level === 'done' ? 'ok' : 'info')
  if (old.health && now.health && old.health.level !== now.health.level) out.push({ at, text: now.health.text, tone: tone(now.health.level) })
  const of = old.foundation
  const nf = now.foundation
  if (of && nf) {
    for (const seg of nf.segments.done) {
      if (!of.segments.done.some(d => d.n === seg.n)) out.push({ at, text: '地基 ' + seg.n + '/' + nf.segments.total + ' 写完：' + clip(seg.subject, 30), tone: 'ok' })
    }
    if (nf.step && of.step !== nf.step && MAIN_STEPS.has(nf.step)) out.push({ at, text: '地基：' + stepName(of.step ?? 'implement') + ' → ' + stepName(nf.step), tone: 'info' })
    // 驾驶舱外的地基返修：新的返修提交
    const seen = new Set((of.fix?.commits ?? []).map(x => x.sha))
    for (const cm of [...(nf.fix?.commits ?? [])].reverse()) {
      if (of.fix && !seen.has(cm.sha)) out.push({ at, text: '地基返修提交：' + clip(cm.subject, 36), tone: 'ok' })
    }
    if (!of.fix && nf.fix) out.push({ at, text: '地基返修中（驾驶舱外）：已有 ' + nf.fix.count + ' 次返修提交', tone: 'info' })
  }
  const oc = counts(old.batch)
  const nc = counts(now.batch)
  if (nc.merged > oc.merged) out.push({ at, text: '又合并了 ' + (nc.merged - oc.merged) + ' 个板块（' + nc.merged + '/' + nc.total + '）', tone: 'ok' })
  if (nc.parked > oc.parked) out.push({ at, text: '有板块搁置，等你决定', tone: 'warn' })
  if (nc.blocked > oc.blocked) out.push({ at, text: '有板块熔断', tone: 'bad' })
  const oe = old.estimate
  const ne = now.estimate
  if (oe && ne && oe.id === ne.id && ne.kind !== 'E1fix' && !ne.live.finishedAt && ne.live.p50At && oe.live.p50At) {
    const shift = (Date.parse(ne.live.p50At) - Date.parse(oe.live.p50At)) / 60000
    if (Math.abs(shift) >= 30) out.push({ at, text: '预计完成改到 ' + hhmm(ne.live.p50At) + '（原来 ' + hhmm(oe.live.p50At) + '）', tone: shift > 0 ? 'warn' : 'ok' })
  }
  return out
}

// ---------------------------------------------------------------- 示例数据（虚构）

function demoSnap(stage: 'E' | 'F'): Snapshot {
  const now = Date.now()
  const iso = (minAgo: number) => new Date(now - minAgo * 60000).toISOString()
  const ahead = (min: number) => new Date(now + min * 60000).toISOString()
  const roadmap = { steps: [{ key: 'E1', label: 'E1 地基' }, { key: 'E', label: 'E1b～E3 验证与门禁' }, { key: 'F1', label: 'F1 批量开发' }, { key: 'F2', label: 'F2 验收' }], current: stage === 'E' ? 0 : 2 }
  if (stage === 'E') {
    return {
      schema: 'progress/1', executor: 'cloud', project: '记账小工具', generatedAt: iso(0), stage: 'E', batch: null, errors: [], line: '', roadmap,
      health: { level: 'ok', text: '正常推进 · 2 分钟前有改动' },
      foundation: {
        segments: {
          total: 5, totalSource: 'commits',
          done: [{ n: 1, at: iso(48), subject: '骨架、检查命令与依赖' }, { n: 2, at: iso(33), subject: '数据库、权限与契约' }, { n: 3, at: iso(13), subject: '适配器与 Mock' }],
          names: ['骨架、检查命令与依赖', '数据库、权限与契约', '适配器与 Mock', '锁定用例', 'runner 脚本'],
        },
        run: null, phase: 'implement', step: 'implement', active: true, finished: null, pushed: false, lastActivityAt: iso(2),
        next: ['implement', 'verify', 'review', 'pr', 'handoff'],
      },
      estimate: {
        kind: 'E1', id: 'E1:demo', startedAt: iso(78), logged: true,
        initial: { bottomUp: 170, p50Min: 189, p80Min: 283, p50At: ahead(111), p80At: ahead(205) },
        live: { elapsedMin: 78, activeMin: 78, waitingMin: 0, fraction: 0.55, p50At: ahead(64), p80At: ahead(112) },
        history: { n: 0, rateMedian: 1 }, overdue: false,
      },
      runs: [{ id: 'demo', workflow: 'foundation-delivery', task: '地基', status: 'running', step: 'implement', startedAt: iso(78), minutes: 78, tokens: null }],
      branches: [{ branch: 'stage-0', base: 'origin/main', changed: 4, untracked: 6, commits: [], lastChangeAt: iso(2) }],
    }
  }
  const rows = [
    ['foundation', 'merged', 12], ['ledger-entry', 'merged', 15], ['categories', 'merged', 16], ['monthly-report', 'merged', 18], ['csv-export', 'merged', 19],
    ['budgets', 'running', null], ['search', 'running', null], ['family-share', 'parked', null], ['reminders', 'blocked', null],
    ['dark-mode', 'pending', null], ['backup', 'pending', null], ['onboarding', 'pending', null],
  ].map(([ref, cls, pr]) => ({ ref: ref as string, kind: 'module', cls: cls as string, rawStatus: cls as string, attempt: 1, prNumber: pr as number | null, since: null }))
  return {
    schema: 'progress/1', executor: 'cloud', project: '记账小工具', generatedAt: iso(0), stage: 'F', errors: [], line: '', roadmap,
    health: { level: 'you', text: '有 1 个板块搁置，等你决定' },
    foundation: null,
    batch: { batch: '20261228-1', startedAt: iso(170), rows, counts: {} },
    estimate: {
      kind: 'F', id: 'F:20261228-1', startedAt: iso(170), logged: true,
      initial: { bottomUp: 380, p50Min: 422, p80Min: 633, p50At: ahead(252), p80At: ahead(463) },
      live: { elapsedMin: 170, activeMin: 150, waitingMin: 20, fraction: 0.46, p50At: ahead(205), p80At: ahead(300) },
      history: { n: 3, rateMedian: 1.3 }, overdue: false,
    },
    runs: [
      { id: 'd3', workflow: 'module-delivery', task: 'budgets', status: 'running', step: 'implement', startedAt: iso(38), minutes: 38, tokens: null },
      { id: 'd4', workflow: 'module-delivery', task: 'search', status: 'running', step: 'ci', startedAt: iso(34), minutes: 34, tokens: null },
    ],
    branches: [],
  }
}

function demoView(stage: 'E' | 'F'): View {
  const snap = demoSnap(stage)
  const events: View['events'] = stage === 'E'
    ? [{ at: snap.generatedAt, text: '地基 3/5 写完：适配器与 Mock', tone: 'ok' }, { at: snap.generatedAt, text: '地基 2/5 写完：数据库、权限与契约', tone: 'ok' }]
    : [{ at: snap.generatedAt, text: '有板块搁置，等你决定', tone: 'warn' }, { at: snap.generatedAt, text: '又合并了 1 个板块（5/12）', tone: 'ok' }]
  return { snap, at: new Date().toISOString(), error: null, demo: stage, events }
}

// ---------------------------------------------------------------- 注册

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'cloud-progress', description: '开发进度侧边栏：打开、set 接服务器、local 本地版、every 改间隔、demo 看示例、status 开关状态行、off 停止' })
    prev = null
    lastError = null
    stageSeen = null
    autoOpened = false
    narrowTold = false
    cfgKey = 'config:' + e.cwd
    offKey = 'off:' + e.cwd
    // 旧版本只存了一份不分项目的设置：第一次在某个文件夹打开时归到这个文件夹
    const legacy = (await $.store.get('config')) as Config | undefined
    if (legacy && !(await $.store.get(cfgKey))) {
      await $.store.set(cfgKey, { mode: 'ssh', ...legacy })
      await $.store.delete('config')
    }
    // 用哪份设置：手动设过的（/cloud-progress set、local，或旧版本存下的）优先；否则每次启动重新认：
    // 本地版项目在这个文件夹里直接跑，云端版读 D3 写下的 local/progress-target.json
    const stored = ((await $.store.get(cfgKey)) as Config | undefined) ?? null
    cfgNow = stored && stored.source !== 'file' && stored.source !== 'auto' ? stored : null
    let fileError: string | null = null
    if (!cfgNow) {
      let executor = ''
      try {
        if (await $.fs.exists('.ai/bin/progress.mjs')) executor = String(await $.fs.read('.ai/executor')).trim()
      } catch {
        executor = ''
      }
      const every = stored?.every ?? 2
      if (executor === 'local') cfgNow = { mode: 'local', target: '', repo: '', project: null, as: null, every, source: 'auto' }
      else if (executor === 'cloud' && (await $.fs.exists(TARGET_FILE))) {
        let text = ''
        try {
          text = String(await $.fs.read(TARGET_FILE))
        } catch {
          text = ''
        }
        const got = targetFromFile(text, every)
        if (typeof got === 'string') fileError = got
        else cfgNow = got
      }
    }
    if (fileError) await update($, view, v => ({ ...v, error: fileError }))
    // 状态行关着：清掉旧版本留下的那一行
    if ((await $.store.get(STATUS_KEY)) !== true) $.ui.status(undefined)
    refreshNow = async () => {
      if (busy) return
      const cfg = cfgNow
      if (!cfg) return
      busy = true
      const at = new Date().toISOString()
      try {
        const argv = cfg.mode === 'local'
          ? ['node', '.ai/bin/progress.mjs']
          : ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', cfg.target, remoteCommand(cfg)]
        const r = await $.process.run(argv, { timeoutMs: 90000 })
        if (r.exitCode !== 0) throw new Error((r.stderr.trim().split('\n').pop() || (cfg.mode === 'local' ? 'node' : 'ssh') + ' 退出码 ' + r.exitCode).slice(0, 160))
        const snap = JSON.parse(r.stdout) as Snapshot
        if (snap?.schema !== 'progress/1') throw new Error('返回的不是 progress/1 快照')
        const found = changes(prev, snap)
        const fill = fillOf(prev, snap)
        prev = snap
        // 带 key 的提醒要放在提醒条（place: 'bar'），不然引擎直接丢掉；提醒条上不写插件名，所以文字自己带"开发进度"
        for (const ev of found) $.ui.toast('开发进度：' + ev.text, { place: 'bar', key: toastKey(ev.text) })
        await update($, view, v => ({ snap, at, error: null, demo: null, fill, events: [...found, ...v.events].slice(0, 8) }))
        lastError = null
        if ((await $.store.get(STATUS_KEY)) === true) $.ui.status(statusLine({ snap, at, error: null, demo: null, events: [] }))
        // 进入 E：这次会话第一次读到 E 或 F（启动时就已经在，或从还没到 E 变过来）时自动打开一次；off 关过的、已经开着的不开
        const cur = snap.roadmap?.current ?? -1
        const entered = cur >= 0 && (stageSeen === null || stageSeen < 0)
        stageSeen = cur
        if (entered && !autoOpened && (await $.store.get(offKey)) !== true) {
          autoOpened = true
          const open = (await $.ui.panes()).some(p => p.id === PANE)
          if (!open) {
            const r = await $.ui.open({ id: PANE, title: TITLE })
            if (!r.isPlaced && !narrowTold) {
              narrowTold = true
              $.ui.toast('开发进度：进入 ' + (snap.stage === 'F' ? 'F' : 'E') + ' 阶段了。终端宽到约 144 列侧边栏才会自己摆出来；也可以输 /cloud-progress 打开', { place: 'bar', key: 'cloud-progress-narrow' })
            }
          }
        }
      } catch (error: any) {
        const msg = String(error?.message ?? error)
        await update($, view, v => ({ ...v, at, error: msg, demo: null }))
        if ((await $.store.get(STATUS_KEY)) === true) $.ui.status('开发进度：读不到（' + clip(msg, 40) + '）')
        // 状态行看不到：从读得到变成读不到（或换了一种错误）时弹一条，同一个错误不重复弹
        else if (lastError !== msg) $.ui.toast('开发进度：读不到（' + clip(msg, 60) + '）', { place: 'bar', key: 'cloud-progress-error' })
        lastError = msg
      } finally {
        busy = false
      }
    }
    restart = async () => {
      timer?.cancel()
      timer = null
      const cfg = cfgNow
      if (!cfg || (await $.store.get(offKey)) === true) return
      const every = Math.min(60, Math.max(1, Number(cfg.every) || 2))
      timer = $.clock.every(every * 60000, () => void refreshNow?.())
      void refreshNow?.()
    }
    // 启动时不再无条件打开：等第一次刷新读到 E 或 F 再开
    await restart()
    return next(e)
  })

  on('command.run', { command: 'cloud-progress' }, async ($, e) => {
    const args = String(e?.args ?? '').trim().split(/\s+/).filter(Boolean)
    const sub = args[0] ?? ''
    if (sub === '' || sub === 'refresh') {
      await $.store.set(offKey, false)
      const cfg = cfgNow
      autoOpened = true
      await $.ui.open({ id: PANE, title: TITLE })
      if (!cfg) {
        const d = demoView('E')
        await update($, view, () => d)
        if ((await $.store.get(STATUS_KEY)) === true) $.ui.status(statusLine(d))
        return { text: '还没接上，先给你看示例数据。云端版在 D3 写好 ' + TARGET_FILE + ' 后自动接上（或 /cloud-progress set <ssh目标> <服务器上的项目副本> [项目名]）；本地版：/cloud-progress local' }
      }
      if (!timer) await restart?.()
      else void refreshNow?.()
      return { text: '开发进度侧边栏已打开，正在刷新。' }
    }
    if (sub === 'set' || sub === 'local') {
      let cfg: Config
      if (sub === 'local') {
        cfg = { mode: 'local', target: '', repo: '', project: null, as: null, every: cfgNow?.every ?? 2, source: 'manual' }
      } else {
        const rest = args.slice(1)
        const asAt = rest.indexOf('--as')
        const as = asAt >= 0 ? rest[asAt + 1] ?? '' : null
        if (asAt >= 0) rest.splice(asAt, 2)
        const [target, repo, project] = rest
        const usage = '用法：/cloud-progress set <ssh目标> <服务器上的项目副本> [项目名] [--as <用户>]（项目名、用户名只能是小写字母、数字和短横线）'
        if (!target || !repo || rest.length > 3 || /^-/.test(target) || (project && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(project)) ||
            (as !== null && !/^[a-z_][a-z0-9_-]*$/.test(as))) {
          return { text: usage }
        }
        cfg = { mode: 'ssh', target, repo, project: project ?? null, as, every: cfgNow?.every ?? 2, source: 'manual' }
      }
      cfgNow = cfg
      autoOpened = true
      await $.store.set(cfgKey, cfg)
      await $.store.set(offKey, false)
      prev = null
      await $.ui.open({ id: PANE, title: TITLE })
      await restart?.()
      return { text: (cfg.mode === 'local' ? '接上了本地版：' : '接上了：经 SSH ') + '每 ' + cfg.every + ' 分钟读一次。第一次读要几秒到几十秒。' }
    }
    if (sub === 'every') {
      const n = Number(args[1])
      const cfg = cfgNow
      if (!Number.isInteger(n) || n < 1 || n > 60) return { text: '用法：/cloud-progress every <1～60 的分钟数>' }
      if (!cfg) return { text: '先用 /cloud-progress set 或 /cloud-progress local 接上。' }
      cfgNow = { ...cfg, every: n }
      await $.store.set(cfgKey, cfgNow)
      await restart?.()
      return { text: '改成每 ' + n + ' 分钟刷新一次。' }
    }
    if (sub === 'demo') {
      timer?.cancel()
      timer = null
      await $.ui.open({ id: PANE, title: TITLE })
      const d = demoView(/^f/i.test(args[1] ?? '') ? 'F' : 'E')
      await update($, view, () => d)
      if ((await $.store.get(STATUS_KEY)) === true) $.ui.status(statusLine(d))
      return { text: '示例数据（虚构）。回到真实数据：/cloud-progress' }
    }
    if (sub === 'off') {
      timer?.cancel()
      timer = null
      await $.store.set(offKey, true)
      $.ui.status(undefined)
      await $.ui.close({ id: PANE })
      return { text: '已停止刷新。再打开：/cloud-progress' }
    }
    if (sub === 'status') {
      const want = args[1]
      if (args.length > 2 || (want !== undefined && want !== 'on' && want !== 'off')) return { text: '用法：/cloud-progress status on|off' }
      if (want === 'on') {
        await $.store.set(STATUS_KEY, true)
        void refreshNow?.() // 接上了的，刷新一次就把状态行设上
        return { text: '状态行打开了：输入框下面会显示一行进度摘要（Claude Code 会把它画成黄色加 ⚠）。关掉：/cloud-progress status off' }
      }
      if (want === 'off') {
        await $.store.set(STATUS_KEY, false)
        $.ui.status(undefined)
        return { text: '状态行关了，侧边栏和变化提醒照常。打开：/cloud-progress status on' }
      }
      return { text: '状态行现在是' + ((await $.store.get(STATUS_KEY)) === true ? '开' : '关') + '的。切换：/cloud-progress status on|off' }
    }
    return { text: '用法：/cloud-progress [set <ssh目标> <项目副本> [项目名] [--as <用户>] | local | every <分钟> | refresh | demo [e|f] | status on|off | off]' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Progress, Button } = $.ui.resolve(e)
    // 终端和桌面版逐帧画（Client）；手机和 VS Code 没有 Client，用同一套画法画一张静止画面
    const Client = e.surface === 'terminal' || e.surface === 'desktop' ? $.ui.resolve(e).Client : null
    const barCols = Math.max(12, Math.floor(e.props.bodyColumns ?? e.viewport?.columns ?? 40))
    const v = await read($, view)
    const s = v.snap
    const cfg = cfgNow
    const width = Math.max(30, (e.viewport?.columns ?? 60) - 2)
    const title = (text: string) => (
      <Box marginTop={1}>
        <Text dimColor bold>{text}</Text>
      </Box>
    )
    const row = (label: string, value: string, color?: string) => (
      <Text>
        <Text dimColor>{label + '　'}</Text>
        <Text color={color}>{value}</Text>
      </Text>
    )
    if (!s) {
      return (
        <Box flexDirection="column">
          <Text dimColor>{v.error ? '读不到：' + v.error : '还没有数据。云端版在 D3 由 AI 写好 ' + TARGET_FILE + ' 后自动接上（也可以 /cloud-progress set <ssh目标> <项目副本> [项目名]）；本地版项目自动接上；看示例：/cloud-progress demo'}</Text>
        </Box>
      )
    }
    const health = s.health ?? { level: 'idle', text: '' }
    const [hIcon, hColor] = LEVEL[health.level] ?? (LEVEL.idle as [string, string])
    const est = s.estimate
    const f = s.foundation
    const c = counts(s.batch)
    const roadmap = s.roadmap
    const tone = (t: string) => (t === 'ok' ? 'success' : t === 'warn' ? 'warning' : t === 'bad' ? 'error' : 'suggestion')

    // 要你做的
    const todo: string[] = []
    for (const r of s.batch?.rows ?? []) if (r.cls === 'parked' && !deferred(r)) todo.push('⏸ ' + r.ref + '：搁置，等你决定（看 PR 里的"人工单"）')
    if (health.level === 'error' && s.stage === 'E') todo.push('看这次地基运行停下的原因，按手册 E1"出错怎么办"处理')
    if (health.level === 'stuck') todo.push('看一眼会话是不是卡住了（手册 3.5"随时看进度"）')
    if (health.level === 'done' && s.stage === 'E') todo.push('按 E2 验收地基：草稿 PR 等你看')
    if (health.level === 'done' && s.stage === 'F') todo.push('按 F2 验收这一批')

    // 地基分段
    const segRows: { icon: string; color?: string; dim: boolean; text: string; right: string }[] = []
    if (f && s.stage === 'E') {
      const doneMax = f.segments.done.reduce((n, d) => Math.max(n, d.n), 0)
      const lastAt = f.segments.done.map(d => d.at).filter((x): x is string => Boolean(x)).sort().pop() ?? est?.startedAt ?? null
      const sb = s.branches.find(b => b.branch === 'stage-0')
      for (let n = 1; n <= f.segments.total; n++) {
        const d = f.segments.done.find(x => x.n === n)
        const name = d?.subject ?? f.segments.names[n - 1] ?? ''
        // 驾驶舱外返修时提交说明不是"地基 N/M"，不标正在写哪一段
        const current = !f.fix && !d && n === doneMax + 1 && f.phase === 'implement' && f.active
        segRows.push({
          icon: d ? '✔' : current ? '●' : '○',
          color: d ? 'success' : current ? 'suggestion' : undefined,
          dim: !d && !current,
          text: n + ' ' + clip(name || (current ? '正在写' : ''), Math.max(8, width - 26)),
          right: d ? hhmm(d.at) : current ? '写了 ' + dur(lastAt ? (Date.now() - Date.parse(lastAt)) / 60000 : null) + (sb ? '，改了 ' + (sb.changed + sb.untracked) + ' 个文件' : '') : '',
        })
      }
    }
    const path = ['implement', 'verify', 'review', 'pr', 'handoff']
    const here = f ? (f.phase === 'implement' ? 'implement' : path.includes(f.step ?? '') ? f.step : 'review') : null
    // 流动进度条：E 阶段放在"地基分段"标题下面，F 阶段替换原来的"已合并的板块"进度条和彩色计数
    const flowBar = (key: string) => {
      const fp = flowProps(s, barCols, v.fill ?? null)
      if (Client) return <Client key={key} module="./flowbar.tsx" props={fp} width="100%" />
      return (
        <Box flexDirection="column">
          {drawFlow(fp, { t: 0, cols: barCols, still: true, fillAt: null }).map(l => (
            <Text wrap="truncate-end">
              {l.map(sp => (
                <Text color={sp.c} dimColor={sp.dim} bold={sp.b}>
                  {sp.t}
                </Text>
              ))}
            </Text>
          ))}
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        <Box justifyContent="space-between">
          <Text bold color="claude">{s.project}</Text>
          <Text color={hColor}>{hIcon + ' ' + clip(health.text, Math.max(10, width - s.project.length - 4))}</Text>
        </Box>
        {v.demo && <Text color="warning">示例数据（虚构）。接真项目：/cloud-progress set … 或 /cloud-progress local</Text>}
        {roadmap && (
          <Text>
            {roadmap.steps.map((st, k) => (
              <Text color={k === roadmap.current ? 'claude' : undefined} dimColor={k !== roadmap.current} bold={k === roadmap.current}>
                {(k > 0 ? ' → ' : '') + (k < roadmap.current ? '✔ ' : k === roadmap.current ? '● ' : '') + st.label}
              </Text>
            ))}
          </Text>
        )}

        {title('什么时候能完成')}
        {!est && <Text dimColor>地基或批次开跑后才有预计完成时间</Text>}
        {est && est.kind === 'E1fix' && (
          <Box flexDirection="column">
            {row('驾驶舱外返修', when(est.startedAt) + ' 起（上一次驾驶舱的地基运行结束之后），已经跑了 ' + dur(est.live.elapsedMin))}
            {row('返修提交', (est.fixCommits ?? 0) + ' 次' + (f?.fix?.tool === 'foundation-fix' ? '（foundation-fix.mjs' + (f.fix.step ? '，走到' + stepName(f.fix.step) : '') + '）' : ''))}
            <Text dimColor>{LOG_NOTE['fix-not-estimated']}</Text>
          </Box>
        )}
        {est && est.kind !== 'E1fix' && est.initial && est.history && (
          <Box flexDirection="column">
            {row('最初估计', when(est.initial.p50At) + ' 完成（开跑时估约 ' + dur(est.initial.p50Min) + '，最晚 ' + when(est.initial.p80At) + '）')}
            {row('已经跑了', dur(est.live.elapsedMin) + (est.live.waitingMin > 0 ? '（其中等待 ' + dur(est.live.waitingMin) + '）' : ''))}
            <Progress label="完成了多少" value={est.live.fraction ?? 0} max={1} valueText={'约 ' + pct(est.live.fraction) + '%'} />
            {est.live.finishedAt
              ? (est.live.outcome === 'failed'
                ? row('停下了', when(est.live.finishedAt) + '（跑了 ' + dur(est.live.elapsedMin) + '，做到约 ' + pct(est.live.fraction) + '%，不再推算）', 'error')
                : row('实际完成', when(est.live.finishedAt) + '（用时 ' + dur(est.live.elapsedMin) + '）', 'success'))
              : row('现在预计', when(est.live.p50At) + ' 前后，最晚 ' + when(est.live.p80At), est.overdue ? 'warning' : undefined)}
            {est.overdue && !est.live.finishedAt && <Text color="warning">已经超过最初估计的最晚时间</Text>}
            {!est.live.finishedAt && (est.humanWait ?? 0) > 0 && <Text dimColor>{'有 ' + est.humanWait + ' 个板块搁置：按它们要重做算进了剩余量，预计时间不含等你的时间'}</Text>}
            {!est.logged && <Text dimColor>{LOG_NOTE[est.logNote ?? ''] ?? '这一次的用时没有记进估算记录'}</Text>}
            <Text dimColor>
              {est.history.n === 0
                ? '还没有历史记录，先按默认值估；每次跑完都会记下实际用时，越用越准'
                : '按以往 ' + est.history.n + ' 次的记录修正过（实际约是估计的 ' + est.history.rateMedian.toFixed(1) + ' 倍）'}
            </Text>
          </Box>
        )}

        {segRows.length > 0 && title('地基分段（' + (f?.segments.done.length ?? 0) + '/' + (f?.segments.total ?? 0) + ' 段写完' + (f?.segments.totalSource === 'default' ? '，段数是默认值' : '') + '）')}
        {segRows.length > 0 && flowBar('flowbar-e')}
        {segRows.map(r => (
          <Box justifyContent="space-between">
            <Text>
              <Text color={r.color} dimColor={r.dim}>{r.icon + ' '}</Text>
              <Text dimColor={r.dim}>{r.text}</Text>
            </Text>
            <Text dimColor>{r.right}</Text>
          </Box>
        ))}
        {f?.fix && title('地基返修（驾驶舱外，' + f.fix.count + ' 次提交）')}
        {(f?.fix?.commits ?? []).slice(0, 5).map(cm => (
          <Box justifyContent="space-between">
            <Text>
              <Text color="success">{'✔ '}</Text>
              <Text>{clip(cm.subject, Math.max(8, width - 12))}</Text>
            </Text>
            <Text dimColor>{hhmm(cm.at)}</Text>
          </Box>
        ))}
        {f && s.stage === 'E' && (
          <Text>
            <Text dimColor>{'接下来　'}</Text>
            {path.map((p, k) => (
              <Text color={p === here ? 'suggestion' : undefined} dimColor={p !== here} bold={p === here}>{(k > 0 ? ' → ' : '') + stepName(p)}</Text>
            ))}
          </Text>
        )}

        {s.stage === 'F' && s.batch && title('批次 ' + s.batch.batch)}
        {s.stage === 'F' && s.batch && flowBar('flowbar-f')}
        {s.stage === 'F' && (s.batch?.rows ?? []).filter(r => r.kind !== 'event').map(r => {
          const [icon, label, color] = deferred(r) ? ['⏭', 'AI 已决定推迟到下一批（不用你回）', 'inactive'] : CLS[r.cls] ?? (CLS.unknown as [string, string, string])
          const run = s.runs.find(x => x.workflow === 'module-delivery' && x.task.includes(r.ref) && x.status === 'running')
          return (
            <Box justifyContent="space-between">
              <Text>
                <Text color={color === 'inactive' ? undefined : color} dimColor={color === 'inactive'}>{icon + ' '}</Text>
                <Text>{r.ref.padEnd(16)}</Text>
                <Text color={color === 'inactive' ? undefined : color} dimColor={color === 'inactive'}>{label + (run?.step ? ' · ' + stepName(run.step) : '')}</Text>
              </Text>
              <Text dimColor>{r.prNumber ? 'PR #' + r.prNumber : run?.minutes ? run.minutes + ' 分钟' : ''}</Text>
            </Box>
          )
        })}

        {title('要你做的')}
        {todo.length === 0 && <Text dimColor>没有</Text>}
        {todo.map(t => (
          <Text color="warning">{clip(t, width)}</Text>
        ))}

        {v.events.length > 0 && title('最近的变化')}
        {v.events.slice(0, 6).map(ev => (
          <Text>
            <Text dimColor>{hhmm(ev.at) + '  '}</Text>
            <Text color={tone(ev.tone)}>{clip(ev.text, width - 8)}</Text>
          </Text>
        ))}

        {s.errors.length > 0 && title('读不到的')}
        {s.errors.slice(0, 3).map(x => (
          <Text color="warning">{clip(x, width)}</Text>
        ))}

        <Box marginTop={1} justifyContent="space-between">
          <Text dimColor>
            {v.demo ? '示例' : (cfg?.mode === 'local' ? '本机' : '经 SSH') + ' · 每 ' + (cfg?.every ?? 2) + ' 分钟 · 上次 ' + hhmm(v.at) + '（' + ago(v.at) + '）' + (v.error ? ' · 这次没读到：' + clip(v.error, 30) : '')}
          </Text>
          <Button hotkey="r" onPress={() => void refreshNow?.()}>立即刷新</Button>
        </Box>
      </Box>
    )
  })
}
