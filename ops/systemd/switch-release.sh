#!/bin/sh
# 切换当前版本（计划 1.16 第 4 条）：需要的迁移成功、冒烟通过才切；任何一步没过都保持旧版本。
#   switch-release.sh <提交号>              按判断切换
#   switch-release.sh --rollback <提交号>   手动回退到一个已经准备好的版本
set -eu
rollback=""
if [ "${1:-}" = "--rollback" ]; then rollback="--rollback"; shift; fi
sha="${1:?用法：switch-release.sh [--rollback] <40 位提交号>}"
case "$sha" in *[!0-9a-f]*) echo "提交号只能是十六进制" >&2; exit 2 ;; esac
[ "${#sha}" -eq 40 ] || { echo "要完整的 40 位提交号" >&2; exit 2; }

dir="$HOME/releases/$sha"
[ -f "$dir/.prepared" ] || { echo "这个版本还没准备好：先跑 prepare-release.sh" >&2; exit 1; }
cd "$dir"
run() { /usr/bin/node node_modules/tsx/dist/cli.mjs --conditions=react-server src/lib/runner/cli.ts "$@"; }

migration=ok
smoke=ok
run smoke || { code=$?; if [ "$code" -eq 3 ]; then migration=no; else smoke=no; fi; }
status="$(run release-record --commit "$sha" --migration "$migration" --smoke "$smoke" $rollback)"

case "$status" in
  switched | rolled_back | already_current)
    ln -sfn "$dir" "$HOME/current.new"
    mv -T "$HOME/current.new" "$HOME/current"
    mkdir -p "$HOME/state"
    printf '{"commit":"%s","status":"%s","at":"%s"}\n' "$sha" "$status" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$HOME/state/release.json.tmp"
    mv "$HOME/state/release.json.tmp" "$HOME/state/release.json"
    ;;
  *) echo "保持旧版本（$status）" >&2 ;;
esac

# 只留最近 3 个版本，当前的一定留着。
current="$(readlink -f "$HOME/current" 2>/dev/null || true)"
ls -1dt "$HOME"/releases/*/ 2>/dev/null | tail -n +4 | while read -r old; do
  old="${old%/}"
  [ "$old" = "$current" ] || [ "$old" = "$dir" ] || rm -rf -- "$old"
done
