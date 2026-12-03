#!/usr/bin/env node
/**
 * webui.mjs — 一条命令拿到能直接打开的 DSH Web UI 地址。
 *
 * 为什么需要它：`dsh web` 每次启动都会随机生成一个启动 token，旧的 URL 立刻失效
 * （实测：重启后旧 token 401）。但登录成功后 DSH 会下发一个用持久密钥签名的
 * `dsh-auth-*` cookie（默认 30 天，跨重启、跨 profile 都有效），浏览器带上它就不必再要 token。
 *
 * 所以这个脚本做两件事：
 *   1. 从 DSH 启动日志里取**当前**进程的 token，打印可直接打开的 URL；
 *   2. 用这个 token 换一份 cookie 存到本地文件，下次 `--check` 可以验证 cookie 还在不在。
 *
 * 用法：
 *   node scripts/webui.mjs                    # 打印当前 URL（默认读 ~/logs/dsh-web.log）
 *   node scripts/webui.mjs --check            # 只验证已存的 cookie 是否还有效
 *   node scripts/webui.mjs --login            # 换 cookie 并保存（给 curl 之类用）
 *   node scripts/webui.mjs --log <path>       # 指定日志路径
 *   node scripts/webui.mjs --base <url>       # 指定基地址（默认从日志里解析）
 *   node scripts/webui.mjs --json             # 机器可读输出
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';

const args = process.argv.slice(2);
function arg(name, fallback = '') {
    const at = args.indexOf(`--${name}`);
    if (at === -1) return fallback;
    const next = args[at + 1];
    return next && !next.startsWith('--') ? next : 'true';
}
const wantJson = args.includes('--json');
const doCheck = args.includes('--check');
const doLogin = args.includes('--login');
const logPath = arg('log', join(homedir(), 'logs', 'dsh-web.log'));
const cookiePath = arg('cookie', join(homedir(), '.dsh', 'webui-cookie.txt'));

function info(message) {
    if (!wantJson) console.error(message);
}

function readLog() {
    if (!existsSync(logPath)) return null;
    return readFileSync(logPath, 'utf8');
}

/** 日志里最后一条 `dsh web: http://…/?token=…` 就是当前进程的入口。 */
function parseEntry(text) {
    if (!text) return null;
    const matches = [...text.matchAll(/dsh web:\s+(https?:\/\/\S+)/g)];
    if (!matches.length) return null;
    return matches[matches.length - 1][1].trim();
}

function parseBase(text) {
    const entry = parseEntry(text);
    if (!entry) return null;
    try {
        const url = new URL(entry);
        return `${url.protocol}//${url.host}`;
    }
    catch {
        return null;
    }
}

async function login(base, token) {
    const res = await fetch(`${base}/?token=${encodeURIComponent(token)}`, { redirect: 'manual' });
    const cookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    const cookie = cookies.map((line) => line.split(';')[0]).filter(Boolean).join('; ');
    return { status: res.status, cookie, cookies };
}

async function checkCookie(base, cookie) {
    const res = await fetch(`${base}/`, { headers: { cookie } });
    return res.status;
}

const text = readLog();
const baseArg = arg('base', '');
const entry = parseEntry(text);
const base = baseArg || parseBase(text);

if (!base) {
    console.error(`读不到 DSH Web 地址：${logPath} 里没有 "dsh web:" 行。`);
    console.error('用 --base http://<host>:<port> 指定，或用 --log 指到启动日志。');
    process.exit(2);
}

let token = '';
if (entry) {
    try {
        token = new URL(entry).searchParams.get('token') || '';
    }
    catch { /* 落到下面报错 */ }
}

if (doCheck) {
    if (!existsSync(cookiePath)) {
        console.error(`没有存过 cookie（${cookiePath}）；先跑一次 node scripts/webui.mjs --login`);
        process.exit(1);
    }
    const cookie = readFileSync(cookiePath, 'utf8').trim();
    const status = await checkCookie(base, cookie);
    const ok = status === 200;
    if (wantJson) console.log(JSON.stringify({ base, cookiePath, status, ok }));
    else console.log(ok ? `cookie 有效（HTTP 200）：${base}` : `cookie 失效（HTTP ${status}）：需要重新 --login`);
    process.exit(ok ? 0 : 1);
}

if (doLogin) {
    if (!token) {
        console.error('日志里没有 token，换不了 cookie。');
        process.exit(2);
    }
    const result = await login(base, token);
    if (!result.cookie) {
        console.error(`登录失败：HTTP ${result.status}，没拿到 set-cookie。token 可能不是当前进程的。`);
        process.exit(1);
    }
    mkdirSync(dirname(cookiePath), { recursive: true });
    writeFileSync(cookiePath, result.cookie + '\n', { mode: 0o600 });
    const status = await checkCookie(base, result.cookie);
    if (wantJson) console.log(JSON.stringify({ base, cookiePath, status, ok: status === 200 }));
    else console.log(`已保存 cookie 到 ${cookiePath}（验证 HTTP ${status}）`);
    process.exit(status === 200 ? 0 : 1);
}

if (!token) {
    console.error('日志里没有 token；只能给出基地址。');
    console.log(base);
    process.exit(0);
}

const url = `${base}/?token=${token}`;
if (wantJson) console.log(JSON.stringify({ base, token, url, logPath }));
else console.log(url);
