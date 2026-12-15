/**
 * T57：网关路由的真实 HTTP 行为测试（node:test；子进程起真实 gateway/server.mjs，临时世界，零模型）。
 * 覆盖：认人/拒绝也留痕、只读文件策略、帖子、承诺、owner-only 审计、404 等。
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { auditDir as layoutAuditDir } from '../plugin/lib/layout.mjs';
import { readAuditPage } from '../gateway/audit-store.mjs';

const REPO = join(import.meta.dirname, '..');
const SERVER = join(REPO, 'gateway', 'server.mjs');
const ALICE = 'alice-token';
const OWNER = 'owner-token';

let root;
let child;
let base;
let outFile;
let errFile;

async function freePort() {
    const srv = createServer();
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const { port } = srv.address();
    await new Promise((resolve) => srv.close(resolve));
    return port;
}

async function request(path, { method = 'GET', token = ALICE, body } = {}) {
    const headers = { accept: 'application/json' };
    if (token)
        headers.authorization = `Bearer ${token}`;
    if (body !== undefined)
        headers['content-type'] = 'application/json';
    const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); }
    catch { json = undefined; }
    return { status: res.status, json, text };
}

before(async () => {
    root = mkdtempSync(join(tmpdir(), 'zw-gateway-routes-'));
    const world = join(root, 'worlds', 'default');
    const home = join(world, 'homes', 'alice');
    mkdirSync(home, { recursive: true });
    writeFileSync(join(world, 'world.json'), JSON.stringify({ schemaVersion: 2, id: 'default', name: '测试世界' }));
    writeFileSync(join(home, 'agent.json'), JSON.stringify({ id: 'alice', name: '阿狸' }));
    writeFileSync(join(home, 'persona.md'), '# 阿狸\n\n一个谨慎的居民。\n');
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    const configFile = join(root, 'gateway.config.json');
    writeFileSync(configFile, JSON.stringify({
        root, world: 'default', bind: '127.0.0.1', port, ownerToken: OWNER,
        agents: { alice: { token: ALICE } }, limits: { enabled: false },
    }));
    outFile = join(root, 'gateway.out.log');
    errFile = join(root, 'gateway.err.log');
    const outFd = openSync(outFile, 'w');
    const errFd = openSync(errFile, 'w');
    try {
        child = spawn(process.execPath, [SERVER, '--config', configFile], { cwd: REPO, stdio: ['ignore', outFd, errFd] });
    }
    finally {
        closeSync(outFd);
        closeSync(errFd);
    }
    let lastError;
    for (let i = 0; i < 60; i += 1) {
        if (child.exitCode !== null)
            break;
        try {
            const res = await fetch(`${base}/v1/me`, { headers: { authorization: `Bearer ${ALICE}` }, signal: AbortSignal.timeout(500) });
            if (res.status === 200)
                return;
        }
        catch (error) { lastError = error; }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`gateway 未就绪：exit=${child.exitCode} err=${lastError?.message}\n${existsSync(errFile) ? readFileSync(errFile, 'utf8').slice(-1000) : ''}`);
});

after(async () => {
    if (child && child.exitCode === null) {
        child.kill();
        await Promise.race([once(child, 'close'), new Promise((resolve) => setTimeout(resolve, 3000))]);
    }
    if (root)
        rmSync(root, { recursive: true, force: true });
});

function auditLines() {
    const day = new Date().toISOString().slice(0, 10);
    return readAuditPage({ auditDir: layoutAuditDir(root), day, limit: 2000 }).lines.map((line) => JSON.parse(line));
}

test('T57 网关：/v1/me 认 agent/owner，错 token 与无 token 都 401', async () => {
    const agent = await request('/v1/me');
    assert.equal(agent.status, 200);
    assert.deepEqual(agent.json, { principal: 'agent', agent: 'alice', world: 'default' });
    const owner = await request('/v1/me', { token: OWNER });
    assert.equal(owner.status, 200, JSON.stringify(owner.json));
    assert.equal(owner.json.principal, 'owner');
    const bad = await request('/v1/me', { token: 'wrong-token' });
    assert.equal(bad.status, 401);
    const none = await request('/v1/me', { token: '' });
    assert.equal(none.status, 401);
});

test('T57 拒绝也留痕：无 token 的 401 与 agent 越权的 403 都写入审计', async () => {
    const anonymous = await request('/v1/read?path=my:persona.md', { token: '' });
    assert.equal(anonymous.status, 401);
    const forbidden = await request('/v1/audit', { token: ALICE });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.json.error, 'OWNER_ONLY');
    const lines = auditLines();
    assert.ok(lines.some((e) => e.kind === 'anonymous' && e.path === '/v1/read' && e.ok === false && e.reason === 'unauthorized'), '401 拒绝留痕');
    assert.ok(lines.some((e) => e.kind === 'agent' && e.agent === 'alice' && e.path === '/v1/audit' && e.ok === false && e.code === 'OWNER_ONLY'), '403 拒绝留痕');
});

test('T57 网关：GET /v1/list 与 /v1/read 按居民家目录工作', async () => {
    const listed = await request('/v1/list?path=my:');
    assert.equal(listed.status, 200);
    assert.equal(listed.json.path, 'my:');
    assert.ok(listed.json.entries.some((e) => e.name === 'persona.md'));
    const read = await request('/v1/read?path=my:persona.md');
    assert.equal(read.status, 200);
    assert.equal(read.json.path, 'my:persona.md');
    assert.match(read.json.text, /一个谨慎的居民/);
});

test('T57 网关：路径穿越被拒（my:../bob/persona.md 不能读别人）', async () => {
    const res = await request('/v1/read?path=' + encodeURIComponent('my:../bob/persona.md'));
    assert.ok(res.status === 400 || res.status === 403, `应拒绝，实际 ${res.status}`);
    assert.ok(res.json && res.json.error);
    assert.ok(!JSON.stringify(res.json).includes('一个谨慎的居民'));
});

test('T57 网关：只读作用域 world: 写文件 → 403 READ_ONLY', async () => {
    const res = await request('/v1/write?path=' + encodeURIComponent('world:new.md'), { method: 'PUT', body: { text: 'x' } });
    assert.equal(res.status, 403);
    assert.equal(res.json.error, 'READ_ONLY');
});

test('T57 网关：GET/POST /v1/posts 与删除走真实路由', async () => {
    const beforePosts = await request('/v1/posts');
    assert.equal(beforePosts.status, 200);
    assert.deepEqual(beforePosts.json.posts, []);
    const created = await request('/v1/posts', { method: 'POST', body: { text: '今天天气不错' } });
    assert.equal(created.status, 201);
    assert.equal(created.json.posts[0].text, '今天天气不错');
    const listed = await request('/v1/posts');
    assert.equal(listed.json.posts.length, 1);
    const removed = await request('/v1/posts/0', { method: 'DELETE' });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.json.posts, []);
});

test('T57 网关：POST /v1/promise list 返回当前承诺列表', async () => {
    const res = await request('/v1/promise', { method: 'POST', body: { action: 'list' } });
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.ok(Array.isArray(res.json.items));
});

test('T57 网关：/v1/audit 只给 owner；owner 分页字段齐全', async () => {
    const owner = await request('/v1/audit?limit=5', { token: OWNER });
    assert.equal(owner.status, 200, JSON.stringify(owner.json));
    assert.equal(owner.json.date, new Date().toISOString().slice(0, 10));
    assert.ok(Number.isInteger(owner.json.total));
    assert.ok(Array.isArray(owner.json.lines));
    assert.equal(typeof owner.json.text, 'string');
    assert.equal(owner.json.limit, 5);
});

test('T57 网关：未知端点 404 NOT_FOUND，不抛 500', async () => {
    const res = await request('/v1/no-such-endpoint');
    assert.equal(res.status, 404);
    assert.equal(res.json.error, 'NOT_FOUND');
});

test('T57 网关：GET /v1/read 缺 path 被 4xx 拒绝而非 500', async () => {
    const res = await request('/v1/read');
    assert.ok(res.status >= 400 && res.status < 500, `应 4xx，实际 ${res.status}`);
    assert.ok(res.json && res.json.error);
});
