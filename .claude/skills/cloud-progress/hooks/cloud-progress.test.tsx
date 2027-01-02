import { expect, mock, test } from 'claude-code/testing'

import { cellWidth } from './flow'
import { remoteCommand } from './remote'

const PANE = {
  plugin: 'cloud-progress',
  component: 'Pane',
  requestId: 'cloud-progress',
  props: {
    title: '开发进度',
    isFocused: false,
    bodyColumns: 64,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

const store = new Map<string, unknown>()
// 记下插件设过的状态行、弹过的提醒和跑过的命令；ssh 的结果由 ssh 变量决定（ok：返回一份快照；否则按失败返回）
let statusCalls: (string | undefined)[] = []
let toasts: { text: string; key?: string; place?: string }[] = []
let runs: string[][] = []
let ssh: 'ok' | 'fail' = 'ok'
let segmentsDone = 2
let files: Record<string, string> = {}
let failed = false
// 自动打开的测试用：每次 ui.open 记一笔；stage 是快照里的阶段（-1 还没到 E）；placed 为假时模拟窗口太窄；fixView 是驾驶舱外返修的快照
let opens: number[] = []
let stage = 0
let placed = true
let fixView = false
// 流动进度条的测试用：level 是快照的状况；rowsF 不为 null 时快照是 F 阶段，批次里是这些板块（虚构）
let level = 'ok'
let rowsF: [string, string][] | null = null
const iso = (min: number) => new Date(Date.parse('2026-12-28T10:00:00.000Z') + min * 60000).toISOString()
function snap() {
  return {
    schema: 'progress/1', executor: 'cloud', project: 'demo', generatedAt: iso(52), stage: 'E', batch: null, errors: [], line: 'E',
    roadmap: { steps: [{ key: 'E1', label: 'E1 地基' }, { key: 'E', label: 'E1b～E3 验证与门禁' }, { key: 'F1', label: 'F1 批量开发' }, { key: 'F2', label: 'F2 验收' }], current: stage },
    health: level === 'ok' ? { level: 'ok', text: '正常推进 · 2 分钟前有改动' } : { level, text: '疑似卡住：62 分钟没有新改动' },
    foundation: {
      segments: { total: 5, totalSource: 'commits', names: [], done: Array.from({ length: segmentsDone }, (_, k) => ({ n: k + 1, at: iso(10 * k), subject: '第 ' + (k + 1) + ' 段' })) },
      run: null, phase: 'implement', step: 'implement', active: true, finished: null, pushed: false, lastActivityAt: iso(50), next: ['implement'],
    },
    estimate: {
      kind: 'E1', id: 'E1:r1', startedAt: iso(0), logged: true,
      initial: { bottomUp: 170, p50Min: 189, p80Min: 283, p50At: iso(189), p80At: iso(283) },
      live: { elapsedMin: 52, activeMin: 52, waitingMin: 0, fraction: 0.4, p50At: iso(150), p80At: iso(220) },
      history: { n: 0, rateMedian: 1 }, overdue: false,
    },
    runs: [], branches: [],
    ...(rowsF ? {
      stage: 'F',
      batch: { batch: '20261228-1', startedAt: iso(0), counts: {}, rows: rowsF.map(([ref, cls]) => ({ ref, kind: 'module', cls, rawStatus: cls, attempt: 1, prNumber: null, since: null })) },
    } : {}),
    ...(fixView ? {
      health: { level: 'ok', text: '地基返修中（驾驶舱外） · 7 分钟前有改动' },
      foundation: {
        segments: { total: 5, totalSource: 'commits', names: [], done: Array.from({ length: 5 }, (_, k) => ({ n: k + 1, at: iso(10 * k), subject: '第 ' + (k + 1) + ' 段' })) },
        run: null, phase: 'implement', step: null, active: true, finished: null, pushed: true, lastActivityAt: iso(45), next: ['implement'],
        fix: { since: iso(10), count: 2, commits: [{ sha: 'd4', at: iso(45), subject: '地基返修：补服务端契约' }, { sha: 'c3', at: iso(20), subject: '地基返修：补接线行' }], lastActivityAt: iso(45), tool: 'manual', step: null, finished: null },
      },
      estimate: {
        kind: 'E1fix', id: 'E1fix:r1', startedAt: iso(10), logged: false, logNote: 'fix-not-estimated', initial: null,
        live: { elapsedMin: 42, activeMin: 42, waitingMin: 0, fraction: null, p50At: null, p80At: null }, history: null, overdue: false, fixCommits: 2,
      },
    } : {}),
    ...(failed ? {
      health: { level: 'error', text: '地基这次运行停下了（失败）' },
      estimate: {
        kind: 'E1', id: 'E1:r1', startedAt: iso(0), logged: false, logNote: 'seen-finished',
        initial: { bottomUp: 170, p50Min: 189, p80Min: 283, p50At: iso(189), p80At: iso(283) },
        live: { elapsedMin: 160, activeMin: 160, waitingMin: 0, fraction: 0.84, p50At: null, p80At: null, finishedAt: iso(160), outcome: 'failed' },
        history: { n: 0, rateMedian: 1 }, overdue: false,
      },
    } : {}),
  }
}
function engine(on: any) {
  statusCalls = []
  toasts = []
  runs = []
  ssh = 'ok'
  segmentsDone = 2
  files = {}
  failed = false
  opens = []
  stage = 0
  placed = true
  fixView = false
  level = 'ok'
  rowsF = null
  on('command.register', () => ({ value: { command: 'cloud-progress' } }))
  on('ui.open', () => {
    opens.push(Date.now())
    return { value: placed ? { isPlaced: true } : { isPlaced: false, reason: 'the terminal is narrower than 144 columns' } }
  })
  on('ui.panes', () => ({ value: [] }))
  on('ui.close', () => ({ value: { isClosed: true } }))
  on('ui.status', (_: unknown, e: any) => {
    statusCalls.push(e.text)
    return { value: undefined }
  })
  on('ui.toast', (_: unknown, e: any) => {
    toasts.push({ text: e.text, key: e.key, place: e.place })
    return { value: undefined }
  })
  on('store.get', (_: unknown, e: any) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: any) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_: unknown, e: any) => {
    store.delete(e.key)
    return { value: undefined }
  })
  // 引擎可能先把相对路径换成绝对路径：按结尾认
  const find = (path: string) => Object.keys(files).find(k => path === k || path.replace(/\\/g, '/').endsWith('/' + k))
  on('fs.exists', (_: unknown, e: any) => ({ value: find(e.path) !== undefined }))
  on('fs.read', (_: unknown, e: any) => {
    const k = find(e.path)
    return k !== undefined ? { value: files[k] } : { error: 'ENOENT' }
  })
  // 钩子模块的时钟用 mock.clock：计时器只在测试推它时才走（不用它时，测试里的计时器会一直触发、刷新个不停）
  mock.clock(on, { now: Date.parse('2026-12-28T10:52:00.000Z') })
  on('process.run', (_: unknown, e: any) => {
    runs.push([...(e.argv ?? [])])
    return ssh === 'ok'
      ? { value: { exitCode: 0, stdout: JSON.stringify(snap()), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      : { value: { exitCode: 255, stdout: '', stderr: 'ssh: connect to host srv port 22: Connection refused', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
}

// 刷新是"发出去不等"的：等到条件成立（最多约一秒）
async function until(cond: () => boolean) {
  for (let i = 0; i < 200 && !cond(); i++) {
    await (typeof (globalThis as any).setTimeout === 'function' ? new Promise(r => (globalThis as any).setTimeout(r, 5)) : Promise.resolve())
  }
}
const shown = () => statusCalls.filter(t => t !== undefined)
// 让发出去的那次刷新走完（写侧边栏、设状态行或弹提醒），免得测试结束后它还在跑
async function settle() {
  for (let i = 0; i < 20; i++) await (typeof (globalThis as any).setTimeout === 'function' ? new Promise(r => (globalThis as any).setTimeout(r, 5)) : Promise.resolve())
}
const start = ($: any, cwd = '/proj') => $.session.start({ cwd, surface: 'terminal', isInteractive: true })
const cmd = ($: any, args: string) => $.command.run({ command: 'cloud-progress', args } as any)

test('没接上时打开侧边栏看到 E 阶段示例：阶段路线、什么时候能完成、地基分段、接下来', async ($, on) => {
  store.clear()
  engine(on)
  await start($)
  const ran = await cmd($, '')
  expect(String((ran as any)?.text ?? '')).toContain('示例数据')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const words of [/示例数据/, /E1 地基/, /什么时候能完成/, /最初估计/, /现在预计/, /地基分段（3\/5 段写完）/, /适配器与 Mock/, /接下来/, /要你做的/]) {
    expect(await ui.find({ type: 'Text', text: words })).toBeTruthy()
  }
  await ui.unmount()
})

test('F 阶段示例：批次、每个板块一行、搁置的进\"要你做的\"', async ($, on) => {
  store.clear()
  engine(on)
  await start($, '/proj-f')
  await cmd($, 'demo f')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /批次 20261228-1/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /family-share：搁置，等你决定/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /按以往 3 次的记录修正过/ })).toBeTruthy()
  await ui.unmount()
})

test('set 的参数不对时只给用法，不保存；设置按项目文件夹分开存', async ($, on) => {
  store.clear()
  engine(on)
  await start($)
  const ran = await cmd($, 'set onlyone')
  expect(String((ran as any)?.text ?? '')).toContain('用法')
  expect(store.has('config:/proj')).toBe(false)
  await cmd($, 'set srv /srv/p demo')
  await until(() => runs.length >= 1)
  await settle()
  expect((store.get('config:/proj') as any)?.mode).toBe('ssh')
  expect(runs[0]?.[0]).toBe('ssh')
})

test('远程命令：先把 ~/.local/bin 补进 PATH；路径里的单引号和 ~ 都转义对；--as 用 sudo -n 包起来', async () => {
  expect(remoteCommand({ target: 'srv', repo: "~/projects/it's", project: 'demo', as: null, every: 2 })).toBe(
    'PATH="$HOME/.local/bin:$PATH"; cd "$HOME"/\'projects/it\'\\\'\'s\' && if [ -f .ai/bin/progress.mjs ]; then node .ai/bin/progress.mjs --project \'demo\'; else node "$HOME/cezar-bin/progress.mjs" --repo "$HOME"/\'projects/it\'\\\'\'s\' --project \'demo\'; fi')
  expect(remoteCommand({ target: 'srv', repo: '/srv/p', project: null, as: 'agent', every: 2 }).startsWith("sudo -n -u 'agent' -H bash -c 'PATH=\"$HOME/.local/bin:$PATH\"; cd '\\''/srv/p'\\''")).toBe(true)
})

test('本地版项目自动接上：在项目文件夹里直接跑 node .ai/bin/progress.mjs，不走 SSH', async ($, on) => {
  store.clear()
  engine(on)
  files = { '.ai/bin/progress.mjs': '', '.ai/executor': 'local\n' }
  await start($, '/local-proj')
  await until(() => runs.length >= 1)
  await settle()
  expect(store.has('config:/local-proj')).toBe(false)
  expect(runs[0]).toEqual(['node', '.ai/bin/progress.mjs'])
  expect(opens.length).toBe(1)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /本机 · 每 2 分钟/ })).toBeTruthy()
  await ui.unmount()
})

