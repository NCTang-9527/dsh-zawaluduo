#!/usr/bin/env bash
# 验收检查：把「该对的都得对」一次性跑完，失败就非零退出。
#
# 覆盖的是这几天真踩过的点：时间/雾、提示词分层（上一轮/关系/按人过滤）、名册、检查点、
# 会话健康、承诺接口、摘要与 speech 落盘。
set -uo pipefail
cd "$(dirname "$0")"
# shellcheck source=./lib.sh
. ./lib.sh

echo "== 登录"
login || exit 1

echo
echo "== 0. 服务与花费"
assert_file "世界根目录存在" "$ROOT/worlds/$WORLD/world.json"
ports_open && ok "端口 5617 / 8787 都在" || bad "端口不齐" "$(ss -ltn 2>/dev/null | tr '\n' ' ')"
SPEND="$(tail -3 "$ROOT/data/spend.json" 2>/dev/null | tr -d '\n ')"
printf '   今日花费：%s\n' "$SPEND"

echo
echo "== 1. /time（时间与雾）"
TIME_JSON="$(api "$VM_BASE/dsh-zawaluduo/time?world=$WORLD")"
FIRST_ID="$(printf '%s' "$TIME_JSON" | jget "d['agents'][0]['agent']")"
assert_has "有人被列出来" "$TIME_JSON" '"agent"'
assert_has "有墙钟" "$TIME_JSON" '墙钟：'
assert_has "有世界历" "$TIME_JSON" '世界：第'
assert_has "有两类间隔之一" "$TIME_JSON" '上一次'
KIND="$(printf '%s' "$TIME_JSON" | jget "d['agents'][0]['kind']")"
case "$KIND" in first | normal | skipped | fog) ok "间隔类型合法（$KIND）" ;; *) bad "间隔类型异常" "$KIND" ;; esac

echo
echo "== 2. 行动钟提示词（分层）"
PROMPT_JSON="$(api "$VM_BASE/dsh-zawaluduo/prompt/turn?world=$WORLD&agent=$FIRST_ID&slot=08:00")"
PROMPT="$(printf '%s' "$PROMPT_JSON" | jget "d['text']")"
assert_has "带【时间】" "$PROMPT" '【时间】'
assert_has "带资源行" "$PROMPT" '你现在：米'
assert_has "带世界历" "$PROMPT" '世界：第'
assert_hasnt "不泄漏世界档案（- 行动：…）" "$PROMPT" '- 行动：'
assert_hasnt "不泄漏世界档案（- 走动：…）" "$PROMPT" '- 走动：'
# 「上一轮」只带**今天**的摘要（T4.1：摘要不跨天，跨天靠检查点）。
# 以前这里只看 turns/ 目录非空，于是昨天跑过、今天还没跑时，会误报「缺【你上一轮】」。
# 「上一轮」只带**今天**的摘要（T4.1：摘要不跨天，跨天靠检查点）。
# 这里用世界自己的时区（宿主的本地日），不用 VM 的 `date`：VM 跑 UTC，她要的是本地日，
# 两者在凌晨会差一天——那正是这个断言最容易误报的时候。
# 注意：中文正则里的全角反斜杠 `：` 在某些 ICU/Python 组合下会被当成转义符
# （12-07 踩过：`re.error: unbalanced parenthesis`），所以这里用 `split` 取日期，不用正则。
WORLD_TODAY="$(printf '%s' "$TIME_JSON" | python3 -c "
import json, sys
d = json.load(sys.stdin)
text = ((d.get('agents') or [{}])[0]).get('text') or ''
day = ''
for line in text.split('\n'):
    if line.startswith('墙钟：'):
        day = line.split('：', 1)[1].split(' ')[0]
        break
print(day)
" 2>/dev/null | tr -d '\r\n ')"
if [ -z "$WORLD_TODAY" ]; then
    WORLD_TODAY="$(date +%F)"
    ok "拿不到墙钟日期，退回 VM 的今天是 $WORLD_TODAY"
else
    ok "世界的今天是 $WORLD_TODAY"
