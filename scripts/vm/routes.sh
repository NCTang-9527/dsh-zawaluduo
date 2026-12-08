#!/usr/bin/env bash
# 路由探针：把每个**只读**的 HTTP 路由都打一遍，看有没有 500。
#
# 为什么要有它：2026-12-07 的路径重构把变量名写错（`world` 该是 `targetWorld`），
# 本地单测全绿、推到 VM 重启后冒烟立刻 500；而冒烟只打四层接口，`/prompt`、`/persona`
# 这些只被控制台点到的路由根本没人碰。这一节补的就是这个洞。
#
# 只读：不建角色、不发说说、不起回合、不改配置。会花钱或改世界的路由一律不碰
# （清单在 scripts/route-probe.mjs 的 NEVER_PROBE）。
set -uo pipefail
cd "$(dirname "$0")"
# shellcheck source=./lib.sh
. ./lib.sh

export PATH=/home/nctang/node/bin:$PATH
REPO="${REPO:-/home/nctang/dsh-zawaluduo}"
WORLD="${WORLD:-default}"
ROOT="${ROOT:-$HOME/.dsh/zawaluduo}"
TOKEN_FILE=/tmp/dsh-route-cookie.txt
BODY_FILE=/tmp/dsh-route-body.json

echo "== 登录"
COOKIE="$(login_cookie)" || exit 1

echo
echo "== 0. 静态对账（每个路由要么被探针覆盖、要么列在「千万别打」里）"
if (cd "$REPO" && node scripts/route-probe.mjs); then
    ok "路由清单与探针一致"
else
    bad "路由清单与探针不一致（见上）"
fi

echo
echo "== 1. 只读路由逐条打（任何 500 或 is not defined 都算失败）"
FIRST_ID="$(find "$ROOT/worlds/$WORLD/homes" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' 2>/dev/null | sort | head -1)"
if [ -z "$FIRST_ID" ]; then
    bad "世界里没有居民，探针需要至少一个"
fi

# 「方法 + URL」清单：由 route-probe --list 生成，这里只管打
ROUTES_TXT=/tmp/dsh-route-list.txt
(cd "$REPO" && node scripts/route-probe.mjs --list --world "$WORLD" --agent "$FIRST_ID") >"$ROUTES_TXT"
PROBED=0
while IFS=' ' read -r METHOD TARGET; do
    [ -n "${TARGET:-}" ] || continue
    CODE="$(curl -s -o "$BODY_FILE" -w '%{http_code}' -b "$COOKIE" -X "$METHOD" "$VM_BASE$TARGET")"
    PROBED=$((PROBED + 1))
    # 只看「路由本身炸没炸」：HTTP 5xx 或响应体里冒出未捕获的 ReferenceError。
    # 注意别用裸 grep 'is not defined'：`session-health` 会把每个居民的原因写进 body
    # （例如未绑定会话时 reason 里就带着依赖名），那是数据不是崩溃。
    if grep -qE '"message":"[^"]*is not defined|ReferenceError' "$BODY_FILE" 2>/dev/null; then
        bad "$METHOD $TARGET  HTTP $CODE（响应里有未定义引用）" "$(head -c 160 "$BODY_FILE" | tr '\n' ' ')"
    elif [ "$CODE" -ge 500 ]; then
        bad "$METHOD $TARGET  HTTP $CODE" "$(head -c 160 "$BODY_FILE" | tr '\n' ' ')"
    else
        ok "$METHOD $TARGET  HTTP $CODE"
    fi
done <"$ROUTES_TXT"
if [ "$PROBED" -gt 0 ]; then ok "实际探测 $PROBED 条"; else bad "一条都没探到（--list 没输出？）"; fi

echo
echo "== 2. 重点复核：只被控制台点到的路由（这次踩的就是它）"
for PATH_Q in \
    "/prompt?world=$WORLD&agent=$FIRST_ID" \
    "/persona?world=$WORLD&agent=$FIRST_ID" \
    "/agent?world=$WORLD&agent=$FIRST_ID" \
    "/session-health?world=$WORLD" \
    "/album?world=$WORLD&scope=agent&agent=$FIRST_ID"; do
    CODE="$(curl -s -o "$BODY_FILE" -w '%{http_code}' -b "$COOKIE" "$VM_BASE/dsh-zawaluduo$PATH_Q")"
    if [ "$CODE" -ge 500 ]; then
        bad "$PATH_Q HTTP $CODE" "$(head -c 160 "$BODY_FILE" | tr '\n' ' ')"
    elif grep -qE '"message":"[^"]*is not defined|ReferenceError' "$BODY_FILE" 2>/dev/null; then
        bad "$PATH_Q 有未捕获的未定义引用" "$(head -c 160 "$BODY_FILE" | tr '\n' ' ')"
    else
        ok "$PATH_Q 响应正常（HTTP $CODE）"
    fi
done

summary