#!/usr/bin/env node
/**
 * 稳定的 VM WebUI 入口：对外只认固定私钥，对内每次自动读取 DSH 启动日志里的新 token，
 * 登录换 dsh-auth cookie 后反向代理 HTTP / SSE / WebSocket。
 *
 * 配置默认读取 ~/.config/zawaluduo-webui-proxy.json：
 * { "listenHost":"0.0.0.0", "listenPort":5618, "upstream":"http://192.168.116.129:5617",
 *   "logPath":"/home/nctang/logs/dsh-web.log", "key":"固定私钥" }
 * 私钥只存在 VM 本地、权限 600，不进仓库；访问 http://host:5618/?key=私钥 后会种下代理自己的
 * 持久 cookie 并跳回 /，之后可直接收藏根地址。DSH token 变化时代理会自动重新登录。
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROXY_COOKIE = 'zw_proxy_auth';
const COOKIE_VALUE = 'zawaluduo-webui-proxy-v1';

/** 取 DSH 启动日志里最后一条入口 URL 的 token（每次 DSH 重启都会变）。 */
export function readEntryToken(logText) {
    const matches = [...String(logText ?? '').matchAll(/dsh web:\s+(https?:\/\/\S+)/g)];
    if (!matches.length)
        return '';
    try {
        return new URL(matches[matches.length - 1][1]).searchParams.get('token') || '';
    }
    catch {
        return '';
    }
}

