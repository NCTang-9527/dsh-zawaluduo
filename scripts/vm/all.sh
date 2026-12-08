#!/usr/bin/env bash
# VM 侧一键：单测 → 重启 → 冒烟 → 验收检查。
#
# 用：bash scripts/vm/all.sh            （常规）
#     BEAT=1 bash scripts/vm/all.sh     （再额外真起一拍，会花钱）
set -uo pipefail
cd "$(dirname "$0")"
# shellcheck source=./lib.sh
. ./lib.sh

REPO="${REPO:-/home/nctang/dsh-zawaluduo}"
export PATH=/home/nctang/node/bin:$PATH
FAILED_STEP=""

step() { printf '\n######## %s ########\n' "$1"; }

step "1/5 单元测试"
if (cd "$REPO" && node --test --test-isolation=none \
    tests/world.test.mjs tests/world-p0.test.mjs tests/gateway-paths.test.mjs \
    tests/timetable.test.mjs tests/roster.test.mjs tests/checkpoint.test.mjs \
    tests/session-health.test.mjs tests/audit.test.mjs tests/clockface.test.mjs \
    tests/citylord.test.mjs tests/says.test.mjs tests/session-rotate.test.mjs \
    tests/primary.test.mjs tests/turn-summary.test.mjs tests/relations.test.mjs \
    tests/promises.test.mjs 2>&1 | tail -8); then
    :
else
    FAILED_STEP="$FAILED_STEP 单测"
fi

step "2/5 重启 DSH 与世界服务"
if bash ./restart.sh; then
    :
else
    FAILED_STEP="$FAILED_STEP 重启"
fi

step "3/5 冒烟"
if (cd "$REPO" && node scripts/smoke-test.mjs --root "$ROOT" --world "$WORLD" --base "$VM_BASE" 2>&1 | tail -12); then
    :
else
    FAILED_STEP="$FAILED_STEP 冒烟"
fi

step "4/5 验收检查"
if bash ./check.sh; then
    :
else
    FAILED_STEP="$FAILED_STEP 验收"
fi

step "5/5 路由探针（只读，抓「重启后才炸」的 500）"
if bash ./routes.sh; then
    :
else
    FAILED_STEP="$FAILED_STEP 路由探针"
fi

if [ "${BEAT:-0}" = "1" ]; then
    step "附加：真起一拍"
    bash ./beat.sh || FAILED_STEP="$FAILED_STEP 起拍"
fi

printf '\n######## 汇总 ########\n'
if [ -n "$FAILED_STEP" ]; then
    printf '失败环节：%s\n' "$FAILED_STEP"
    exit 1
fi
printf '全部通过\n'
