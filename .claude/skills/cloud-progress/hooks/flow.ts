// 流动进度条的画法（E 阶段的地基分段、F 阶段的批次）：每一帧只由"条的数据 + 帧时钟的时刻 + 宽度"算出来。
// 只用 progress/1 快照里已有的字段（由钩子模块挑出来放进 FlowProps）：真数据没有段内进度，正在写的那段只画底色，不编造部分填充。
// 填满过渡：钩子模块刷新时和上一份快照比，把这次新写完的段、新合并的板块连同这次刷新的编号传进来，
// Client 收到新编号时记下帧时钟，这些段在 0.7 秒里从左往右填满；挂载时已有的编号不算新的，所以换页、重新挂载不会重放。
// still = 系统设了"减少动态效果"或没有 Client 的界面（手机、VS Code）：画成过渡都已结束、光不扫的静止画面。
import type { FlowProps } from '../types'

export type Span = { t: string; c?: string; dim?: boolean; b?: boolean }
export type Line = Span[]
// t：帧时钟（毫秒）；fillAt：这次填满过渡从帧时钟的哪一刻开始（没有就是 null）
export type FlowOpts = { t: number; cols: number; still: boolean; fillAt: number | null }

export const FILL_MS = 700
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const rep = (ch: string, n: number) => (n > 0 ? ch.repeat(Math.floor(n)) : '')
const ease = (x: number) => 1 - (1 - x) * (1 - x)

const isWide = (cp: number) =>
  (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) ||
  (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6)

// 终端里占几格（汉字和全角标点占 2 格）
export function cellWidth(text: string): number {
  let w = 0
  for (const ch of text) w += isWide(ch.codePointAt(0) ?? 0) ? 2 : 1
  return w
}

export const lineText = (l: Line) => l.map(s => s.t).join('')

// 相邻同样式的片段并成一段，少画几个节点
function push(line: Line, sp: Span) {
  if (!sp.t) return
  const last = line[line.length - 1]
  if (last && last.c === sp.c && !!last.dim === !!sp.dim && !!last.b === !!sp.b) last.t += sp.t
  else line.push({ ...sp })
}

// 一行最多占 cols 格：超出的截掉（汉字按 2 格算），免得窄终端里换行乱掉
function fit(line: Line, cols: number): Line {
  const out: Line = []
  let left = Math.max(1, cols)
  for (const sp of line) {
    if (left <= 0) break
    let t = ''
    for (const ch of sp.t) {
      const w = cellWidth(ch)
      if (w > left) {
        left = 0
        break
      }
      t += ch
      left -= w
    }
    push(out, { ...sp, t })
  }
  return out
}

function split(total: number, parts: number) {
  const base = Math.floor(total / parts)
  return Array.from({ length: parts }, (_, i) => base + (i < total - base * parts ? 1 : 0))
}

// 光带中心在第几格（从 0 起）；不在扫的时候是 null。1.6 秒扫过一遍，停 0.6 秒
function sweep(w: number, o: FlowOpts) {
  if (o.still) return null
  const p = (o.t % 2200) / 1600
  return p <= 1 ? Math.round((p * (w + 4) - 2) * 2) / 2 : null
}

// 填满过渡这一刻填到几成（没有过渡、静止画面时是 1）
function fillNow(o: FlowOpts) {
  if (o.still || o.fillAt === null) return 1
  return ease(clamp((o.t - o.fillAt) / FILL_MS, 0, 1))
}

// 状况的颜色：stuck 黄、waiting 蓝、error 红、idle 灰（dim）
const LEVEL_COLOR: Record<string, { c?: string; dim?: boolean }> = {
  ok: { c: 'claude' }, stuck: { c: 'warning' }, waiting: { c: 'suggestion' }, error: { c: 'error' }, idle: { dim: true }, you: { c: 'warning' }, done: { c: 'success' },
}
const TEXT_COLOR: Record<string, { c?: string; dim?: boolean }> = { ...LEVEL_COLOR, ok: { c: 'success' } }
const colorOf = (table: Record<string, { c?: string; dim?: boolean }>, level: string) => table[level] ?? { dim: true }

