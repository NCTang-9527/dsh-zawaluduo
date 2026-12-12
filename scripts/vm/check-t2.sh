#!/usr/bin/env bash
# 二阶验收（T15–T22 / T28–T31）：经济水龙头、通道、记忆地基、故障登记。
#
# 为什么单独一个脚本：`check.sh` 是**一阶**的验收清单（41 项），它保证「没退化」，
# 但不认识二阶新加的东西。二阶每加一条规则，就必须有一条断言能在 VM 上跑出来，
# 否则「本地单测绿 + VM 全过」只说明没弄坏旧的，不说明新的能用。
#
# 全部只读或可回滚：不真起拍、不花钱、不改世界内容。
set -uo pipefail
cd "$(dirname "$0")"
# shellcheck source=./lib.sh
. ./lib.sh

echo '== 登录'
login || exit 1
echo

echo '== 1. 经济参数（T16）：economy 段是唯一真相'
ECON="$(api "$VM_BASE/dsh-zawaluduo/economy?world=$WORLD")"
assert_eq '8 个经济字段齐了' \
    "$(printf '%s' "$ECON" | jget 'len([k for k in ("allowance","ricePrice","stampPrice","rentPerDay","mealsPerTurn","ap","riceStock","stampStock") if k in d])')" '8'
assert_has '带结余预览' "$ECON" '按当前设置'
assert_has '预览含「一天 3 拍」' "$ECON" '一天 3 拍'
assert_eq '零花是 50（一阶是 10，10 元不够吃饭）' \
    "$(printf '%s' "$ECON" | jget 'd["allowance"]')" '50'
# 不带 world 必须是 400 而不是 500：控制台那边只会静默 catch，500 看起来像「卡片打不开」
assert_eq '/economy 不带 world 回 400（不是 500）' \
    "$(api -o /dev/null -w '%{http_code}' "$VM_BASE/dsh-zawaluduo/economy")" '400'
assert_has '带城主钱包' "$ECON" '"city"'
assert_has '带对账结果' "$ECON" '"reconcile"'

echo
echo '== 2. 老世界迁移：扁平键摊平成 economy，且不留两套口径'
SETTINGS="$ROOT/worlds/$WORLD/settings.json"
assert_file 'settings.json 存在' "$SETTINGS"
assert_eq '有 economy 段' \
    "$(jget '"yes" if isinstance(d.get("economy"), dict) else "no"' <"$SETTINGS")" 'yes'
assert_eq '没有遗留的扁平 allowance' \
    "$(jget '"flat" if "allowance" in d else "clean"' <"$SETTINGS")" 'clean'
assert_eq 'mealsPerTurn 已接管（老的 mealsPerDay 不在了）' \
    "$(jget '"old" if "mealsPerDay" in d else "new"' <"$SETTINGS")" 'new'
assert_eq 'beatTimes 这类非经济键原样保留' \
    "$(jget '"kept" if isinstance(d.get("beatTimes"), list) else "lost"' <"$SETTINGS")" 'kept'

echo
echo '== 3. 城主钱包（T17）：只收不发，balance 恒等于账本合计'
CITY="$ROOT/worlds/$WORLD/city.json"
if [ -e "$CITY" ]; then
    ok 'city.json 已建'
    assert_eq '对账通过（balance === Σ ledger[to=city]）' \
        "$(printf '%s' "$ECON" | jget '"ok" if d["reconcile"]["ok"] else "drift %s" % d["reconcile"]["drift"]')" 'ok'
else
    bad 'city.json 还没建' 'GET /economy 应该顺手建出来（T17 迁移）'
fi

echo
echo '== 4. /health 扩成 faults 列表（T31）'
HEALTH="$(api "$VM_BASE/dsh-zawaluduo/health")"
assert_has '有 faults 数组' "$HEALTH" '"faults"'
assert_has '有 ok 字段' "$HEALTH" '"ok"'
assert_has '旧字段 toolIsolation 保留（老调用方不会断）' "$HEALTH" '"toolIsolation"'
assert_eq '故障数可解析' \
    "$(printf '%s' "$HEALTH" | jget 'len(d["faults"]) >= 0 and "yes" or "no"')" 'yes'
FAULTS="$(printf '%s' "$HEALTH" | jget 'len(d["faults"])')"
if [ "$FAULTS" = "0" ]; then
    ok '当前没有故障'
else
    bad '当前有故障' "$(printf '%s' "$HEALTH" | jget '", ".join(f["key"] for f in d["faults"])')"
fi

echo
echo '== 5. 记忆设置（T31）：六项都在'
MEM="$(api "$VM_BASE/dsh-zawaluduo/settings/memory")"
for key in enabled turns windowHours injectOn keepDays scope; do
    assert_has "有 $key" "$MEM" "\"$key\""
done
assert_has '带「改完下一次注入生效」说明' "$MEM" '下一次注入生效'

echo
echo '== 6. 记忆检索（T30）：网关两条读路由可用，坏 ref 不崩'
FIND="$(curl -s -H "Authorization: Bearer $(agent_token jingjing)" "$GATEWAY/v1/memory/find?kind=chat&query=&limit=5")"
assert_has 'find 返回 ok' "$FIND" '"ok":true'
assert_has 'find 带 items' "$FIND" '"items"'
assert_has 'find 带区间' "$FIND" '"from"'
BAD_REF_CODE="$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $(agent_token jingjing)" "$GATEWAY/v1/memory/read?ref=__probe_bad_ref")"
assert_eq '坏 ref 按 400 拒绝（不是 500）' "$BAD_REF_CODE" '400'
NO_AUTH_CODE="$(curl -s -o /dev/null -w '%{http_code}' "$GATEWAY/v1/memory/find?kind=chat")"
assert_eq '没 token 的 find 被拒（401）' "$NO_AUTH_CODE" '401'

