#!/usr/bin/env bash
# VM 侧公用库：登录、HTTP、断言、等待。
#
# 几条规矩，都是从踩过的坑里来的：
#   1. **JSON 一律写文件再 --data-binary**。内联 `-d '{"a":1}'` 会被两层 shell 吃掉引号，
#      网关收到空 body，于是「服务没重启」「接口 404」看起来像代码没生效（12-06 踩过两次）。
#   2. **杀进程用 `fuser -k 5617/tcp` 或 `pkill -x dsh`**。`pkill -f 'dsh zawaluduo'`
#      会匹配到自己所在的 shell，把自己杀掉。
#   3. **时间一律用 `date`**（VM 本地 = UTC），别用语言运行时的 now() 去猜时区。
set -uo pipefail

VM_BASE="${VM_BASE:-http://192.168.116.129:5617}"
GATEWAY="${GATEWAY:-http://127.0.0.1:8787}"
ROOT="${ROOT:-$HOME/.dsh/zawaluduo}"
WORLD="${WORLD:-default}"
LOG="${LOG:-$HOME/logs/dsh-web.log}"
JAR="${JAR:-/tmp/dsh-cookie.txt}"
BODY="${BODY:-/tmp/dsh-body.json}"

PASS=0
FAIL=0
FAILED=""

ok() { PASS=$((PASS + 1)); printf '  ✓ %s\n' "$1"; }
bad() {
    FAIL=$((FAIL + 1))
    FAILED="${FAILED}${FAILED:+, }$1"
    printf '  ✗ %s%s\n' "$1" "${2:+  —— $2}"
}
assert_has() { case "$2" in *"$3"*) ok "$1" ;; *) bad "$1" "缺「$3」" ;; esac; }
assert_hasnt() { case "$2" in *"$3"*) bad "$1" "不该出现「$3」" ;; *) ok "$1" ;; esac; }
assert_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "期望 [$3] 实际 [$2]"; fi }
assert_file() { if [ -e "$2" ]; then ok "$1"; else bad "$1" "没有 $2"; fi }

login() {
    local token
    token="$(grep -o 'token=[A-Za-z0-9_-]*' "$LOG" 2>/dev/null | tail -1 | cut -d= -f2)"
    if [ -z "$token" ]; then
        echo "拿不到 DSH token（看 $LOG）" >&2
        return 1
    fi
    curl -s -c "$JAR" "$VM_BASE/connect?token=$token" -o /dev/null
}

# 登录并把浏览器用的 cookie 形（`k=v; k=v`）打到标准输出。
# 有些脚本要自己 `curl -b`，拿 cookie jar 文件不方便（-b 吃的是 key=value）。
login_cookie() {
    local token
    token="$(grep -o 'token=[A-Za-z0-9_-]*' "$LOG" 2>/dev/null | tail -1 | cut -d= -f2)"
    if [ -z "$token" ]; then
        echo "拿不到 DSH token（看 $LOG）" >&2
        return 1
    fi
    curl -s -c "$JAR" "$VM_BASE/connect?token=$token" -o /dev/null
    awk 'NF >= 7 && $6 != "" { printf "%s%s=%s", sep, $6, $7; sep="; " }' "$JAR"
}

api() { curl -s -b "$JAR" "$@"; }

# POST 到插件路由：正文写文件，不内联
api_post() {
    local path="$1" body="$2"
    printf '%s' "$body" >"$BODY"
    api -X POST -H 'Content-Type: application/json' --data-binary @"$BODY" "$VM_BASE/dsh-zawaluduo$path"
}

# POST 到网关（要 agent 自己的 Bearer）
gateway_post() {
    local agent="$1" path="$2" body="$3" token
    token="$(agent_token "$agent")"
    if [ -z "$token" ]; then
        echo '{"error":"NO_TOKEN"}'
        return 0
    fi
    printf '%s' "$body" >"$BODY"
    curl -s -X POST -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
        --data-binary @"$BODY" "$GATEWAY$path"
}

agent_token() {
    local id="$1"
    cat "$ROOT/worlds/$WORLD/homes/$id/.gateway-token" 2>/dev/null \
        || cat "$ROOT/tokens/$id.token" 2>/dev/null
}

# 在 JSON 里取一个字段（用 python3，别用 grep）
jget() { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)" 2>/dev/null; }

# 等某个后台状态成立：wait_until <秒> <命令...>
wait_until() {
    local limit="$1"
    shift
    local i=0
    while [ "$i" -lt "$limit" ]; do
        if "$@" >/dev/null 2>&1; then return 0; fi
        sleep 5
        i=$((i + 5))
    done
    return 1
}

ports_open() { [ "$(ss -ltn 2>/dev/null | grep -c -e 5617 -e 8787)" -ge 2 ]; }
dsh_up() { curl -s -o /dev/null -w '%{http_code}' "$VM_BASE/" | grep -q -e 200 -e 401; }

summary() {
    printf '\n—— 结果：%d 通过，%d 失败' "$PASS" "$FAIL"
    if [ "$FAIL" -gt 0 ]; then
        printf '（%s）\n' "$FAILED"
        return 1
    fi
    printf '\n'
    return 0
}
