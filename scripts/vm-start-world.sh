#!/usr/bin/env bash
# 在 VM 上登录控制台并把世界服务拉起来。
# 用法：bash scripts/vm-start-world.sh [base]
set -euo pipefail

BASE="${1:-http://192.168.116.129:5617}"
LOG="${HOME}/logs/dsh-web.log"
CK="$(mktemp)"

TOKEN="$(grep -o 'token=[A-Za-z0-9_-]*' "$LOG" | tail -1 | cut -d= -f2)"
if [ -z "${TOKEN}" ]; then
  echo "拿不到 token，先看 $LOG" >&2
  exit 1
fi

# 换 cookie（登录）
curl -s -o /dev/null -c "$CK" "${BASE}/?token=${TOKEN}"

# 起世界服务（网关 / 窗户 / 朋友圈）
curl -s -b "$CK" -X POST -H 'content-type: application/json' \
  -d '{"world":"default"}' "${BASE}/dsh-zawaluduo/world-start"
echo

rm -f "$CK"