test('地基运行失败停下：写"停下了"和做到多少，不给预计时间；没进估算记录的写明原因', async ($, on) => {
  store.clear()
  engine(on)
  failed = true
  files = { '.ai/bin/progress.mjs': '', '.ai/executor': 'local\n' }
  await start($, '/failed-proj')
  await until(() => runs.length >= 1)
  await settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const words of [/地基这次运行停下了/, /做到约 84%，不再推算/, /不记进估算记录/]) {
    expect(await ui.find({ type: 'Text', text: words })).toBeTruthy()
  }
  expect(await ui.find({ type: 'Text', text: /现在预计/ })).toBeFalsy()
  await ui.unmount()
})

test('旧版本那份不分项目的设置：第一次打开时归到这个文件夹', async ($, on) => {
  store.clear()
  engine(on)
  store.set('config', { target: 'srv', repo: '/srv/p', project: 'demo', as: null, every: 3 })
  await start($, '/old-proj')
  await until(() => runs.length >= 1)
  await settle()
  expect(store.has('config')).toBe(false)
  expect((store.get('config:/old-proj') as any)?.every).toBe(3)
  expect((store.get('config:/old-proj') as any)?.mode).toBe('ssh')
})

test('状态行默认关：刷新成功也不设，session.start 先清掉旧的那一行', async ($, on) => {
  store.clear()
  engine(on)
  await start($)
  expect(statusCalls).toEqual([undefined])
  await cmd($, 'set srv /srv/p demo')
  await until(() => runs.length >= 1)
  await settle()
  await cmd($, 'demo')
  expect(shown()).toEqual([])
  const ran = await cmd($, 'status')
  expect(String((ran as any)?.text ?? '')).toContain('关')
})

