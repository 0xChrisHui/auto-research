#!/bin/sh
# 取仓库 main 的最新提交，准备好再切换。仓库地址在环境文件里（AR_REPO_URL，HTTPS 只读）。
set -eu
: "${AR_REPO_URL:?环境文件里缺 AR_REPO_URL}"
here="$(dirname "$(readlink -f "$0")")"
sha="$(git ls-remote "$AR_REPO_URL" refs/heads/main | cut -f1)"
if [ -z "$sha" ]; then
  echo "读不到远端 main，这一轮跳过" >&2
  exit 1
fi
"$here/prepare-release.sh" "$sha"
"$here/switch-release.sh" "$sha"