// ---------------------------------------------------------------- E 阶段：地基分段

function flowE(p: FlowProps, o: FlowOpts): Line[] {
  const n = Math.max(1, p.total)
  const done = new Set(p.done)
  const B = Math.max(10, o.cols - 1)
  const gap = B >= n * 6 ? 1 : 0
  const widths = split(B - gap * (n - 1), n)
  const filling = new Set(p.fill ? p.fill.segs : [])
  const k = fillNow(o)
  // 正在写的那段：在写代码、没在返修，已写完段之后的下一段
  const top = Math.max(0, ...done)
  const doing = p.writing && !p.fixing && top < n ? top + 1 : null
  const bar: Line = []
  for (let i = 1; i <= n; i++) {
    const w = widths[i - 1]!
    if (i > 1 && gap) push(bar, { t: ' ' })
    if (done.has(i)) {
      const solid = filling.has(i) ? Math.round(w * k) : w
      push(bar, { t: rep('█', solid), c: 'success' })
      push(bar, { t: rep('░', w - solid), c: 'success' })
    } else if (i === doing) {
      // 只画底色：真数据没有段内进度。正常推进时一道光扫过；卡住、在等、出错时光停下、换颜色
      const look = colorOf(LEVEL_COLOR, p.level)
      const pos = p.level === 'ok' ? sweep(w, o) : null
      for (let j = 0; j < w; j++) {
        const d = pos === null ? 99 : Math.abs(j - pos)
        if (d < 0.75) push(bar, { t: '▓', c: 'text', b: true })
        else if (d < 1.75) push(bar, { t: '▒', c: 'text' })
        else push(bar, { t: '░', ...look })
      }
    } else push(bar, { t: rep('░', w), dim: true })
  }
  const fixing = p.fixing && !/地基返修/.test(p.text) ? '地基返修中 · ' : ''
  const label: Line = [{ t: done.size + '/' + n + ' 段 · ' + fixing, dim: true }, { t: p.text, ...colorOf(TEXT_COLOR, p.level) }]
  return [fit(bar, o.cols), fit(label, o.cols)]
}

// ---------------------------------------------------------------- F 阶段：批次

type Group = 'merged' | 'blocked' | 'parked' | 'reconcile' | 'running' | 'pending' | 'skipped'
export const F_ORDER: readonly Group[] = ['merged', 'blocked', 'parked', 'reconcile', 'running', 'pending', 'skipped']
const F_LOOK: Record<Group, { ch: string; c?: string; dim?: boolean; word: string; short: string }> = {
  merged: { ch: '█', c: 'success', word: '已合并', short: '合并' },
  blocked: { ch: '█', c: 'error', word: '熔断', short: '熔断' },
  parked: { ch: '█', c: 'warning', word: '等你', short: '等你' },
  reconcile: { ch: '▓', c: 'warning', word: '待对账', short: '对账' },
  running: { ch: '░', c: 'suggestion', word: '在写', short: '在写' },
  pending: { ch: '░', dim: true, word: '排队', short: '排' },
  skipped: { ch: '·', dim: true, word: '跳过', short: '跳' },
}
// 台账的 cls → 分组：reconcile 和认不出的都算待对账
export const groupOf = (cls: string): Group =>
  cls === 'merged' || cls === 'blocked' || cls === 'parked' || cls === 'running' || cls === 'pending' || cls === 'skipped' ? cls : 'reconcile'