test('status on 之后刷新会设状态行（阶段、完成多少、预计时间、状况），status off 之后清掉', async ($, on) => {
  store.clear()
  engine(on)
  await start($)
  await cmd($, 'set srv /srv/p demo')
  await until(() => runs.length >= 1)
  await settle()
  const ran = await cmd($, 'status on')
  expect(String((ran as any)?.text ?? '')).toContain('打开')
  await cmd($, 'refresh')
  await until(() => shown().length > 0)
  await settle()
  expect(shown().at(-1)).toContain('E1 地基 · 约 40% · 预计')
  expect(shown().at(-1)).toContain('正常推进')
  await cmd($, 'status off')
  expect(statusCalls.at(-1)).toBe(undefined)
  expect(store.get('statusLine')).toBe(false)
})

test('状态行关着时读不到：弹一次提醒（固定 key，放在提醒条），连续失败不重复弹，侧边栏照常显示', async ($, on) => {
  store.clear()
  engine(on)
  ssh = 'fail'
  await start($)
  await cmd($, 'set srv /srv/p demo')
  await until(() => toasts.length > 0)
  await settle()
  const errors = () => toasts.filter(t => t.key === 'cloud-progress-error')
  expect(errors().length).toBe(1)
  expect(errors()[0]?.text).toContain('Connection refused')
  expect(errors()[0]?.place).toBe('bar')
  await cmd($, 'refresh')
  await until(() => runs.length >= 2)
  await settle()
  expect(errors().length).toBe(1)
  expect(shown()).toEqual([])
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /读不到/ }))?.text).toContain('Connection refused')
  await ui.unmount()
})

