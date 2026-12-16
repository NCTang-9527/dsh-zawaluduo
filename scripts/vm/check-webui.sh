#!/usr/bin/env bash
# T58 改包名回归：旧 VM profile 若没迁到 dsh-zawaluduo-console，后端 /health 仍 200，
# 但 WebUI HTML 不会引用新客户端 bundle，左侧栏就没有 THE WORLD 控制台入口。
# 本检查用 VM 日志里的最新 token 登录，只读抓首页 HTML，断言新客户端 bundle 已被挂上。
set -uo pipefail
cd "$(dirname "$0")"
. ./lib.sh

token="$(grep -o 'token=[A-Za-z0-9_-]*' "$LOG" 2>/dev/null | tail -1 | cut -d= -f2)"
if [ -z "$token" ]; then
    bad "WebUI 首页能读取" "拿不到 DSH token（看 $LOG）"
    summary
    exit 1
fi

page="$(curl -sS -L -c "$JAR" -b "$JAR" "$VM_BASE/?token=$token")"
if [ -n "$page" ]; then ok "WebUI 登录后首页有 HTML"; else bad "WebUI 登录后首页有 HTML" "空响应"; fi
assert_has "控制台客户端 bundle 已挂到 WebUI" "$page" "dsh-zawaluduo-console/client.js"
summary
