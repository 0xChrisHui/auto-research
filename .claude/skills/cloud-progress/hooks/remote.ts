// 在服务器上要跑的那一行 shell：进项目副本跑 progress.mjs；副本里没有（旧版模板）就跑 ~/cezar-bin/progress.mjs --repo <副本>。
// 路径、项目名、用户名都单引号转义；~/ 开头的路径换成 "$HOME"/。--as 时用 sudo -n -u <用户> -H bash -c 包起来。
// 非登录的 SSH 会话里 PATH 常常没有 ~/.local/bin（node 装在那里时就找不到），先把它补到前面。
import type { Config } from '../types'

export const quote = (s: string): string => (s.startsWith('~/') ? '"$HOME"/' + quote(s.slice(2)) : "'" + s.replace(/'/g, "'\\''") + "'")

export function remoteCommand(cfg: Config): string {
  const p = cfg.project ? ' --project ' + quote(cfg.project) : ''
  const inner = 'PATH="$HOME/.local/bin:$PATH"; cd ' + quote(cfg.repo) + ' && if [ -f .ai/bin/progress.mjs ]; then node .ai/bin/progress.mjs' + p +
    '; else node "$HOME/cezar-bin/progress.mjs" --repo ' + quote(cfg.repo) + p + '; fi'
  return cfg.as ? 'sudo -n -u ' + quote(cfg.as) + ' -H bash -c ' + quote(inner) : inner
}

