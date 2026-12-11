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

step "1/6 单元测试"
# 用 npm test 而不是写死文件清单：清单漏一个文件，VM 上就少跑一整组用例
# （12-06 漏过测试文件、12-12 又漏了 safepath/gateway-limits），而 package.json 才是唯一来源。
if (cd "$REPO" && npm test 2>&1 | tail -8); then
    :
else
    FAILED_STEP="$FAILED_STEP 单测"
fi

step "2/6 重启 DSH 与世界服务"
if bash ./restart.sh; then
    :
else
    FAILED_STEP="$FAILED_STEP 重启"
fi

step "3/6 冒烟"
if (cd "$REPO" && node scripts/smoke-test.mjs --root "$ROOT" --world "$WORLD" --base "$VM_BASE" 2>&1 | tail -12); then
    :
else
    FAILED_STEP="$FAILED_STEP 冒烟"
fi

step "4/6 验收检查"
if bash ./check.sh; then
    :
else
    FAILED_STEP="$FAILED_STEP 验收"
fi

step "5/6 路由探针（只读，抓「重启后才炸」的 500）"
if bash ./routes.sh; then
    :
else
    FAILED_STEP="$FAILED_STEP 路由探针"
fi

# 放最后：限流会把 agent 的配额占满一个窗口，前面还有请求要跑的步骤不能被它影响。
step "6/6 安全面（T02a 软链接 / T02b 限流）"
if bash ./check-t02.sh; then
    :
else
    FAILED_STEP="$FAILED_STEP 安全面"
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
