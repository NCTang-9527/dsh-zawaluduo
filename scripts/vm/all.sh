#!/usr/bin/env bash
# VM 侧一键：单测 → 重启 → 冒烟 → 验收 → 二阶验收 → 路由探针 → 安全面。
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

step "1/7 单元测试"
# 用 npm test 而不是写死文件清单：清单漏一个文件，VM 上就少跑一整组用例
# （12-06 漏过测试文件、12-12 又漏了 safepath/gateway-limits），而 package.json 才是唯一来源。
if (cd "$REPO" && npm test 2>&1 | tail -8); then
    :
else
    FAILED_STEP="$FAILED_STEP 单测"
fi

step "2/7 重启 DSH 与世界服务"
if bash ./restart.sh; then
    :
else
    FAILED_STEP="$FAILED_STEP 重启"
fi

step "2b/8 WebUI 客户端 bundle（改包名后的旧 profile 回归）"
if bash ./check-webui.sh; then
    :
else
    FAILED_STEP="$FAILED_STEP WebUI客户端"
fi

step "3/7 冒烟"
if (cd "$REPO" && node scripts/smoke-test.mjs --root "$ROOT" --world "$WORLD" --base "$VM_BASE" 2>&1 | tail -12); then
    :
else
    FAILED_STEP="$FAILED_STEP 冒烟"
fi

step "4/7 验收检查（一阶）"
if bash ./check.sh; then
    :
else
    FAILED_STEP="$FAILED_STEP 验收"
fi

# 二阶：`check.sh` 只保证「一阶没退化」，它不认识 T15–T31 新加的东西。
step "5/7 二阶验收（经济 / 通道 / 记忆 / 故障）"
if bash ./check-t2.sh; then
    :
else
    FAILED_STEP="$FAILED_STEP 二阶验收"
fi

step "6/7 路由探针（只读，抓「重启后才炸」的 500）"
if bash ./routes.sh; then
    :
else
    FAILED_STEP="$FAILED_STEP 路由探针"
fi

# 放最后：限流会把 agent 的配额占满一个窗口，前面还有请求要跑的步骤不能被它影响。
step "7/7 安全面（T02a 软链接 / T02b 限流）"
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
