/**
 * T59 的行为测试：用本地假控制台跑真实的 scripts/smoke-test.mjs --expect-gateway-down。
 * 不需要 DSH、VM 或模型；只验证负例模式：
 *   - 网关不可达 + 建角色回 woke:false / wakeError:GATEWAY_DOWN → 通过并清理临时角色；
 *   - 假绿（woke:true）→ 失败，但仍清理；
 *   - 网关还活着 → 拒绝跑负例，也不创建角色。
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
    const server = createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        handler(req, res, body);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    return {
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}

function json(res, status, value) {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(value));
}

function makeRoot() {
    const root = mkdtempSync(join(tmpdir(), 'zw-t59-'));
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

function runSmoke(args, env = {}) {
    return new Promise((resolve, reject) => {
        // DSH 沙箱不允许 node:test 的 piped stdio（spawn EPERM）；输出走临时文件而不是管道。
        const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const outFile = join(tmpdir(), `zw-t59-out-${stamp}.log`);
        const errFile = join(tmpdir(), `zw-t59-err-${stamp}.log`);
        const outFd = openSync(outFile, 'w');
        const errFd = openSync(errFile, 'w');
        let child;
        try {
            child = spawn(process.execPath, [SMOKE, ...args], { cwd: REPO, env: { ...process.env, ...env }, stdio: ['ignore', outFd, errFd] });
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

async function runCase({ wakeError = 'GATEWAY_DOWN', woke = false, gatewayAlive = false, sessionResidue = false, registryResidue = false, skipped = [] } = {}) {
    const root = makeRoot();
    const dshHome = join(root, 'dsh-home');
    mkdirSync(join(dshHome, 'storages'), { recursive: true });
    const calls = [];
    let createdId = '';
    const consoleMock = await listen((req, res, body) => {
        const path = new URL(req.url, 'http://x').pathname;
        calls.push({ method: req.method, path, body });
        if (req.method === 'GET' && path === '/') {
            res.writeHead(200, { 'content-type': 'text/plain' });
            res.end('ok');
            return;
        }
        if (req.method === 'POST' && path === '/dsh-zawaluduo/agents') {
            const parsed = JSON.parse(body || '{}');
            createdId = parsed.id;
            if (registryResidue)
                writeFileSync(join(dshHome, 'storages', 'workspace.json'), JSON.stringify([{ id: 'ws-temp', path: `homes/${parsed.id}/workspace`, sessionIds: [] }]));
            json(res, 201, {
                ok: true,
                agent: { id: parsed.id, name: parsed.name },
                woke,
                wakeError,
            });
            return;
        }
        if (req.method === 'POST' && path === '/dsh-zawaluduo/agent-stop') {
            json(res, 200, { ok: true });
            return;
        }
        if (req.method === 'DELETE' && path === '/dsh-zawaluduo/agent') {
            json(res, 200, {
                ok: true, agent: 'deleted',
                cleaned: { detached: [], archived: [], workspace: 'ws-temp' },
                ...(skipped.length ? { skipped } : {}),
            });
            return;
        }
        if (req.method === 'GET' && path === '/dsh-zawaluduo/session-health') {
            json(res, 200, {
                ok: true,
                agents: sessionResidue ? [{ agent: createdId, health: 'missing' }] : [{ agent: 'alice', health: 'ok' }],
            });
            return;
        }
        json(res, 404, { error: 'NOT_FOUND' });
    });
    let gatewayUrl;
    let gatewayMock;
    if (gatewayAlive) {
        gatewayMock = await listen((req, res) => json(res, 401, { error: 'NO_AUTH' }));
        gatewayUrl = gatewayMock.url;
    }
    else {
        const closed = await listen((req, res) => json(res, 401, {}));
        gatewayUrl = closed.url;
        await closed.close();
    }
    try {
        const result = await runSmoke([
            '--root', root, '--world', 'default', '--base', consoleMock.url,
            '--gateway', gatewayUrl, '--cookie', 'dsh-auth=test', '--json', '--expect-gateway-down',
        ], { DSH_HOME: dshHome });
        const report = JSON.parse(result.stdout);
        return { ...result, report, calls };
    }
    finally {
        await consoleMock.close();
        if (gatewayMock) await gatewayMock.close();
        rmSync(root, { recursive: true, force: true });
    }
}

test('T59 负例：网关不可达且返回 GATEWAY_DOWN/woke:false → 通过，并停会话、删临时角色', async () => {
    const { code, report, calls } = await runCase();
    assert.equal(code, 0);
    assert.equal(report.ok, true);
    assert.ok(report.results.some((item) => item.name.includes('wakeError 为 GATEWAY_DOWN') && item.ok));
    assert.ok(report.results.some((item) => item.name === '清理临时负例角色' && item.ok));
    const created = calls.filter((call) => call.method === 'POST' && call.path === '/dsh-zawaluduo/agents');
    assert.equal(created.length, 1);
    const payload = JSON.parse(created[0].body);
    assert.match(payload.id, /^smoke-gwdown-/);
    assert.equal(payload.world, 'default');
    assert.ok(calls.some((call) => call.method === 'POST' && call.path === '/dsh-zawaluduo/agent-stop' && JSON.parse(call.body).agent === payload.id));
    assert.ok(calls.some((call) => call.method === 'DELETE' && call.path === '/dsh-zawaluduo/agent'));
    assert.ok(report.results.some((item) => item.name === '删角色返回清理回执 cleaned' && item.ok));
    assert.ok(report.results.some((item) => item.name === '删角色没有跳过项（skipped 为空）' && item.ok));
    assert.ok(report.results.some((item) => item.name === '删除后 /session-health 不再列出临时角色' && item.ok));
});

test('T68 冒烟断言：删完 /session-health 仍列着临时角色 → 失败', async () => {
    const { code, report } = await runCase({ sessionResidue: true });
    assert.equal(code, 1);
    assert.equal(report.ok, false);
    assert.ok(report.results.some((item) => item.name === '删除后 /session-health 不再列出临时角色' && item.ok === false));
});

test('T68 冒烟断言：删角色回执带 skipped → 失败，不把跳过当干净', async () => {
    const { code, report } = await runCase({ skipped: [{ step: 'archiveSession', id: 's-1', error: 'busy' }] });
    assert.equal(code, 1);
    assert.equal(report.ok, false);
    assert.ok(report.results.some((item) => item.name === '删角色没有跳过项（skipped 为空）' && item.ok === false));
});

test('T68 冒烟断言：工作区注册表里仍有临时角色 → 失败', async () => {
    const { code, report } = await runCase({ registryResidue: true });
    assert.equal(code, 1);
    assert.equal(report.ok, false);
    assert.ok(report.results.some((item) => item.name === '删除后工作区注册表不再含临时角色' && item.ok === false));
});

test('T59 负例：网关误报 woke:true → 失败，但临时角色仍被清理', async () => {
    const { code, report, calls } = await runCase({ woke: true, wakeError: null });
    assert.equal(code, 1);
    assert.equal(report.ok, false);
    assert.ok(report.results.some((item) => item.name === 'woke 必须为 false' && item.ok === false));
    assert.ok(report.results.some((item) => item.name === 'wakeError 为 GATEWAY_DOWN' && item.ok === false));
    assert.ok(report.results.some((item) => item.name === '清理临时负例角色' && item.ok));
    assert.ok(calls.some((call) => call.method === 'DELETE' && call.path === '/dsh-zawaluduo/agent'));
});

test('T59 负例：网关仍在监听 → 失败并拒绝建角色', async () => {
    const { code, report, calls } = await runCase({ gatewayAlive: true });
    assert.equal(code, 1);
    assert.equal(report.ok, false);
    assert.ok(report.results.some((item) => item.name === '负例前提：网关已停' && item.ok === false));
    assert.equal(calls.filter((call) => call.path === '/dsh-zawaluduo/agents').length, 0, '前提不成立时不能建临时角色');
});
