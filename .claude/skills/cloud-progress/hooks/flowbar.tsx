// Client 面板模块：逐帧画流动进度条（画法在 flow.ts）。每个实例自己开一个 surface.every 计时器，10 帧/秒；
// 每一帧先算出画面，和上一帧一样就不重画（所以光不扫、没有过渡时几乎不花力气）。
// 窗口不在前台（isWindowFocused 为 false）时计时器照走但不重画，画面停在那一帧；
// 系统设了"减少动态效果"（isMotionReduced）时画成过渡都已结束、光不扫的静止画面，也不重画。
// 这里没有钩子模块的 $：时间用自己的帧时钟往前推（不用 Date.now，测试能控制）。
// 填满过渡：props.fill 的编号变了，才从帧时钟的这一刻开始填；挂载时已有的编号不算新的，换页、重新挂载不重放。
import type { ClientModule, ClientSurface } from 'claude-code'

import type { FlowProps } from '../types'
import { drawFlow } from './flow'
import type { Line } from './flow'

const FRAME_MS = 100

type Ref = {
  props: FlowProps
  clock: number // 这个实例的帧时钟（毫秒，从挂载起算）
  seen: number | null // 已经处理过的填满过渡编号
  fillAt: number | null // 这次填满过渡从帧时钟的哪一刻开始
  sig: string // 上一次画出来的画面
}
type St = { ref: Ref; n: number }

const widthOf = (surface: ClientSurface<St>, r: Ref) => (surface.columns > 0 ? surface.columns : r.props.cols)
const frameOf = (r: Ref, cols: number, still: boolean): Line[] => drawFlow(r.props, { t: r.clock, cols, still, fillAt: r.fillAt })

const FlowBar: ClientModule<FlowProps, St> = (props, surface) => {
  const { Box, Text } = surface.elements
  let st = surface.state
  if (!st) {
    const ref: Ref = { props, clock: 0, seen: props.fill ? props.fill.stamp : null, fillAt: null, sig: '' }
    st = { ref, n: 0 }
    surface.every(FRAME_MS, () => {
      ref.clock += FRAME_MS
      if (!surface.isWindowFocused || surface.isMotionReduced) return
      const sig = JSON.stringify(frameOf(ref, widthOf(surface, ref), false))
      if (sig !== ref.sig) surface.setState({ ref, n: (surface.state?.n ?? 0) + 1 })
    })
    surface.setState(st)
  }
  const ref = st.ref
  ref.props = props
  const stamp = props.fill ? props.fill.stamp : null
  if (stamp !== null && stamp !== ref.seen) {
    ref.seen = stamp
    ref.fillAt = props.fill && (props.fill.segs.length > 0 || props.fill.mods.length > 0) ? ref.clock : null
  }
  const lines = frameOf(ref, widthOf(surface, ref), surface.isMotionReduced)
  ref.sig = JSON.stringify(lines)

  return (
    <Box flexDirection="column" width="100%">
      {lines.map(l => (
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

export default FlowBar
