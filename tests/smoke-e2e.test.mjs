/**
 * T57 E2E 一条：用本地假控制台/网关/朋友圈/窗户，子进程跑真实 `scripts/smoke-test.mjs --turn`。
 * 断言：退出码 0、四层（磁盘/服务/鉴权/身份）与 --turn 全部通过、prompt 与 schedule/run 真被调用。
 * 不花钱、不连真实 DSH；这是 smoke --turn 的等价路径（fake upstream，真实脚本与 HTTP 协议）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = join(import.meta.dirname, '..');
const SMOKE = join(REPO, 'scripts', 'smoke-test.mjs');

async function listen(handler) {
    const requests = [];
    const server = createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        const url = new URL(req.url, 'http://x');
        requests.push({ method: req.method, path: url.pathname, query: url.search, headers: req.headers, body });
        handler(req, res, body, url);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    return { url: `http://127.0.0.1:${port}`, requests, close: () => new Promise((resolve) => server.close(resolve)) };
}

function json(res, status, value) {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(value));
}

function makeRoot() {
    const root = mkdtempSync(join(tmpdir(), 'zw-t57-e2e-'));
    const world = join(root, 'worlds', 'default');
    const home = join(world, 'homes', 'alice');
    mkdirSync(join(home, 'workspace'), { recursive: true });
    mkdirSync(join(root, 'tokens'), { recursive: true });
    writeFileSync(join(world, 'world.json'), JSON.stringify({ schemaVersion: 2, id: 'default', name: '测试世界' }));
    writeFileSync(join(home, 'agent.json'), JSON.stringify({ id: 'alice', name: '阿狸' }));
    writeFileSync(join(home, 'who.md'), '# 阿狸\n\n名字：阿狸\n');
    writeFileSync(join(home, 'persona.md'), '一个谨慎的居民。\n');
    writeFileSync(join(home, 'prompt.md'), '这是测试世界。\n');
    writeFileSync(join(root, 'tokens', 'alice.token'), 'test-token\n');
    writeFileSync(join(home, '.gateway-token'), 'test-token\n');
    return root;
}

function runSmoke(args) {
    return new Promise((resolve, reject) => {
        const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const outFile = join(tmpdir(), `zw-t57-out-${stamp}.log`);
        const errFile = join(tmpdir(), `zw-t57-err-${stamp}.log`);
        const outFd = openSync(outFile, 'w');
        const errFd = openSync(errFile, 'w');
        let child;
        try {
            child = spawn(process.execPath, [SMOKE, ...args], { cwd: REPO, stdio: ['ignore', outFd, errFd] });
        }
        finally {
            closeSync(outFd);
            closeSync(errFd);
        }
        const timer = setTimeout(() => {
            child.kill();
            rmSync(outFile, { force: true });
            rmSync(errFile, { force: true });
            reject(new Error('smoke-test 超时'));
        }, 20000);
        child.on('error', (error) => {
            rmSync(outFile, { force: true });
            rmSync(errFile, { force: true });
            reject(error);
        });
        child.on('close', (code) => {
            clearTimeout(timer);
            const stdout = readFileSync(outFile, 'utf8');
            const stderr = readFileSync(errFile, 'utf8');
            rmSync(outFile, { force: true });
            rmSync(errFile, { force: true });
            resolve({ code, stdout, stderr });
        });
    });
}

test('T57 E2E：真实 smoke-test.mjs --turn 对假四服务跑通四层 + 回合，退出码0且全✓', async () => {
    const root = makeRoot();
    const gateway = await listen((req, res) => {
        const auth = req.headers.authorization ?? '';
        if (auth === 'Bearer test-token')
            return json(res, 200, { principal: 'agent', agent: 'alice', world: 'default' });
        return json(res, 401, { error: 'UNAUTHORIZED' });
    });
    const moments = await listen((req, res) => json(res, 200, { ok: true, posts: 0 }));
    const reader = await listen((req, res) => json(res, 200, { ok: true }));
    const consoleMock = await listen((req, res, body, url) => {
        const cookieOk = String(req.headers.cookie ?? '').includes('dsh-auth=test');
        if (req.method === 'GET' && url.pathname === '/') {
            if (!cookieOk) return json(res, 401, { error: 'UNAUTHORIZED' });
            res.writeHead(200, { 'content-type': 'text/plain' });
            res.end('ok');
            return;
        }
        if (!cookieOk)
            return json(res, 401, { error: 'UNAUTHORIZED' });
        if (req.method === 'GET' && url.pathname === '/dsh-zawaluduo/prompt') {
            return json(res, 200, {
                expectedFirstLine: '阿狸',
                identityLength: 12,
                injection: { attached: true },
                systemPrompt: '阿狸\n这是测试世界。',
                systemPromptLength: 11,
                identityInPrompt: true,
            });
        }
        if (req.method === 'POST' && url.pathname === '/dsh-zawaluduo/schedule/run') {
            return json(res, 200, { ok: true, results: [{ agent: 'alice', ok: true }] });
        }
        return json(res, 404, { error: 'NOT_FOUND' });
    });
    try {
        const result = await runSmoke([
            '--root', root, '--world', 'default', '--base', consoleMock.url,
            '--gateway', gateway.url, '--moments', moments.url, '--reader', reader.url,
            '--cookie', 'dsh-auth=test', '--json', '--turn',
        ]);
        let report;
        try { report = JSON.parse(result.stdout); }
        catch { assert.fail(`smoke 输出不是 JSON：${result.stdout.slice(-500)}\nstderr=${result.stderr.slice(-500)}`); }
        assert.equal(result.code, 0, JSON.stringify(report.results?.filter((r) => !r.ok)));
        assert.equal(report.ok, true);
        assert.equal(report.failed, 0);
        const groups = new Set(report.results.map((r) => r.group));
        for (const group of ['1. 世界结构', '2. 服务端口', '3. 网关鉴权', '4. 身份注入（system prompt）', '5. 回合（--turn）'])
            assert.ok(groups.has(group), `应覆盖 ${group}`);
        assert.ok(report.results.every((r) => r.ok));
        assert.ok(report.results.some((r) => r.name === 'alice: 人设真的进了 system prompt' && r.ok));
        assert.ok(report.results.some((r) => r.name === '回合有结果' && r.ok));
        assert.ok(consoleMock.requests.some((r) => r.method === 'GET' && r.path === '/dsh-zawaluduo/prompt' && r.query.includes('agent=alice')));
        const turnReq = consoleMock.requests.find((r) => r.method === 'POST' && r.path === '/dsh-zawaluduo/schedule/run');
        assert.ok(turnReq, '--turn 必须真的调用 schedule/run');
        assert.equal(JSON.parse(turnReq.body).agent, 'alice');
        assert.equal(gateway.requests.filter((r) => r.path === '/v1/me').length, 3, '服务探活匿名 + 一名居民认证 + 假 token 拒绝');
    }
    finally {
        await Promise.all([gateway.close(), moments.close(), reader.close(), consoleMock.close()]);
        rmSync(root, { recursive: true, force: true });
    }
});
