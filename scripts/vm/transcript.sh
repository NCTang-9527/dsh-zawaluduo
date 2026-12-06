#!/usr/bin/env bash
# 读她的原话：会话记录是 zstd 压缩的 jsonl，解出来挑 assistant/message。
#
# 为什么要有这个：以前验「她到底回了什么」只能靠猜——API 只返回 ok，
# 回复在会话里。2026-12-06 发现 `~/.dsh/sessions/<工作区>/<会话>/session.v4.jsonl.zstd`
# 用 `zstd -dc` 就能读，从那以后验收才看得到原话。
#
# 用法：bash transcript.sh [agent] [条数]
set -uo pipefail
cd "$(dirname "$0")"
# shellcheck source=./lib.sh
. ./lib.sh

AGENT="${1:-}"
LIMIT="${2:-3}"

if [ -z "$AGENT" ]; then
    for d in "$ROOT"/worlds/"$WORLD"/homes/*/; do
        [ -d "$d" ] || continue
        AGENT="$(basename "$d")"
        break
    done
fi

AGENT_JSON="$ROOT/worlds/$WORLD/homes/$AGENT/agent.json"
if [ ! -f "$AGENT_JSON" ]; then
    echo "没有这个居民：$AGENT" >&2
    exit 1
fi
SID="$(python3 -c "import json;print(json.load(open('$AGENT_JSON')).get('sessionId',''))")"
if [ -z "$SID" ]; then
    echo "$AGENT 还没有会话" >&2
    exit 1
fi

FILE="$(find "$HOME/.dsh/sessions" -name 'session.v4.jsonl.zstd' -path "*$SID*" 2>/dev/null | head -1)"
if [ -z "$FILE" ]; then
    echo "找不到会话文件（$SID）" >&2
    exit 1
fi

echo "== $AGENT 的会话 $SID"
zstd -dc "$FILE" 2>/dev/null | python3 -c "
import sys, json
texts = []
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        rec = json.loads(line)
    except Exception:
        continue
    if rec.get('type') != 'assistant/message':
        continue
    msg = (rec.get('data') or {}).get('message') or {}
    for part in msg.get('content') or []:
        if part.get('type') == 'text' and part.get('text'):
            texts.append(part['text'])
for t in texts[-$LIMIT:]:
    print('---')
    print(t)
"
