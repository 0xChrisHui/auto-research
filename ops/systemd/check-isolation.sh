#!/usr/bin/env bash
# 隔离检查（计划 3.1 第 9 项、RK-007、CR-002）：逐项输出 PASS 或 FAIL，只读不改。
#   sudo bash ops/systemd/check-isolation.sh            有一项 FAIL 就退出 1
#   bash ops/systemd/check-isolation.sh --dry-run       只报告，总是退出 0（开发用户下也能跑完）
# 订阅凭证的读取范围不在这份检查里（CR-003）。
set -u
dry=0
[ "${1:-}" = "--dry-run" ] && dry=1

collector="${COLLECTOR_USER:-ar-collector}"
claude="${CLAUDE_USER:-ar-claude}"
conf="${CLAUDE_RUN_CONF:-/etc/auto-research/claude-run.conf}"
run_dir="${CLAUDE_RUN_SOCKETS:-/run/auto-research}"
failed=0

report() { # report <PASS|FAIL> <项目> <说明>
  printf '%s  %s  %s\n' "$1" "$2" "$3"
  [ "$1" = "FAIL" ] && failed=$((failed + 1))
}
pass() { report PASS "$1" "$2"; }
fail() { report FAIL "$1" "$2"; }

user_exists() { id "$1" >/dev/null 2>&1; }

no_privileged_groups() { # no_privileged_groups <用户> <项目> <组名…>
  local user="$1" item="$2" group found=""
  shift 2
  user_exists "$user" || { fail "$item" "没有用户 $user"; return; }
  for group in "$@"; do
    id -nG "$user" | tr ' ' '\n' | grep -qx "$group" && found="$found $group"
  done
  if [ -n "$found" ]; then fail "$item" "$user 在这些组里：$found"; else pass "$item" "$user 不在 $* 组"; fi
}

home_mode() { # home_mode <用户> <项目>
  local user="$1" item="$2" home mode
  home="$(getent passwd "$user" | cut -d: -f6)"
  [ -n "$home" ] || { fail "$item" "没有用户 $user"; return; }
  mode="$(stat -c %a "$home" 2>/dev/null)"
  if [ "$mode" = "700" ]; then pass "$item" "$home 权限 700"; else fail "$item" "$home 权限 ${mode:-读不到}，应为 700"; fi
}

no_privileged_groups "$collector" "采集器用户没有 sudo、不在 docker 组" sudo wheel admin docker
no_privileged_groups "$claude" "$claude 没有 sudo、不在 docker 组" sudo wheel admin docker
home_mode "$collector" "采集器主目录 700"
home_mode "$claude" "$claude 主目录 700"

# 采集器读不到别人的主目录。
open=""
for dir in /home/*/; do
  dir="${dir%/}"
  [ "$(basename "$dir")" = "$collector" ] && continue
  mode="$(stat -c %a "$dir" 2>/dev/null || echo 700)"
  [ "${mode: -1}" != "0" ] && open="$open $dir($mode)"
done
if [ -n "$open" ]; then fail "读不到别的用户" "其他用户可读：$open"; else pass "读不到别的用户" "/home 下别的目录对其他用户不可读"; fi

# 两个套接字：0660 且属组对。
for env in prod test; do
  socket="$run_dir/claude-$env.sock"
  found="$(stat -c '%a %G' "$socket" 2>/dev/null || true)"
  if [ "$found" = "660 ar-claude-$env" ]; then pass "套接字 $env" "$socket 是 $found"; else fail "套接字 $env" "$socket 是 ${found:-不存在}，应为 660 ar-claude-$env"; fi
done

# 正式套接字的组里只有正式采集器用户（开发用户不在）。
members="$(getent group ar-claude-prod | cut -d: -f4)"
if [ "$members" = "$collector" ]; then pass "ar-claude-prod 组" "只有 $collector"; else fail "ar-claude-prod 组" "成员是“${members:-组不存在或为空}”，应只有 $collector"; fi

owner="$(stat -c '%U %a' "$conf" 2>/dev/null || true)"
case "$owner" in
  "root 644" | "root 640" | "root 600" | "root 444") pass "调用桥配置 root 所有" "$conf（$owner）" ;;
  *) fail "调用桥配置 root 所有" "$conf 是 ${owner:-不存在}，应 root 所有且别人不能写" ;;
esac

# 资源限额。
for unit in auto-research-collector.service auto-research-update.service 'auto-research-claude-run-prod@check.service' 'auto-research-claude-run-test@check.service'; do
  values="$(systemctl show "$unit" -p CPUQuotaPerSecUSec -p MemoryMax -p TasksMax 2>/dev/null || true)"
  fragment="$(systemctl show "$unit" -p FragmentPath --value 2>/dev/null || true)"
  if [ -z "$fragment" ]; then fail "限额 $unit" "单元没装"
  elif echo "$values" | grep -qE '=(infinity)?$'; then fail "限额 $unit" "CPUQuota、MemoryMax、TasksMax 有没设的"
  else pass "限额 $unit" "CPUQuota、MemoryMax、TasksMax 已设"; fi
done

# 数据和日志有上限：日志限总量，数据靠单独挂载或用户配额。
if grep -rqsE '^[[:space:]]*SystemMaxUse=[0-9]' /etc/systemd/journald.conf /etc/systemd/journald.conf.d; then pass "日志目录有上限" "journald 设了 SystemMaxUse"
else fail "日志目录有上限" "journald 没设 SystemMaxUse"; fi
home="$(getent passwd "$collector" | cut -d: -f6)"
mount="$(findmnt -no TARGET -T "${home:-/nonexistent}" 2>/dev/null || true)"
options="$(findmnt -no OPTIONS -T "${home:-/nonexistent}" 2>/dev/null || true)"
if [ -n "$home" ] && [ "$mount" = "$home" ]; then pass "数据目录有上限" "$home 单独挂载"
elif echo "$options" | grep -qE '(^|,)(usrquota|uquota|prjquota|pquota)' && quota -u "$collector" 2>/dev/null | grep -qE '[0-9]'; then pass "数据目录有上限" "$collector 设了磁盘配额"
else fail "数据目录有上限" "${home:-采集器主目录} 既没单独挂载，也没有用户配额"; fi

# 网络只放行出站：这两个用户名下没有监听端口，单元禁止监听。
for user in "$collector" "$claude"; do
  uid="$(id -u "$user" 2>/dev/null || true)"
  if [ -z "$uid" ]; then fail "没有监听端口（$user）" "没有用户 $user"; continue; fi
  listening="$(cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk -v uid="$uid" '$4 == "0A" && $8 == uid' | wc -l)"
  if [ "$listening" -eq 0 ]; then pass "没有监听端口（$user）" "0 个"; else fail "没有监听端口（$user）" "$listening 个"; fi
done
for unit in auto-research-collector.service auto-research-update.service; do
  if systemctl cat "$unit" 2>/dev/null | grep -q '^SocketBindDeny=any'; then pass "只放行出站 $unit" "SocketBindDeny=any"; else fail "只放行出站 $unit" "单元没装或没禁止监听"; fi
done

echo "未通过 $failed 项。"
[ "$dry" -eq 1 ] && exit 0
[ "$failed" -eq 0 ]
