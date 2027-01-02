#!/bin/sh
# 在 ~/releases/<提交号> 里取代码、装依赖。已经准备好的直接返回。采集器直接跑源码，不构建网页。
set -eu
sha="${1:?用法：prepare-release.sh <40 位提交号>}"
case "$sha" in *[!0-9a-f]*) echo "提交号只能是十六进制" >&2; exit 2 ;; esac
[ "${#sha}" -eq 40 ] || { echo "要完整的 40 位提交号" >&2; exit 2; }

releases="$HOME/releases"
dir="$releases/$sha"
[ -f "$dir/.prepared" ] && exit 0
: "${AR_REPO_URL:?环境文件里缺 AR_REPO_URL}"

# 上次没做完的目录整个重来。
rm -rf -- "$dir"
mkdir -p "$releases"
git init -q "$dir"
git -C "$dir" fetch -q --depth 1 "$AR_REPO_URL" "$sha"
git -C "$dir" checkout -q --detach FETCH_HEAD
[ "$(git -C "$dir" rev-parse HEAD)" = "$sha" ] || { echo "取到的提交不是要的那个" >&2; exit 1; }
(cd "$dir" && corepack pnpm install --frozen-lockfile)
touch "$dir/.prepared"
