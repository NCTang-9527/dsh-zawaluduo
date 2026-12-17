/** T58/WebUI 稳定入口代理：固定私钥鉴权、自动抓 DSH token 换 cookie、token 轮换后自动重登。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWebUiProxy, readEntryToken, PROXY_COOKIE } from '../scripts/vm/webui-proxy.mjs';

test('readEntryToken：取最后一条 dsh web 入口 URL 的 token，坏日志回空串', () => {
    const log = [
        'dsh web: http://192.168.116.129:5617/?token=old-token',
        'noise',
        'dsh web: http://192.168.116.129:5617/?token=new_token-2',
    ].join('\n');
    assert.equal(readEntryToken(log), 'new_token-2');
    assert.equal(readEntryToken('nothing'), '');
    assert.equal(readEntryToken('dsh web: not a url'), '');
});

test('WebUI 代理：无固定私钥 401；?key= 种持久 cookie 并跳回 /；自动登录上游；DSH token 轮换后自动刷新', async () => {
    let currentToken = 'tok-one';
    let issued = 'cookie-one';
    const seen = [];
    const upstream = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://upstream');
        if (url.pathname === '/' && url.searchParams.get('token')) {
            if (url.searchParams.get('token') !== currentToken) {
                res.writeHead(401); res.end('bad token'); return;
            }
            res.writeHead(303, { location: './', 'set-cookie': `dsh-auth-test=${issued}; Max-Age=100; Path=/; HttpOnly; SameSite=Strict` });
            res.end(); return;
        }
        const expected = `dsh-auth-test=${issued}`;
        if (req.headers.cookie !== expected) {
            res.writeHead(401); res.end('unauthorized'); return;
        }
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
            seen.push({ method: req.method, url: req.url, cookie: req.headers.cookie, host: req.headers.host, origin: req.headers.origin, body });
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: true, issued, body }));
        });
    });
    await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
    const upPort = upstream.address().port;
    const dir = mkdtempSync(join(tmpdir(), 'zw-webui-proxy-'));
    const logPath = join(dir, 'dsh-web.log');
    writeFileSync(logPath, `dsh web: http://127.0.0.1:${upPort}/?token=${currentToken}\n`);
    const key = 'fixed-private-key-for-test-0123456789abcdef';
    const proxy = createWebUiProxy({ upstream: `http://127.0.0.1:${upPort}`, logPath, key });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${proxy.address().port}`;
    try {
        assert.equal((await fetch(`${base}/`)).status, 401, '无 key 无 cookie 必须拒绝');
        assert.equal((await fetch(`${base}/?key=wrong`)).status, 401);
        const login = await fetch(`${base}/?key=${encodeURIComponent(key)}`, { redirect: 'manual' });
        assert.equal(login.status, 302);
        assert.equal(login.headers.get('location'), '/');
        const setCookie = login.headers.get('set-cookie') || '';
        assert.match(setCookie, new RegExp(`^${PROXY_COOKIE}=`));
        assert.match(setCookie, /HttpOnly/);
        const cookie = setCookie.split(';')[0];
        const page = await fetch(`${base}/`, { headers: { cookie } });
        assert.equal(page.status, 200);
        assert.equal((await page.json()).issued, 'cookie-one');
        assert.equal(seen[0].host, `127.0.0.1:${upPort}`, '上游 Host 必须是 DSH 地址');
        const posted = await fetch(`${base}/api/echo?x=1`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', origin: 'http://192.168.116.129:5618' }, body: '{"hello":1}' });
        assert.equal(posted.status, 200);
        assert.equal((await posted.json()).body, '{"hello":1}');
        assert.equal(seen[1].origin, `http://127.0.0.1:${upPort}`, 'Origin 改写成上游');
        assert.equal(seen[1].cookie, 'dsh-auth-test=cookie-one', '不透传代理 cookie，只带 DSH cookie');
        // DSH 重启：日志 token 与签发 cookie 都换；代理下一次请求应自动重新登录，不需用户换链接。
        currentToken = 'tok-two';
        issued = 'cookie-two';
        writeFileSync(logPath, `dsh web: http://127.0.0.1:${upPort}/?token=${currentToken}\n`);
        const rotated = await fetch(`${base}/after-restart`, { headers: { cookie } });
        assert.equal(rotated.status, 200);
        assert.equal((await rotated.json()).issued, 'cookie-two');
        assert.equal(seen.at(-1).cookie, 'dsh-auth-test=cookie-two');
    }
    finally {
        await new Promise((r) => proxy.close(r));
        await new Promise((r) => upstream.close(r));
        rmSync(dir, { recursive: true, force: true });
    }
});
