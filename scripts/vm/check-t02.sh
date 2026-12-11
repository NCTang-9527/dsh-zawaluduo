#!/usr/bin/env bash
# T02a/T02b 真机验收：软链接边界 + 限流 + 审计防放大。
#
# 为什么单列一个脚本而不是塞进 check.sh：check.sh 是「世界功能」的 34 项验收，
# 这一份验的是**网关自己的安全面**，两者失败时的排查方向完全不同。
# 放在 all.sh 的最后一步——限流会把 agent 的配额用满一个窗口，
# 前面还有请求要跑的步骤不能被它影响。
set -uo pipefail
cd "$(dirname "$0")"
# shellcheck source=./lib.sh
. ./lib.sh

ID="${ID:-jingjing}"
HOME_DIR="$ROOT/worlds/$WORLD/homes/$ID"
TOKEN="$(agent_token "$ID")"
OUTSIDE="/tmp/t02-outside"
CODE_FILE="/tmp/t02-code.txt"
HEAD_FILE="/tmp/t02-head.txt"
BODY_FILE="/tmp/t02-body.json"

cleanup() {
    rm -f "$HOME_DIR/link-in" "$HOME_DIR/link-out" 2>/dev/null
    rm -f "$HOME_DIR/private/t02-ok.md" "$HOME_DIR/private/t02-ok2.md" 2>/dev/null
    rm -rf "$OUTSIDE" 2>/dev/null
    rm -f "$CODE_FILE" "$HEAD_FILE" "$BODY_FILE" "$BODY_FILE.in" 2>/dev/null
}
trap cleanup EXIT

# 发一个请求，把状态码 / 响应头 / 正文分别落到文件里（不内联，免被 shell 吃引号）。
req() {
    local method="$1" path="$2" token="${3:-}" body="${4:-}"
    local auth=()
    [ -n "$token" ] && auth=(-H "Authorization: Bearer $token")
    local data=()
    if [ -n "$body" ]; then
        printf '%s' "$body" >"$BODY_FILE.in"
        data=(--data-binary @"$BODY_FILE.in")
    fi
    curl -s -o "$BODY_FILE" -D "$HEAD_FILE" -w '%{http_code}' \
        -X "$method" "${auth[@]}" "${data[@]}" "$GATEWAY$path" >"$CODE_FILE"
    cat "$CODE_FILE"
}

header() { grep -i "^$1:" "$HEAD_FILE" 2>/dev/null | tr -d '\r' | cut -d' ' -f2-; }

echo "== T02a 软链接边界（$ID）"

if [ -z "$TOKEN" ]; then
    bad "拿到 $ID 的网关 token" "没有 .gateway-token，跳过 agent 侧检查"
else
    # 先经网关写一个真文件（顺便验证写路径本身是通的）
    CODE="$(req PUT "/v1/write?path=my:private/t02-ok.md" "$TOKEN" '{"text":"ok"}')"
    assert_eq "写 my:private/t02-ok.md" "$CODE" "200"

    # 域内软链：指向自己的 private/，应放行
    ln -sfn private "$HOME_DIR/link-in" 2>/dev/null
    CODE="$(req GET "/v1/read?path=my:link-in/t02-ok.md" "$TOKEN")"
    assert_eq "域内软链可读（link-in → private/）" "$CODE" "200"

    # 域外软链：指向 /tmp，读要 403 TRAVERSAL
    mkdir -p "$OUTSIDE"
    printf 'secret\n' >"$OUTSIDE/secret.md"
    ln -sfn "$OUTSIDE" "$HOME_DIR/link-out" 2>/dev/null
    CODE="$(req GET "/v1/read?path=my:link-out/secret.md" "$TOKEN")"
    assert_eq "域外软链读 → 403" "$CODE" "403"
    assert_has "拒绝码是 TRAVERSAL" "$(cat "$BODY_FILE")" 'TRAVERSAL'

    # 经由域外软链写一个**还不存在**的文件，同样要挡（写路径最容易漏）
    CODE="$(req PUT "/v1/write?path=my:link-out/brand-new.md" "$TOKEN" '{"text":"x"}')"
    assert_eq "经域外软链写新文件 → 403" "$CODE" "403"

    # 正常写入不受影响
    CODE="$(req PUT "/v1/write?path=my:private/t02-ok2.md" "$TOKEN" '{"text":"ok"}')"
    assert_eq "普通写入仍然 200" "$CODE" "200"
fi

echo
echo "== T02b 限流"

AUDIT="$ROOT/audit/$(date -u +%F).jsonl"
# `grep -c` 在 0 命中时会**打印 0 并以 1 退出**，所以不能用 `|| echo 0`——
# 那会拼出 "0\n0"，后面 `$(( ))` 直接语法错误（12-12 踩过）。
count_rate_limited() {
    local n
    n="$(grep -c 'RATE_LIMITED' "$AUDIT" 2>/dev/null || true)"
    printf '%s' "${n:-0}"
}
BEFORE="$(count_rate_limited)"

# 1) 未认证：按 IP 单独限（默认 20/分），21 次就该出 429
ANON_429=0
ANON_RETRY=""
for _ in $(seq 1 26); do
    CODE="$(req GET '/v1/list?path=my:')"
    if [ "$CODE" = "429" ]; then
        ANON_429=$((ANON_429 + 1))
        [ -z "$ANON_RETRY" ] && ANON_RETRY="$(header 'retry-after')"
    fi
done
if [ "$ANON_429" -ge 1 ]; then
    ok "未认证请求触发 429（$ANON_429 次）"
else
    bad "未认证请求应触发 429" "26 次全放行"
fi
case "$ANON_RETRY" in
    '' | *[!0-9]*) bad "429 带 Retry-After 秒数" "拿到 [$ANON_RETRY]" ;;
    *) if [ "$ANON_RETRY" -ge 1 ] && [ "$ANON_RETRY" -le 60 ]; then
        ok "Retry-After 合法（${ANON_RETRY}s）"
    else
        bad "Retry-After 超出 1–60" "$ANON_RETRY"
    fi ;;
esac

# 2) agent：300/分；打到 429 为止（上限 320 次，别把测试本身变成压测）
AGENT_429=0
if [ -n "$TOKEN" ]; then
    for _ in $(seq 1 320); do
        CODE="$(req GET '/v1/list?path=my:' "$TOKEN")"
        if [ "$CODE" = "429" ]; then
            AGENT_429=$((AGENT_429 + 1))
            break
        fi
    done
fi
if [ -z "$TOKEN" ]; then
    ok "没有 agent token，跳过 agent 限流"
elif [ "$AGENT_429" -ge 1 ]; then
    ok "agent 请求触发 429"
else
    bad "agent 请求应触发 429" "320 次全放行"
fi

# 3) 审计防放大：同一键同一窗口只记一条，翻篇才补汇总
sleep 1
AFTER="$(count_rate_limited)"
DELTA=$((AFTER - BEFORE))
if [ "$DELTA" -ge 1 ] && [ "$DELTA" -le 4 ]; then
    ok "审计只多记 $DELTA 条 RATE_LIMITED（未放大）"
else
    bad "审计条数异常" "多记 $DELTA 条（期望 1–4）"
fi
assert_has "审计里有 RATE_LIMITED 标记" "$(tail -20 "$AUDIT" 2>/dev/null)" 'RATE_LIMITED'

echo
summary