test('写完一段的提醒真的发出去：放在提醒条，key 合规', async ($, on) => {
  store.clear()
  engine(on)
  await start($)
  await cmd($, 'set srv /srv/p demo')
  await until(() => runs.length >= 1)
  await settle()
  segmentsDone = 3
  await cmd($, 'refresh')
  await until(() => toasts.length > 0)
  await settle()
  expect(toasts.length).toBe(1)
  expect(toasts[0]?.text).toBe('开发进度：地基 3/5 写完：第 3 段')
  expect(toasts[0]?.place).toBe('bar')
  expect(/^[A-Za-z0-9_-]{1,64}$/.test(toasts[0]?.key ?? '')).toBe(true)
})

test('进入 E 才自动打开、只开一次：还没到 E 不开；变成 E 时开；之后再刷新不再开；off 关过的不开', async ($, on) => {
  store.clear()
  engine(on)
  stage = -1
  files = { '.ai/bin/progress.mjs': '', '.ai/executor': 'local\n' }
  await start($, '/c-stage')
  await until(() => runs.length >= 1)
  await settle()
  expect(opens.length).toBe(0)
  stage = 0
  await cmd($, 'every 3') // 重启计时器，马上刷新一次（不是手动打开）
  await until(() => runs.length >= 2)
  await settle()
  expect(opens.length).toBe(1)
  await cmd($, 'every 2')
  await until(() => runs.length >= 3)
  await settle()
  expect(opens.length).toBe(1)
  // 用 off 关过：下次启动、读到 E 也不开，也不刷新
  store.set('off:/c-off', true)
  files = { '.ai/bin/progress.mjs': '', '.ai/executor': 'local\n' }
  const before = runs.length
  await start($, '/c-off')
  await settle()
  expect(opens.length).toBe(1)
  expect(runs.length).toBe(before)
})

test('云端版读 D3 写下的 local/progress-target.json 自动接上，启动时不再无条件打开，读到 E 才开', async ($, on) => {
  store.clear()
  engine(on)
  stage = -1
  files = { '.ai/bin/progress.mjs': '', '.ai/executor': 'cloud\n', 'local/progress-target.json': JSON.stringify({ ssh: 'devbox', repo: '~/projects/demo', project: 'demo', as: 'agent' }) }
  await start($, '/c-cloud')
  await until(() => runs.length >= 1)
  await settle()
  expect(runs[0]?.[0]).toBe('ssh')
  expect(runs[0]).toContain('devbox')
  expect(String(runs[0]?.at(-1))).toContain("sudo -n -u 'agent'")
  expect(opens.length).toBe(0)
  expect(store.has('config:/c-cloud')).toBe(false)
})