function safeEqual(a, b) {
    const left = Buffer.from(String(a ?? ''));
    const right = Buffer.from(String(b ?? ''));
    return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function parseCookies(header) {
    const out = new Map();
    for (const part of String(header ?? '').split(';')) {
        const at = part.indexOf('=');
        if (at > 0)
            out.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
    }
    return out;
}

/**
 * 创建代理服务器（不自动 listen，便于测试）。
 * @param {{upstream:string, logPath:string, key:string}} config
 */
export function createWebUiProxy(config) {
    if (!config?.key || String(config.key).length < 24)
        throw new Error('proxy key must be at least 24 chars');
    const upstream = new URL(config.upstream);
    const upstreamOrigin = upstream.origin;
    const upstreamHost = upstream.host;
    const proof = createHmac('sha256', config.key).update(COOKIE_VALUE).digest('base64url');
    let cachedToken = '';
    let cachedCookie = '';
    let loginPromise = null;

    async function login(force = false) {
        const token = readEntryToken(readFileSync(config.logPath, 'utf8'));
        if (!token)
            throw new Error('NO_DSH_TOKEN');
        if (!force && token === cachedToken && cachedCookie)
            return cachedCookie;
        if (!force && loginPromise)
            return loginPromise;
        loginPromise = (async () => {
            const res = await fetch(`${upstreamOrigin}/?token=${encodeURIComponent(token)}`, { redirect: 'manual' });
            const cookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
            const auth = cookies.map((line) => line.split(';')[0]).find((line) => line.startsWith('dsh-auth-')) || '';
            if (!auth)
                throw new Error(`DSH_LOGIN_NO_COOKIE status=${res.status}`);
            cachedToken = token;
            cachedCookie = auth;
            return auth;
        })();
        try {
            return await loginPromise;
        }
        finally {
            loginPromise = null;
        }
    }

    function isAuthorized(req, url) {
        const supplied = url.searchParams.get('key')
            || req.headers['x-zawaluduo-key']
            || (String(req.headers.authorization ?? '').startsWith('Bearer ') ? String(req.headers.authorization).slice(7) : '');
        if (safeEqual(supplied, config.key))
            return true;
        return safeEqual(parseCookies(req.headers.cookie).get(PROXY_COOKIE), proof);
    }

    function upstreamHeaders(req, cookie) {
        const headers = { ...req.headers };
        for (const name of ['proxy-connection', 'cookie', 'host', 'origin', 'referer'])
            delete headers[name];
        headers.cookie = cookie;
        headers.host = upstreamHost;
        if (req.headers.origin)
            headers.origin = upstreamOrigin;
        if (req.headers.referer) {
            try {
                const ref = new URL(req.headers.referer);
                headers.referer = upstreamOrigin + ref.pathname + ref.search;
            }
            catch { /* 丢掉坏 referer */ }
        }
        return headers;
    }

    function fail(res, status, code, message) {
        if (res.headersSent) {
            res.destroy();
            return;
        }
        res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        res.end(`${code}: ${message}`);
    }

    function rewriteLocation(headers) {
        const out = { ...headers };
        delete out['set-cookie'];
        delete out['transfer-encoding'];
        delete out['connection'];
        delete out['keep-alive'];
        if (typeof out.location === 'string' && out.location.startsWith(upstreamOrigin))
            out.location = out.location.slice(upstreamOrigin.length) || '/';
        return out;
    }

    const server = http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url, 'http://proxy.local');
            if (!isAuthorized(req, url)) {
                fail(res, 401, 'AUTH_REQUIRED', '需要固定私钥访问；在地址后加 ?key=…');
                return;
            }
            if (url.searchParams.has('key')) {
                const clean = url.pathname + (url.searchParams.get('next') ? `?${new URLSearchParams({ next: url.searchParams.get('next') })}` : '');
                res.writeHead(302, {
                    location: clean,
                    'set-cookie': `${PROXY_COOKIE}=${proof}; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax`,
                    'cache-control': 'no-store',
                });
                res.end();
                return;
            }
            let cookie;
            try {
                cookie = await login();
            }
            catch (error) {
                fail(res, 502, 'DSH_UNAVAILABLE', String(error?.message ?? error));
                return;
            }
            const send = (retried = false) => {
                const up = http.request({
                    hostname: upstream.hostname, port: upstream.port || 80, method: req.method,
                    path: url.pathname + url.search, headers: upstreamHeaders(req, cookie),
                }, (upRes) => {
                    if (upRes.statusCode === 401 && !retried && (req.method === 'GET' || req.method === 'HEAD')) {
                        upRes.resume();
                        login(true).then((fresh) => { cookie = fresh; send(true); }, (error) => fail(res, 502, 'DSH_LOGIN_FAILED', String(error?.message ?? error)));
                        return;
                    }
                    res.writeHead(upRes.statusCode ?? 502, rewriteLocation(upRes.headers));
                    upRes.pipe(res);
                });
                up.on('error', (error) => fail(res, 502, 'DSH_UNAVAILABLE', String(error?.message ?? error)));
                req.pipe(up);
            };
            send();
        }
        catch (error) {
            fail(res, 500, 'PROXY_ERROR', String(error?.message ?? error));
        }
    });

    function rejectUpgrade(socket, status, message) {
        try {
            socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
        }
        catch { /* ignore */ }
        socket.destroy();
    }

    server.on('upgrade', async (req, socket, head) => {
        let url;
        try { url = new URL(req.url, 'http://proxy.local'); }
        catch { rejectUpgrade(socket, 400, 'Bad Request'); return; }
        if (!isAuthorized(req, url)) {
            rejectUpgrade(socket, 401, 'Unauthorized');
            return;
        }
        let cookie;
        try { cookie = await login(); }
        catch (error) { rejectUpgrade(socket, 502, 'DSH Unavailable'); return; }
        const connect = (retried = false) => {
            const headers = upstreamHeaders(req, cookie);
            headers.connection = 'Upgrade';
            headers.upgrade = req.headers.upgrade || 'websocket';
            const up = http.request({
                hostname: upstream.hostname, port: upstream.port || 80, method: 'GET',
                path: url.pathname + url.search, headers,
            });
            up.on('upgrade', (upRes, upSocket, upHead) => {
                let raw = 'HTTP/1.1 101 Switching Protocols\r\n';
                for (let i = 0; i < upRes.rawHeaders.length; i += 2)
                    raw += `${upRes.rawHeaders[i]}: ${upRes.rawHeaders[i + 1]}\r\n`;
                socket.write(raw + '\r\n');
                if (upHead?.length)
                    socket.write(upHead);
                if (head?.length)
                    upSocket.write(head);
                upSocket.pipe(socket);
                socket.pipe(upSocket);
                const closeBoth = () => { try { upSocket.destroy(); } catch { } try { socket.destroy(); } catch { } };
                upSocket.on('error', closeBoth);
                socket.on('error', closeBoth);
                upSocket.on('close', () => socket.destroy());
                socket.on('close', () => upSocket.destroy());
            });
            up.on('response', (upRes) => {
                if (upRes.statusCode === 401 && !retried) {
                    upRes.resume();
                    login(true).then((fresh) => { cookie = fresh; connect(true); }, () => rejectUpgrade(socket, 502, 'DSH Login Failed'));
                    return;
                }
                upRes.resume();
                rejectUpgrade(socket, 502, 'Upgrade Failed');
            });
            up.on('error', () => rejectUpgrade(socket, 502, 'DSH Unavailable'));
            up.end();
        };
        connect();
    });
    return server;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
    const configPath = process.env.ZAWALUDUO_WEBUI_PROXY_CONFIG || join(homedir(), '.config', 'zawaluduo-webui-proxy.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const server = createWebUiProxy(config);
    const host = config.listenHost || '0.0.0.0';
    const port = Number(config.listenPort ?? 5618);
    server.listen(port, host, () => console.log(`zawaluduo webui proxy listening on http://${host}:${port}/ (private key required; token auto-refresh from ${config.logPath})`));
    const stop = () => server.close(() => process.exit(0));
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
}