fi
if [ -d "$ROOT/worlds/$WORLD/homes/$FIRST_ID/turns" ] \
    && ls "$ROOT/worlds/$WORLD/homes/$FIRST_ID/turns/$WORLD_TODAY-"*.md >/dev/null 2>&1; then
    # 带上「上一轮」并不是她一定看得见：`previousTurnBlock` 用的是**宿主**的本地日，
    # 而 VM 跑 UTC；世界的今天与宿主的今天在凌晨会差一天。所以这里分两种情况：
    #   - 宿主今天也有摘要 → 必须带上；
    #   - 世界的今天有、宿主今天没有 → 断言「两边日期不一致」，并说明这是跨时区的预期行为。
    HOST_TODAY="$(date +%F)"
    if ls "$ROOT/worlds/$WORLD/homes/$FIRST_ID/turns/$HOST_TODAY-"*.md >/dev/null 2>&1; then
        # T4.1 会故意过滤「这一轮你没做什么」的空回合摘要；付费拍里居民可能整轮 wait/end。
        # 只有今天至少有一份非空摘要时才应该要求提示词带【你上一轮】。
        INJECTABLE=0
        for SUMMARY_FILE in "$ROOT/worlds/$WORLD/homes/$FIRST_ID/turns/$HOST_TODAY-"*.md; do
            if [ -f "$SUMMARY_FILE" ] && ! sed -n '2p' "$SUMMARY_FILE" | grep -q '^这一轮你没做什么'; then
                INJECTABLE=1
                break
            fi
        done
        if [ "$INJECTABLE" = "1" ]; then
            assert_has "带【你上一轮】" "$PROMPT" '【你上一轮】'
        else
            ok "今天只有空回合摘要（这一轮你没做什么），T4.1 不注入；跳过得带上【你上一轮】的断言"
        fi
    else
        ok "世界今天（$WORLD_TODAY）有摘要，但宿主今天（$HOST_TODAY）没有：跨时区预期，跳过得带上【你上一轮】的断言"
    fi
else
    ok "今天（$WORLD_TODAY）还没有摘要（跳过上一轮断言）"
fi

echo
echo "== 2.1 路由不炸（T11.5 的教训：只被控制台点到的接口也要有断言）"
# 只看「路由本身炸没炸」：HTTP 5xx，或响应体里冒出**未捕获**的 ReferenceError。
# 别用裸的 'is not defined' 断言：`session-health` 会把每个居民的原因写进 body
# （未绑定会话时 reason 里就带着依赖名），那是数据不是崩溃。
for PATH_Q in \
    "/prompt?world=$WORLD&agent=$FIRST_ID" \
    "/persona?world=$WORLD&agent=$FIRST_ID" \
    "/agent?world=$WORLD&agent=$FIRST_ID" \
    "/session-health?world=$WORLD" \
    "/album?world=$WORLD&scope=agent&agent=$FIRST_ID" \
    "/prompt/turn?world=$WORLD&agent=$FIRST_ID&slot=08:00"; do
    ROUTE_OUT=/tmp/dsh-route-check.json
    ROUTE_CODE="$(api -o "$ROUTE_OUT" -w '%{http_code}' "$VM_BASE/dsh-zawaluduo$PATH_Q")"
    if [ "$ROUTE_CODE" -ge 500 ]; then
        bad "$PATH_Q HTTP $ROUTE_CODE" "$(head -c 160 "$ROUTE_OUT" | tr '\n' ' ')"
    elif grep -qE '"message":"[^"]*is not defined|ReferenceError' "$ROUTE_OUT" 2>/dev/null; then
        bad "$PATH_Q 有未捕获的未定义引用" "$(head -c 160 "$ROUTE_OUT" | tr '\n' ' ')"
    else
        ok "$PATH_Q 响应正常（HTTP $ROUTE_CODE）"
    fi
done

echo
echo "== 3. 名册"
ROSTER_JSON="$(api "$VM_BASE/dsh-zawaluduo/roster?world=$WORLD")"
assert_has "有名册" "$ROSTER_JSON" '"day"'
assert_has "有行动拍计数" "$ROSTER_JSON" '"actionBeats"'

echo
echo "== 4. 检查点"
CK_JSON="$(api "$VM_BASE/dsh-zawaluduo/checkpoint?world=$WORLD")"
assert_has "有检查点接口响应" "$CK_JSON" '"days"'
DAYS="$(printf '%s' "$CK_JSON" | jget "len(d.get('days') or [])")"
printf '   检查点天数：%s\n' "$DAYS"

echo
echo "== 5. 会话健康"
HEALTH_JSON="$(api "$VM_BASE/dsh-zawaluduo/session-health?world=$WORLD")"
assert_has "有健康报告" "$HEALTH_JSON" '"agents"'
BAD_HEALTH="$(printf '%s' "$HEALTH_JSON" | jget "[a['health'] for a in d['agents'] if a.get('health')!='ok']")"
assert_eq "所有居民会话健康" "$BAD_HEALTH" '[]'

