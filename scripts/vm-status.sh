#!/usr/bin/env bash
# 看一眼世界现在什么样：回合文件、世界动作计数、花费。
set -uo pipefail
ROOT="${HOME}/.dsh/zawaluduo"
DAY="$(date +%F)"

echo "== 回合文件 =="
for f in "$ROOT"/worlds/default/turns/*.json; do
  [ -e "$f" ] || { echo "(没有回合文件)"; break; }
  echo "--- $(basename "$f") ---"
  cat "$f"
  echo
done

echo "== 今天的世界动作计数 =="
if [ -f "$ROOT/audit/$DAY.jsonl" ]; then
  grep -o '"action":"world:[a-z]*"' "$ROOT/audit/$DAY.jsonl" | sort | uniq -c
else
  echo "(今天还没有审计文件)"
fi

echo "== 花费 =="
cat "$ROOT/data/spend.json" 2>/dev/null || echo "(没有花费记录)"
