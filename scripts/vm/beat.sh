#!/usr/bin/env bash
# 立刻起一拍真回合：临时把节奏表加一个「几分钟后」的时间点，让调度器自己触发。
#
# 为什么这么做：
#   - 手动小钟有每日配额（默认 3 次），测几次就没了；
#   - 真等到下一个钟点又要几小时。
#   - 改表是**用户本来就能做的事**（控制台里就能改），不是作弊。
#
# 两个坑（都踩过）：
#   1. **时区**：VM 的系统时区是 UTC，时间点必须用 `date` 算，别用别的语言的 now()；
#   2. **调度器**：老版本只在启动时算「下一次」，改表要重启才生效。
#      2026-12-06 起改成每分钟重算，所以这里不再重启（要兼容老版本就加 `--restart`）。
set -uo pipefail
cd "$(dirname "$0")"
# shellcheck source=./lib.sh
. ./lib.sh

MINUTES="${BEAT_IN_MINUTES:-3}"
SETTINGS="$ROOT/settings.json"
WORLD_SETTINGS="$ROOT/worlds/$WORLD/settings.json"
BACKUP="/tmp/dsh-settings-backup.json"

login || exit 1
cp "$SETTINGS" "$BACKUP"

SLOT="$(date -d "+$MINUTES minutes" +%H:%M)"
echo "== 现在 $(date '+%H:%M:%S %Z')，目标 $SLOT（$MINUTES 分钟后）"

python3 - "$SETTINGS" "$SLOT" <<'PY'
import json, sys
path, slot = sys.argv[1], sys.argv[2]
data = json.load(open(path))
schedule = data.setdefault('schedule', {})
times = schedule.get('times') or ['08:00', '12:30', '19:00']
schedule['times'] = sorted(set(times + [slot]))
json.dump(data, open(path, 'w'), ensure_ascii=False, indent=2)
print('   times =', json.load(open(path))['schedule']['times'])
PY

restore() {
    cp "$BACKUP" "$SETTINGS" 2>/dev/null || true
    # runSlot 成功开拍时会把临时节奏同步进 <world>/settings.json 的 beatTimes；
    # 只还原根 settings 会留下 4 拍，下一轮二阶验收会误报「不是一天 3 拍」。
    python3 - "$BACKUP" "$WORLD_SETTINGS" <<'PY' 2>/dev/null || true
import json, sys
orig = json.load(open(sys.argv[1]))
path = sys.argv[2]
world = json.load(open(path))
times = (orig.get('schedule') or {}).get('times') or ['08:00', '12:30', '19:00']
world['beatTimes'] = sorted(times)
json.dump(world, open(path, 'w'), ensure_ascii=False, indent=2)
PY
    echo "== 已还原节奏表"
}
trap restore EXIT

echo "== 等它自己触发（最多 $((MINUTES + 6)) 分钟）"
DEADLINE=$((($(date +%s)) + (MINUTES + 6) * 60))
FIRED=0
while [ "$(date +%s)" -lt "$DEADLINE" ]; do
    sleep 10
    # 必须看到真的 openBeat（有 startedAt），不能只看 plannedBeats 里的时间点占位。
    if api "$VM_BASE/dsh-zawaluduo/roster?world=$WORLD" | python3 -c "
import json,sys
try: d=json.load(sys.stdin)
except Exception: sys.exit(1)
w=(d.get('worlds') or {}).get('$WORLD') or {}
sys.exit(0 if any(b.get('slotKey','').endswith('@$SLOT') and b.get('startedAt') for b in (w.get('beats') or [])) else 1)
"; then
        FIRED=1
        echo "   $(date +%H:%M:%S) 这一拍出现了"
        break
    fi
done
if [ "$FIRED" != 1 ]; then
    bad "这一拍没起起来" "看 $LOG 与 settings.json 的 schedule"
    summary
    exit 1
fi

echo "== 等它跑完"
while [ "$(date +%s)" -lt "$((DEADLINE + 600))" ]; do
    DONE="$(api "$VM_BASE/dsh-zawaluduo/roster?world=$WORLD" | python3 -c "
import json,sys
try: d=json.load(sys.stdin)
except Exception: sys.exit(0)
w=(d.get('worlds') or {}).get('$WORLD') or {}
for b in (w.get('beats') or []):
    entries=b.get('entries') or {}
    if b.get('slotKey','').endswith('@$SLOT') and b.get('endedAt') and entries:
        statuses={k:(v or {}).get('status') for k,v in entries.items()}
        # 只有 ran / dead-letter 才算真的尝试过模型；空 entries 或全是 skipped 不算付费回合跑成。
        if any(s in ('ran','dead-letter') for s in statuses.values()):
            print(json.dumps(statuses, ensure_ascii=False))
            break
" 2>/dev/null)"
    if [ -n "$DONE" ]; then
        echo "   跑完：$DONE"
        break
    fi
    sleep 10
done
if [ -z "$DONE" ]; then
    bad "这一拍真正跑完至少一位居民" "没有 ran/dead-letter 的 entries；看 roster 的 beats 与 DSH 日志"
    summary
    exit 1
fi

echo
echo "== 这一拍的结果"
api "$VM_BASE/dsh-zawaluduo/roster?world=$WORLD" | python3 -c "
import json,sys
d=json.load(sys.stdin); w=(d.get('worlds') or {}).get('$WORLD') or {}
for b in (w.get('beats') or []):
    if b.get('slotKey','').endswith('@$SLOT'):
        for who, e in (b.get('entries') or {}).items():
            print('   {0}: {1} attempts={2} ap={3}'.format(who, (e or {}).get('status'), (e or {}).get('attempts'), (e or {}).get('ap')))
"

echo
echo "== 新摘要"
for f in $(ls -1t "$ROOT"/worlds/"$WORLD"/homes/*/turns/*.md 2>/dev/null | head -2); do
    echo "--- $f"
    cat "$f"
done

echo
echo "== 她的原话（speech/ 最新几条）"
find "$ROOT/worlds/$WORLD/homes" -path '*/speech/*.jsonl' 2>/dev/null | head -2 | while read -r f; do
    echo "--- $f"
    tail -2 "$f"
done