test('云端版的连接文件写错（ssh 不是 Host 别名）：不连，侧边栏说清哪里错', async ($, on) => {
  store.clear()
  engine(on)
  files = { '.ai/bin/progress.mjs': '', '.ai/executor': 'cloud\n', 'local/progress-target.json': JSON.stringify({ ssh: 'devbox -oProxyCommand=x', repo: '~/p' }) }
  await start($, '/c-bad')
  await settle()
  expect(runs.length).toBe(0)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /读不到/ }))?.text).toContain('Host 别名')
  await ui.unmount()
})

test('窗口太窄、侧边栏没摆出来：提醒一次怎么打开', async ($, on) => {
  store.clear()
  engine(on)
  placed = false
  files = { '.ai/bin/progress.mjs': '', '.ai/executor': 'local\n' }
  await start($, '/c-narrow')
  await until(() => toasts.some(t => t.key === 'cloud-progress-narrow'))
  await settle()
  const narrow = toasts.filter(t => t.key === 'cloud-progress-narrow')
  expect(narrow.length).toBe(1)
  expect(narrow[0]?.text).toContain('/cloud-progress')
  expect(narrow[0]?.place).toBe('bar')
})

test('驾驶舱外的地基返修：写已经跑了多久和返修提交数，不写预计时间；返修提交单列一节', async ($, on) => {
  store.clear()
  engine(on)
  fixView = true
  files = { '.ai/bin/progress.mjs': '', '.ai/executor': 'local\n' }
  await start($, '/c-fix')
  await until(() => runs.length >= 1)
  await settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const words of [/地基返修中（驾驶舱外）/, /驾驶舱外返修/, /已经跑了 42 分钟/, /2 次/, /地基返修（驾驶舱外，2 次提交）/, /地基返修：补服务端契约/, /不估完成时间/]) {
    expect(await ui.find({ type: 'Text', text: words })).toBeTruthy()
  }
  expect(await ui.find({ type: 'Text', text: /现在预计|最初估计/ })).toBeFalsy()
  await ui.unmount()
})

// ---------------------------------------------------------------- 流动进度条（Client 模块 flowbar.tsx）

// Client 画出来的全部文字、每一行、某种颜色的片段
const barText = async (ui: any, key: string) => (await ui.find({ type: 'Box', in: key }))?.text ?? ''
const barRows = async (ui: any, key: string) => (await ui.findAll({ type: 'Text', in: key })).filter((t: any) => t.props.wrap === 'truncate-end').map((t: any) => t.text as string)
const painted = async (ui: any, key: string, color: string) =>
  (await ui.findAll({ type: 'Text', in: key })).filter((t: any) => t.props.color === color && t.props.wrap === undefined).map((t: any) => t.text as string).join('')
// 往前推 ms 毫秒，每 100 毫秒记一帧
async function frames(ui: any, key: string, ms: number) {
  const out: string[] = []
  for (let k = 0; k < ms; k += 100) {
    await ui.advance(100)
    out.push(await barText(ui, key))
  }
  return out
}
async function bootLocal($: any, on: any, cwd: string, surface: 'terminal' | 'desktop' = 'terminal') {
  files = { '.ai/bin/progress.mjs': '', '.ai/executor': 'local\n' }
  await start($, cwd)
  await until(() => runs.length >= 1)
  await settle()
  return $.ui.mount({ ...PANE, surface })
}

test('流动进度条 E：写完的段是实色绿；正常推进时正在写的那段有一道光在扫；条下面是几段和状况', async ($, on) => {
  store.clear()
  engine(on)
  const ui = await bootLocal($, on, '/f-e')
  expect(await ui.findAll({ type: 'Client' })).toHaveLength(1)
  expect(await painted(ui, 'flowbar-e', 'success')).toContain('█')
  expect(await barText(ui, 'flowbar-e')).toContain('2/5 段 · 正常推进')
  expect(new Set(await frames(ui, 'flowbar-e', 1600)).size).toBeGreaterThan(2)
  await ui.unmount()
})

test('流动进度条 E：疑似卡住时光停下、正在写的那段换成黄色', async ($, on) => {
  store.clear()
  engine(on)
  level = 'stuck'
  const ui = await bootLocal($, on, '/f-stuck')
  const seen = new Set(await frames(ui, 'flowbar-e', 2200))
  expect(seen.size).toBe(1)
  expect(await painted(ui, 'flowbar-e', 'warning')).toContain('░')
  expect(await barText(ui, 'flowbar-e')).not.toContain('▓')
  await ui.unmount()
})