function flowF(p: FlowProps, o: FlowOpts): Line[] {
  const B = Math.max(10, o.cols - 1)
  const mods = [...p.mods].map(m => ({ ...m, g: groupOf(m.cls) })).sort((a, b) => F_ORDER.indexOf(a.g) - F_ORDER.indexOf(b.g))
  const n = Math.max(1, mods.length)
  const gap = B >= n * 5 ? 1 : 0
  const widths = split(B - gap * (n - 1), n)
  const filling = new Set(p.fill ? p.fill.mods : [])
  const k = fillNow(o)
  const cells: Span[] = []
  const groups: { g: Group; from: number; to: number; count: number; names: string[] }[] = []
  mods.forEach((m, i) => {
    if (i > 0 && gap) cells.push({ t: ' ' })
    const from = cells.length
    const w = widths[i]!
    const look = F_LOOK[m.g]
    // 这次刷新新合并的：0.7 秒里从左往右填满
    const solid = m.g === 'merged' && filling.has(m.ref) ? Math.round(w * k) : w
    for (let j = 0; j < w; j++) cells.push(j < solid ? { t: look.ch, c: look.c, dim: look.dim } : { t: '░', c: 'success' })
    const last = groups[groups.length - 1]
    if (last && last.g === m.g) {
      last.to = cells.length
      last.count++
      last.names.push(m.ref)
    } else groups.push({ g: m.g, from, to: cells.length, count: 1, names: [m.ref] })
  })
  // 在写的几段合起来只扫一道光；出错、卡住、在等时不扫
  const run = groups.find(g => g.g === 'running')
  const calm = p.level !== 'error' && p.level !== 'stuck' && p.level !== 'waiting'
  const pos = run && calm ? sweep(run.to - run.from, o) : null
  if (run && pos !== null) {
    for (let x = run.from; x < run.to; x++) {
      const d = Math.abs(x - run.from - pos)
      if (cells[x]!.t === ' ') continue
      if (d < 0.75) cells[x] = { t: '▓', c: 'text', b: true }
      else if (d < 1.75) cells[x] = { t: '▒', c: 'text' }
    }
  }
  const bar: Line = []
  for (const c of cells) push(bar, c)
  // 每组下面写上是什么，放不下就写短一点，再放不下只写个数
  const tags: Line = []
  let at = 0
  for (const g of groups) {
    const look = F_LOOK[g.g]
    const w = g.to - g.from
    const many = g.count > 1 || g.g === 'merged' || g.g === 'pending'
    const word = [many ? look.word + ' ' + g.count : look.word, many ? look.short + ' ' + g.count : look.short, String(g.count)].find(x => cellWidth(x) <= w) ?? ''
    const pad = Math.floor((w - cellWidth(word)) / 2)
    push(tags, { t: rep(' ', g.from - at + pad) })
    push(tags, { t: word, c: look.c, dim: look.dim })
    push(tags, { t: rep(' ', w - pad - cellWidth(word)) })
    at = g.to
  }
  // 小结：已合并几个，熔断、等你、在写的板块名，排队、待对账、跳过的个数
  const merged = groups.find(g => g.g === 'merged')?.count ?? 0
  const sum: Line = [{ t: '已合并 ' + merged + '/' + mods.length, c: 'success', b: true }]
  if (mods.length > 0 && merged === mods.length) sum.push({ t: ' · 全部完成', c: 'success' })
  for (const g of groups) {
    if (g.g === 'blocked' || g.g === 'parked' || g.g === 'running') sum.push({ t: '  ' + F_LOOK[g.g].word + '：', dim: true }, { t: g.names.join('、'), c: F_LOOK[g.g].c })
  }
  for (const g of groups) {
    if (g.g === 'reconcile' || g.g === 'pending' || g.g === 'skipped') sum.push({ t: '  ' + F_LOOK[g.g].word + ' ' + g.count, c: F_LOOK[g.g].c, dim: F_LOOK[g.g].dim })
  }
  return [fit(bar, o.cols), fit(tags, o.cols), fit(sum, o.cols)]
}

export function drawFlow(p: FlowProps, o: FlowOpts): Line[] {
  return p.stage === 'F' ? flowF(p, o) : flowE(p, o)
}
