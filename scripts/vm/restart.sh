#!/usr/bin/env bash
# 重启 DSH + 世界服务（网关/窗户/朋友圈）。
#
# 为什么不能 `pkill -f 'dsh zawaluduo'`：那条命令自己的命令行里就含这个字符串，
# 它会匹配到自己所在的 shell，把自己杀掉——结果是「DSH 停了、没起来、ssh 也不回话」。
# `pgrep -x dsh` 看不到 detached 子进程，所以按端口杀最可靠。
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=./lib.sh
. ./lib.sh

HOST="${DSH_HOST:-192.168.116.129}"
PORT="${DSH_PORT:-5617}"
export PATH=/home/nctang/node/bin:$PATH

echo "== 重启 DSH（绑 $HOST:$PORT）"
fuser -k "$PORT/tcp" 2>/dev/null || true
sleep 2
cd /home/nctang
setsid nohup dsh zawaluduo --host "$HOST" --port "$PORT" --no-open >"$LOG" 2>&1 </dev/null &
# 等它真的能应答，而不是死等固定秒数
for _ in $(seq 1 24); do
    sleep 2
    if dsh_up; then break; fi
done
if ! dsh_up; then
    echo "DSH 没起来，看 $LOG：" >&2
    tail -20 "$LOG" >&2
    exit 1
fi
echo "   DSH 已应答"

echo "== 重启世界服务"
cd /home/nctang/dsh-zawaluduo
login
api_post /world-stop '{"world":"'"$WORLD"'"}' >/dev/null
sleep 2
START="$(api_post /world-start '{"world":"'"$WORLD"'"}')"
printf '%s' "$START" >/tmp/dsh-world-start.json
python3 - <<'PY' || echo "   （world-start 返回异常，见 /tmp/dsh-world-start.json）"
import json
d = json.load(open('/tmp/dsh-world-start.json'))
for s in d.get('services') or []:
    print('   {0}: {1} （{2}:{3}）'.format(s.get('name'), s.get('status'), s.get('host'), s.get('port')))
PY

echo "== 端口检查"
ss -ltn 2>/dev/null | grep -e 5617 -e 8787 -e 8080 -e 8790 || true