echo
echo "== 6. 承诺接口（网关 /v1/promise，只读）"
PROMISE="$(gateway_post "$FIRST_ID" /v1/promise '{"action":"list"}')"
assert_has "list 可用" "$PROMISE" '"ok"'
assert_has "返回 items" "$PROMISE" 'items'
BAD_ADD="$(gateway_post "$FIRST_ID" /v1/promise '{"action":"add","to":"nobody-here","what":"x"}')"
assert_has "拒绝不存在的人" "$BAD_ADD" 'NO_SUCH_AGENT'
# 坏日期要拿「另一个真实的居民」当目标——拿自己当目标会先撞上 SELF_PROMISE
SECOND_ID="$(printf '%s' "$TIME_JSON" | jget "d['agents'][1]['agent'] if len(d['agents'])>1 else None")"
if [ "$SECOND_ID" != "None" ] && [ -n "$SECOND_ID" ]; then
    BAD_DUE="$(gateway_post "$FIRST_ID" /v1/promise '{"action":"add","to":"'"$SECOND_ID"'","what":"x","due":"明天"}')"
    assert_has "拒绝坏日期" "$BAD_DUE" 'BAD_DUE'
    SELF="$(gateway_post "$FIRST_ID" /v1/promise '{"action":"add","to":"'"$FIRST_ID"'","what":"x"}')"
    assert_has "拒绝对自己承诺" "$SELF" 'SELF_PROMISE'
else
    ok "只有一个居民，跳过承诺目标相关断言"
fi

echo
echo "== 7. 落盘检查"
find "$ROOT/worlds/$WORLD/homes" -path '*/turns/*.md' -print -quit 2>/dev/null | grep -q . \
    && ok "有回合摘要文件" || ok "还没有回合摘要（第一次跑之前正常）"
find "$ROOT/worlds/$WORLD/homes" -path '*/speech/*.jsonl' -print -quit 2>/dev/null | grep -q . \
    && ok "有说话留底（speech/）" || ok "还没有 speech（她还没开口）"

echo
echo "== 8. 世界设定版本"
WORLD_MD="$(cat "$ROOT/worlds/$WORLD/shared/world.md" 2>/dev/null)"
assert_has "城主设定已写入" "$WORLD_MD" 'zawaluduo:city-lord:begin'
assert_has "设定是 v4（送信只是说法）" "$WORLD_MD" 'city-lord:v4'
assert_has "v4 措辞：不用写成书信格式" "$WORLD_MD" '不用写成书信格式'
assert_hasnt "不再说「直接跟你说话」" "$WORLD_MD" '直接跟你说话'

echo
echo "== 9. T4 尾声（时段 / 承诺注入 / 偶遇）"
# 9.1 时段：诊断接口和行动钟提示词都该有「此刻：…」
assert_has "/time 有时段行" "$TIME_JSON" '此刻：'
assert_has "行动钟提示词有时段行" "$PROMPT" '此刻：'
# 9.2 旧的三条承诺注入作废；每日提示只在当天第一拍出现，所以「没有」也是对的
assert_hasnt "不再每轮注入承诺清单" "$PROMPT" '【你答应了什么】'
# 9.3 偶遇事件：有就核形状，没有就说「还没遇到」（正常）
EVENTS_FILE="$ROOT/worlds/$WORLD/events.jsonl"
ENC_STATE="$(python3 - "$EVENTS_FILE" <<'PY'
import json, sys
try:
    rows = [json.loads(line) for line in open(sys.argv[1], encoding='utf-8') if line.strip()]
except Exception:
    print('missing')
    raise SystemExit
enc = [row for row in rows if row.get('kind') == 'encounter']
if not enc:
    print('missing')
elif all(row.get('a') and row.get('b') and row.get('place') for row in enc):
    print('ok')
else:
    print('bad')
PY
)"
case "$ENC_STATE" in
    ok) ok "偶遇事件带 a/b/place" ;;
    missing) ok "还没有偶遇（正常：两人没在同一拍先后到场）" ;;
    *) bad "偶遇事件缺字段" "$ENC_STATE" ;;
esac
# 9.4 检查点：新字段有就核，旧检查点不该因为少字段而报错
CK_DAY="$(printf '%s' "$CK_JSON" | jget "d['days'][0] if d.get('days') else None")"
if [ "$CK_DAY" != "None" ] && [ -n "$CK_DAY" ]; then
    if grep -q '"encounters"' "$ROOT/worlds/$WORLD/checkpoints/$CK_DAY.json" 2>/dev/null; then
        ok "检查点带 encounters 字段"
    else
        ok "检查点无 encounters（旧检查点，兼容）"
    fi