echo
echo '== 7. 抄本（T28）：目录约定正确，且不误收非居民会话'
HOMES="$ROOT/worlds/$WORLD/homes"
if [ -d "$HOMES/jingjing/transcript" ]; then
    ok 'jingjing 有 transcript/ 目录'
    LINES="$(cat "$HOMES/jingjing/transcript"/*.jsonl 2>/dev/null | wc -l)"
    ok "抄本累计 $LINES 行"
    assert_eq '每条都有 role 与 via' \
        "$(cat "$HOMES/jingjing/transcript"/*.jsonl 2>/dev/null | python3 -c "
import json,sys
bad=0
for line in sys.stdin:
    line=line.strip()
    if not line: continue
    try: d=json.loads(line)
    except Exception: bad+=1; continue
    if not d.get('role') or not d.get('via'): bad+=1
print('clean' if bad==0 else '%d bad' % bad)
")" 'clean'
else
    ok '还没有抄本（今天还没醒过；起一拍之后才会有）'
fi

echo
echo '== 8. 通道（T20 / T22）：家目录 outbox 存在约定位置，世界级 outbox 不该被建出来'
if [ -d "$HOMES/jingjing/outbox" ]; then
    ok 'homes/jingjing/outbox/ 存在'
else
    ok '还没给城主递过话（outbox/ 还没建，符合预期）'
fi
if [ -e "$ROOT/worlds/$WORLD/outbox" ]; then
    bad '不该有世界级 outbox/' 'D-54 定的是只留家目录那一份'
else
    ok '没有世界级 outbox/（D-54）'
fi

echo
echo '== 9. 账本与进账来源（T17 / T18）'
LEDGER="$ROOT/worlds/$WORLD/ledger.jsonl"
if [ -e "$LEDGER" ]; then
    assert_eq '账本里出现的 to:city 种类合法（rent/buy/postage）' \
        "$(python3 - "$LEDGER" <<'PY'
import json,sys
kinds=set()
for line in open(sys.argv[1], encoding='utf-8'):
    line=line.strip()
    if not line: continue
    try: d=json.loads(line)
    except Exception: continue
    if d.get('to')=='city': kinds.add(d.get('kind'))
allowed={'rent','buy','postage'}
print('clean' if kinds <= allowed else 'bad:%s' % ','.join(sorted(kinds-allowed)))
PY
)" 'clean'
    assert_eq '每条 to:city 的账都带 amount' \
        "$(python3 - "$LEDGER" <<'PY'
import json,sys
bad=0
for line in open(sys.argv[1], encoding='utf-8'):
    line=line.strip()
    if not line: continue
    try: d=json.loads(line)
    except Exception: continue
    if d.get('to')=='city' and not isinstance(d.get('amount'), (int,float)): bad+=1
print('clean' if bad==0 else '%d bad' % bad)
PY
)" 'clean'
else
    ok '还没有账本（新世界）'
fi

echo
echo '== 10. 自留提醒（T27）：校验在网关就挡住，不落盘'
# 只打「会被拒」的两条：它们一行都不写，所以验收脚本仍然是只读的。
BAD_REMIND="$(gateway_post jingjing /v1/promise '{"action":"add","to":"me","what":"探针","due":"today"}')"
assert_has 'to=me 但没 remind → BAD_REMIND' "$BAD_REMIND" 'BAD_REMIND'
BAD_REMIND2="$(gateway_post jingjing /v1/promise '{"action":"add","to":"probeagent","what":"探针","remind":"next"}')"
assert_has '给别人承诺却带 remind → BAD_REMIND' "$BAD_REMIND2" 'BAD_REMIND'

echo
echo '== 11. 观察者与编年史（T32 / T33 / T34）'
WATCH="$(api "$VM_BASE/dsh-zawaluduo/watch?world=$WORLD")"
assert_has 'GET /watch 可用' "$WATCH" '"ok":true'
assert_eq '观察者会话已建（或明确说没建）' \
    "$(printf '%s' "$WATCH" | jget '"yes" if d.get("exists") else "no"')" 'yes'
assert_has '观察者花费单独记（不混进 usage.json）' "$WATCH" '"spend"'

CH="$(api "$VM_BASE/dsh-zawaluduo/chronicle?world=$WORLD")"
assert_has 'GET /chronicle 带 entries' "$CH" '"entries"'
assert_has 'GET /chronicle 带 lastDay（增量游标）' "$CH" '"lastDay"'
# 至少有一天写了带锚点的条目——锚点是升格与 ref 跳转的唯一定位方式
assert_eq '编年史条目带隐藏锚点' \
    "$(printf '%s' "$CH" | jget '"yes" if any(e.get("anchor") for e in d.get("entries") or []) else "no"')" 'yes'

CH_POST="$(api -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data-binary '{"x":1}' "$VM_BASE/dsh-zawaluduo/chronicle?world=$WORLD")"
assert_eq 'POST /chronicle 仍然 403（主人也不能改原文）' "$CH_POST" '403'

BAD_TOPIC="$(api -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
    --data-binary '{"day":"2026-01-01","anchor":"x","topic":"Bad Topic"}' \
    "$VM_BASE/dsh-zawaluduo/chronicle/promote?world=$WORLD")"
assert_eq '升格的 topic 形状被校验（400）' "$BAD_TOPIC" '400'

BAD_REF_CH="$(api -o /dev/null -w '%{http_code}' "$VM_BASE/dsh-zawaluduo/chronicle/ref?world=$WORLD&ref=__probe_bad_ref")"
assert_eq 'chronicle/ref 的坏 ref 按 400 拒绝（不是 500）' "$BAD_REF_CH" '400'

summary
