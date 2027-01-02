// progress.mjs（schema progress/1）的输出，和侧边栏要画的东西。
export type Run = {
  id: string
  workflow: string
  task: string
  status: string
  step: string | null
  startedAt: string | null
  minutes: number | null
  tokens: number | null
  endedAt?: string | null
}
export type Commit = { sha: string; at: string | null; subject: string }
export type Branch = { branch: string; base: string; commits: Commit[]; changed: number; untracked: number; lastChangeAt?: string | null }
// cause：搁置的停因码（ai-deferred 是"AI 已决定先往后放，不用你回"）；旧版 progress.mjs 没有这一项
export type BatchRow = { ref: string; kind: string; cls: string; rawStatus: string; attempt: number | null; prNumber: number | null; since: string | null; cause?: string | null }
export type Batch = {
  batch: string | null
  startedAt?: string | null
  line?: string
  counts?: Record<string, number>
  rows?: BatchRow[]
  finished?: string | null
}
export type Segment = { n: number; at: string | null; subject: string }
export type Foundation = {
  segments: { total: number; totalSource: 'commits' | 'plan' | 'default'; done: Segment[]; names: string[] }
  run: Run | null
  phase: 'implement' | 'tail'
  step: string | null
  active: boolean
  finished: string | null
  pushed: boolean
  lastActivityAt: string | null
  next: string[]
  // 驾驶舱外的地基返修：最近一次 foundation-delivery 结束之后 stage-0 还有新提交或改动（手动跑的、foundation-fix.mjs 跑的都算）
  fix?: FoundationFix | null
}
export type FoundationFix = {
  since: string
  count: number
  commits: Commit[]
  lastActivityAt: string | null
  tool: 'manual' | 'foundation-fix'
  step: string | null
  finished: 'success' | 'failed' | null
}
// kind 为 E1fix（驾驶舱外的地基返修）时不估完成时间：initial、history 为 null，live 只有已经跑了多久，fraction、p50At、p80At 为 null
export type Estimate = {
  kind: 'E1' | 'F' | 'E1fix'
  id: string
  startedAt: string
  logged: boolean
  // 没进估算记录的原因：seen-finished（第一次看到时已经结束）、off（--no-log）、no-project（读不到项目名）、write-failed
  logNote?: 'seen-finished' | 'off' | 'no-project' | 'write-failed' | 'fix-not-estimated' | null
  initial: { bottomUp: number; p50Min: number; p80Min: number; p50At: string; p80At: string } | null
  // 已经结束的带 finishedAt 和 outcome；地基失败停下的 outcome 是 failed，p50At、p80At 为 null（不再推算）
  live: {
    elapsedMin: number; activeMin: number; waitingMin: number; fraction: number | null; p50At: string | null; p80At: string | null
    finishedAt?: string; outcome?: 'success' | 'partial' | 'failed'
  }
  history: { n: number; rateMedian: number } | null
  fixCommits?: number
  overdue: boolean
}
export type Health = { level: 'done' | 'error' | 'you' | 'waiting' | 'stuck' | 'ok' | 'idle'; text: string }
export type Snapshot = {
  schema: 'progress/1'
  executor?: 'cloud' | 'local'
  project: string
  generatedAt: string
  stage: 'E' | 'F'
  roadmap?: { steps: { key: string; label: string }[]; current: number }
  health?: Health
  foundation?: Foundation | null
  estimate?: Estimate | null
  runs: Run[]
  branches: Branch[]
  batch: Batch | null
  errors: string[]
  line: string
}
// 这次刷新新写完的段（段号）、新合并的板块（板块 ID）；stamp 是这次刷新的编号（编号变了才算新的）
export type Fill = { stamp: number; segs: number[]; mods: string[] }
// 流动进度条（Client 模块 flowbar.tsx）收到的数据：只取 progress/1 快照里已有的字段
export type FlowProps = {
  stage: 'E' | 'F'
  cols: number
  // health.level 和 health.text
  level: string
  text: string
  // E：共几段、写完的段号、在不在写代码（foundation.phase 是 implement 且 active）、在不在驾驶舱外返修（foundation.fix 存在且没结束）
  total: number
  done: number[]
  writing: boolean
  fixing: boolean
  // F：batch.rows 里 kind 不是 event 的每一行
  mods: { ref: string; cls: string }[]
  fill: Fill | null
}
export type View = {
  snap: Snapshot | null
  // 最近一次刷新带来的填满过渡（示例数据、读不到时是 null）
  fill?: Fill | null
  // 上次读成功或失败的时间（ISO）
  at: string | null
  error: string | null
  // 示例数据时是 'E' 或 'F'
  demo: 'E' | 'F' | null
  // 最近几条变化（新的在前）
  events: { at: string; text: string; tone: 'ok' | 'warn' | 'bad' | 'info' }[]
}
// mode：ssh（云端版，经 SSH 在服务器上跑）或 local（本地版，在这个项目文件夹里直接跑）
// source：manual 是 /cloud-progress set、local 设的（存起来，优先）；file 是云端版从 local/progress-target.json 读的；auto 是本地版自动认出的（后两种每次启动重读）
export type Config = { mode?: 'ssh' | 'local'; target: string; repo: string; project: string | null; as?: string | null; every: number; source?: 'manual' | 'file' | 'auto' }

declare module 'claude-code' {
  interface PluginState {
    'cloud-progress': { view: Shaped<View> }
  }
}