else
    ok "还没有检查点（第一次日结之前正常）"
fi
# 9.5 每日提示：记过 hintDay 就核形状，没记过说明还没跑过回合或当天已提示
HINT_JSON="$ROOT/worlds/$WORLD/homes/$FIRST_ID/commitments.json"
if [ -f "$HINT_JSON" ] && grep -q '"hintDay"' "$HINT_JSON" 2>/dev/null; then
    HINT_DAY="$(python3 - "$HINT_JSON" <<'PY'
import json, sys
try:
    print(json.load(open(sys.argv[1], encoding='utf-8')).get('hintDay') or '')
except Exception:
    print('')
PY
)"
    case "$HINT_DAY" in
        [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ok "每日提示记了 hintDay（$HINT_DAY）" ;;
        *) bad "hintDay 形状不对" "$HINT_DAY" ;;
    esac
else
    ok "还没有每日提示记录（commitments 不存在或没提示过）"
fi

echo
echo "== T59 网关未起时建角色（--expect-gateway-down）"
REPO="${REPO:-$(cd ../.. && pwd)}"
STOP_JSON="$(api_post /service-stop '{"world":"'"$WORLD"'","id":"gateway"}')"
STOP_OK="$(printf '%s' "$STOP_JSON" | jget "'yes' if d.get('ok') else 'no'")"
if [ "$STOP_OK" = "yes" ]; then
    ok "已停网关（service-stop）"
else
    bad "停网关失败（--expect-gateway-down 前提）" "$(printf '%s' "$STOP_JSON" | head -c 200)"
fi
GATEWAY_DOWN="no"
for _ in $(seq 1 20); do
    if ! curl -s -o /dev/null --max-time 2 "$GATEWAY/v1/me"; then GATEWAY_DOWN="yes"; break; fi
    sleep 0.5
done
if [ "$GATEWAY_DOWN" = "yes" ]; then
    ok "网关端口已不可达"
else
    bad "网关仍可达，负例前提不成立" "$GATEWAY"
fi
# 负例：停网关 → 临时建探针角色 → 断言 woke:false + wakeError:GATEWAY_DOWN → 清理。
SMOKE_NEG="$(cd "$REPO" && node scripts/smoke-test.mjs --root "$ROOT" --world "$WORLD" --base "$VM_BASE" --expect-gateway-down 2>&1)"
NEG_RC=$?
printf '%s\n' "$SMOKE_NEG" | tail -16
if [ "$NEG_RC" -eq 0 ]; then
    ok "冒烟负例通过（不唤醒 + GATEWAY_DOWN + 清理临时角色）"
else
    bad "冒烟负例 --expect-gateway-down 失败" "exit=$NEG_RC"
fi

# 无论负例断言如何都把网关拉回来，后面的路由/安全步骤还要靠它。
START_JSON="$(api_post /service-start '{"world":"'"$WORLD"'","id":"gateway"}')"
START_OK="$(printf '%s' "$START_JSON" | jget "'yes' if d.get('ok') else 'no'")"
if [ "$START_OK" = "yes" ]; then
    ok "已重新拉起网关（service-start）"
else
    bad "重启网关失败" "$(printf '%s' "$START_JSON" | head -c 200)"
fi
GATEWAY_UP="no"
for _ in $(seq 1 20); do
    CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "$GATEWAY/v1/me" 2>/dev/null || true)"
    case "$CODE" in 200 | 401) GATEWAY_UP="yes"; break ;; esac
    sleep 0.5
done
if [ "$GATEWAY_UP" = "yes" ]; then
    ok "网关端口恢复监听"
else
    bad "网关未恢复监听" "$GATEWAY"
fi
# 正例也留在 check.sh：恢复网关后普通冒烟必须照常全过（只读、不建角色）。
SMOKE_POS="$(cd "$REPO" && node scripts/smoke-test.mjs --root "$ROOT" --world "$WORLD" --base "$VM_BASE" 2>&1)"
POS_RC=$?
printf '%s\n' "$SMOKE_POS" | tail -6
if [ "$POS_RC" -eq 0 ]; then
    ok "恢复网关后普通冒烟通过"
else
    bad "恢复网关后普通冒烟失败" "exit=$POS_RC"
fi

summary