test('流动进度条 F：按 已合并 → 熔断 → 等你 → 待对账 → 在写 → 排队 → 跳过 分组，每组下面有标签，小结列出熔断、等你、在写的板块', async ($, on) => {
  store.clear()
  engine(on)
  rowsF = [['g', 'skipped'], ['a', 'pending'], ['c', 'running'], ['f', 'reconcile'], ['e', 'parked'], ['d', 'blocked'], ['b', 'merged']]
  const ui = await bootLocal($, on, '/f-f')
  const [, tags, sum] = await barRows(ui, 'flowbar-f')
  const order = ['已合并', '熔断', '等你', '待对账', '在写', '排队', '跳过'].map(w => tags!.indexOf(w))
  expect(order.every(i => i >= 0)).toBe(true)
  expect([...order].sort((x, y) => x - y)).toEqual(order)
  for (const part of ['已合并 1/7', '熔断：d', '等你：e', '在写：c', '待对账 1', '排队 1', '跳过 1']) expect(sum).toContain(part)
  expect(await ui.find({ type: 'Text', text: /已合并的板块/ })).toBeFalsy()
  await ui.unmount()
})

test('流动进度条 F：一次刷新带来新合并，那段在 0.7 秒里从左往右填满；重新挂载不重放', async ($, on) => {
  store.clear()
  engine(on)
  rowsF = [['a', 'merged'], ['b', 'running'], ['c', 'pending']]
  const ui = await bootLocal($, on, '/f-fill')
  const solid = async () => Array.from(await painted(ui, 'flowbar-f', 'success')).filter(ch => ch === '█').length
  const before = await solid()
  rowsF = [['a', 'merged'], ['b', 'merged'], ['c', 'running']]
  await cmd($, 'every 3') // 重启计时器，马上刷新一次
  await until(() => runs.length >= 2)
  await settle()
  await ui.advance(100)
  const early = await solid()
  await ui.advance(800)
  const full = await solid()
  expect(early).toBeGreaterThan(before)
  expect(full).toBeGreaterThan(early)
  await ui.unmount()
  const again = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const n = Array.from(await painted(again, 'flowbar-f', 'success')).filter(ch => ch === '█').length
  expect(n).toBe(full)
  await again.unmount()
})

test('流动进度条：窗口不在前台时停在当前那一帧；系统减少动态效果时画成静止画面', async ($, on) => {
  store.clear()
  engine(on)
  const ui = await bootLocal($, on, '/f-still')
  await ui.setWindowFocused(false)
  expect(new Set(await frames(ui, 'flowbar-e', 2200)).size).toBe(1)
  await ui.setWindowFocused(true)
  expect(new Set(await frames(ui, 'flowbar-e', 2200)).size).toBeGreaterThan(1)
  await ui.setMotionReduced(true)
  const still = await frames(ui, 'flowbar-e', 2200)
  expect(new Set(still).size).toBe(1)
  expect(still[0]).not.toContain('▓')
  await ui.unmount()
})

test('流动进度条：终端很窄时不超宽；手机上画静止画面；demo e、demo f 也画得出来', async ($, on) => {
  store.clear()
  engine(on)
  rowsF = [['a', 'merged'], ['b', 'blocked'], ['c', 'parked'], ['d', 'running'], ['e', 'pending']]
  const ui = await bootLocal($, on, '/f-narrow')
  await ui.resize({ columns: 24, rows: 4, in: 'flowbar-f' })
  await ui.advance(300)
  for (const r of await barRows(ui, 'flowbar-f')) expect(cellWidth(r)).toBeLessThanOrEqual(24)
  await ui.unmount()
  const phone = await $.ui.mount({ ...PANE, surface: 'mobile' })
  expect(await phone.findAll({ type: 'Client' })).toHaveLength(0)
  expect(await phone.find({ text: /已合并 1\/5/ })).toBeTruthy()
  await phone.unmount()
  await cmd($, 'demo e')
  const e = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await barText(e, 'flowbar-e')).toMatch(/\d\/5 段/)
  await e.unmount()
  await cmd($, 'demo f')
  const f = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await barText(f, 'flowbar-f')).toContain('已合并')
  await f.unmount()
})
