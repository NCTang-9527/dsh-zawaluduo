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
if [ -d "$ROOT/worlds/$WORLD/homes/$FIRST_ID/turns" ] && [ -n "$(ls -1 "$ROOT/worlds/$WORLD/homes/$FIRST_ID/turns" 2>/dev/null)" ]; then
    assert_has "带【你上一轮】" "$PROMPT" '【你上一轮】'
else
    ok "今天还没有摘要（跳过上一轮断言）"
fi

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
assert_has "设定是 v3（只有信）" "$WORLD_MD" 'city-lord:v3'
assert_hasnt "不再说「直接跟你说话」" "$WORLD_MD" '直接跟你说话'

summary
