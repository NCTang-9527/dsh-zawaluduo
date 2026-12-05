#!/usr/bin/env bash
# 验证「用户额外回合」：说一句话，确认她没拿到行动值、也没能改世界。
# 用法：bash scripts/vm-test-userturn.sh [agent]
set -euo pipefail

BASE="${1:-http://192.168.116.129:5617}"
AGENT="${2:-jingjing}"
ROOT="${HOME}/.dsh/zawaluduo"
WORLD="default"
CK="$(mktemp)"
TURNFILE="${ROOT}/worlds/${WORLD}/turns/${AGENT}.json"

TOKEN="$(grep -o 'token=[A-Za-z0-9_-]*' "${HOME}/logs/dsh-web.log" | tail -1 | cut -d= -f2)"
curl -s -o /dev/null -c "$CK" "${BASE}/?token=${TOKEN}"

echo "== 说之前 =="
BEFORE_PLACE=$(curl -s -b "$CK" "${BASE}/dsh-zawaluduo/agent-world?world=${WORLD}&agent=${AGENT}" | tr ',' '\n' | grep -o '"name":"[^"]*"' | head -1)
echo "位置: ${BEFORE_PLACE}"
echo "回合文件: $(cat "$TURNFILE" 2>/dev/null | tr -d '\n' | head -c 200)"

echo
echo "== 说一句 =="
curl -s -b "$CK" -X POST -H 'content-type: application/json' \
  -d "{\"world\":\"${WORLD}\",\"agent\":\"${AGENT}\",\"text\":\"你能去粮店帮我买袋米吗？\"}" \
  "${BASE}/dsh-zawaluduo/agent-say"
echo

# 给她一点时间真的跑完这一轮
sleep 45

echo
echo "== 说之后 =="
AFTER=$(curl -s -b "$CK" "${BASE}/dsh-zawaluduo/agent-world?world=${WORLD}&agent=${AGENT}")
echo "$AFTER"
echo
echo "回合文件: $(cat "$TURNFILE" 2>/dev/null | tr -d '\n' | head -c 300)"

echo
echo "== 世界动作审计（本轮有没有 go/buy/talk/letter）=="
tail -40 "${ROOT}/audit/$(date +%F).jsonl" 2>/dev/null | grep -o '"action":"world:[a-z]*"' | sort | uniq -c || echo "(今天没有审计)"

rm -f "$CK"
