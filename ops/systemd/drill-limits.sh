#!/usr/bin/env bash
# E3 演练（RK-007）：用和采集器一样的限额起临时单元，故意吃满内存和 CPU，看限额是否生效。要 root。
set -u
[ "$(id -u)" -eq 0 ] || { echo "要用 sudo 运行" >&2; exit 2; }
collector="${COLLECTOR_USER:-ar-collector}"
unit=auto-research-collector.service
memory="$(systemctl show "$unit" -p MemoryMax --value)"
cpu="$(systemctl cat "$unit" | sed -n 's/^CPUQuota=//p' | tail -1)"
tasks="$(systemctl show "$unit" -p TasksMax --value)"
[ -n "$cpu" ] && [ "$memory" != "infinity" ] || { echo "FAIL  采集器单元没装或没设限额"; exit 1; }
limits=(-p "MemoryMax=$memory" -p "MemorySwapMax=0" -p "CPUQuota=$cpu" -p "TasksMax=$tasks" --uid="$collector")
failed=0

echo "内存：不断分配，应当在 $memory 字节处被杀掉。"
if timeout 300 systemd-run --quiet --wait --collect "${limits[@]}" /usr/bin/node -e 'const a=[];for(;;)a.push(Buffer.alloc(64<<20,1))'; then
  echo "FAIL  内存没被限住"; failed=1
else
  echo "PASS  超过内存上限后进程被结束"
fi

echo "CPU：4 个忙循环跑 30 秒，占用应当不超过 $cpu。"
out="$(systemd-run --wait --collect -p CPUAccounting=yes "${limits[@]}" /bin/sh -c 'for i in 1 2 3 4; do timeout 30 sh -c "while :; do :; done" & done; wait' 2>&1)"
echo "$out" | grep -E "CPU time|runtime" || echo "$out"
used="$(echo "$out" | sed -n 's/.*CPU time consumed: *\([0-9.]*\)s.*/\1/p')"
quota="${cpu%\%}"
if [ -n "$used" ] && awk -v u="$used" -v q="$quota" 'BEGIN { exit !(u <= 30 * q / 100 * 1.2) }'; then
  echo "PASS  30 秒里 CPU 时间 ${used}s，在限额内"
else
  echo "FAIL  没读到 CPU 时间或超出限额：请看上面的输出"; failed=1
fi
exit "$failed"
