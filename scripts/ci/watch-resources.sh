#!/usr/bin/env bash
# Prints the runner's load, free memory, swap, disk and the biggest processes every
# few seconds, so a job the runner loses (out of memory or disk) shows why in
# its own log. Started in the background by the long CI steps:
#   bash scripts/ci/watch-resources.sh 15 &
every="${1:-15}"
while true; do
  mem=$(free -m | awk '/^Mem:/{printf "mem used %s/%s MB, available %s", $3, $2, $7} /^Swap:/{printf ", swap %s/%s", $3, $2}')
  disk=$(df -m / "${RUNNER_TEMP:-/tmp}" 2>/dev/null | awk 'NR>1{printf "%s free %s MB; ", $6, $4}')
  load=$(cut -d' ' -f1-3 /proc/loadavg 2>/dev/null)
  top=$(ps -eo rss=,comm= --sort=-rss | head -4 | awk '{printf "%s %d MB, ", $2, $1/1024}')
  echo "[resources $(date +%T)] load $load ($(nproc) cpus) | $mem | $disk| $top"
  sleep "$every"
done
