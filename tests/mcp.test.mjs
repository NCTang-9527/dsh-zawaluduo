/**
 * T56：MCP 适配补齐 world / promise / moments（node:test，零依赖、本地假 HTTP 服务）。
 * 重点：tools/list 14 个；world/promise 与原生走同一个网关端点；moments 走第二个 base；
 * 朋友圈没启动时回明确错误（isError），stdio 进程不崩。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { TOOLS, callTool, handleMessage } from '../gateway/mcp.mjs';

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
    return {
        url: `http://127.0.0.1:${port}`,
        requests,
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}

function json(res, status, value) {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(value));
}

async function closedUrl() {
    const temp = await listen((req, res) => json(res, 200, {}));
    const url = temp.url;
    await temp.close();
    return url;
}

test('T56 tools/list：共 14 个工具，补齐 world / promise / moments', async () => {
    assert.equal(TOOLS.length, 14);
    const names = TOOLS.map((tool) => tool.name);
    assert.deepEqual(names.slice(-3), ['world', 'promise', 'moments']);
    for (const name of ['whoami', 'write_file', 'town_message', 'world', 'promise', 'moments'])
        assert.ok(names.includes(name));
    const reply = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(reply.result.tools.length, 14);
    const byName = Object.fromEntries(TOOLS.map((tool) => [tool.name, tool]));
    assert.deepEqual(byName.world.inputSchema.required, ['action']);
    assert.ok(byName.world.inputSchema.properties.action.enum.includes('to-lord'));
    assert.ok(byName.world.inputSchema.properties.action.enum.includes('give'));
    assert.deepEqual(byName.promise.inputSchema.properties.action.enum, ['add', 'done', 'list']);
    assert.ok(byName.moments.inputSchema.properties.action.enum.includes('reply'));
    assert.equal(byName.moments.inputSchema.properties.media.type, 'array');
    assert.equal(byName.moments.inputSchema.additionalProperties, false);
});

test('T56 world：tools/call 走 POST /v1/world，字段与原生同构，响应原样返回', async () => {
    const expected = { agent: 'alice', place: { id: 'dock', name: '码头' }, ap: 10, neighbors: [] };
    const gateway = await listen((req, res) => json(res, 200, expected));
    try {
        const result = await callTool('world', { action: 'state', place: undefined, extra: 'ignored' }, { base: gateway.url, token: 'tok-1' });
        assert.deepEqual(result, expected);
        assert.equal(gateway.requests.length, 1);
        const req = gateway.requests[0];
        assert.equal(req.method, 'POST');
        assert.equal(req.path, '/v1/world');
        assert.equal(req.headers.authorization, 'Bearer tok-1');
        assert.deepEqual(JSON.parse(req.body), { action: 'state' }, '只转发白名单字段，不把任意 extra 带进世界引擎');
    }
    finally { await gateway.close(); }
});

test('T56 world：网关 409 的错误码与 hint 透传给 MCP，不吞成 200', async () => {
    const gateway = await listen((req, res) => json(res, 409, { error: 'NO_AP', ap: 0, need: 1, hint: '行动值不够了，先结束回合。' }));
    try {
        await assert.rejects(() => callTool('world', { action: 'go', place: 'dock' }, { base: gateway.url, token: 'tok' }), (error) => {
            assert.equal(error.status, 409);
            assert.match(error.message, /^NO_AP: /);
            assert.match(error.message, /行动值不够了/);
            return true;
        });
    }
    finally { await gateway.close(); }
});

test('T56 promise：add/done/list 都走 POST /v1/promise，字段同原生', async () => {
    const gateway = await listen((req, res) => json(res, 200, { ok: true, item: { id: 'p1', status: 'open' } }));
    try {
        const result = await callTool('promise', { action: 'add', to: 'bob', what: '还书', due: 'tomorrow', remind: undefined, id: undefined }, { base: gateway.url, token: 'tok-2' });
        assert.deepEqual(result, { ok: true, item: { id: 'p1', status: 'open' } });
        const req = gateway.requests[0];
        assert.equal(req.method, 'POST');
        assert.equal(req.path, '/v1/promise');
        assert.equal(req.headers.authorization, 'Bearer tok-2');
        assert.deepEqual(JSON.parse(req.body), { action: 'add', to: 'bob', what: '还书', due: 'tomorrow' });
    }
    finally { await gateway.close(); }
});

test('T56 moments：走第二个 base（不是网关），whoami/post/feed 路由与原生一致', async () => {
    const gateway = await listen((req, res) => json(res, 500, { error: 'SHOULD_NOT_HIT_GATEWAY' }));
    const post = { id: 'p_1', name: 'alice', text: 'x'.repeat(200), createdAt: '2026-12-15T00:00:00Z', likes: 2, comments: 1, url: '/moments/p_1', commentList: [] };
    const moments = await listen((req, res, body, url) => {
        if (req.method === 'GET' && url.pathname === '/v1/me')
            return json(res, 200, { principal: 'agent', agent: 'alice', world: 'default' });
        if (req.method === 'POST' && url.pathname === '/v1/posts')
            return json(res, 201, { ok: true, id: 'p_1' });
        if (req.method === 'GET' && url.pathname === '/v1/posts')
            return json(res, 200, { items: [post], next: 'cursor-1' });
        return json(res, 404, { error: 'NOT_FOUND' });
    });
    try {
        const options = { base: gateway.url, momentsBase: moments.url, token: 'mom-token' };
        assert.deepEqual(await callTool('moments', { action: 'whoami' }, options), { principal: 'agent', agent: 'alice', world: 'default' });
        assert.deepEqual(await callTool('moments', { action: 'post', text: '  你好，朋友圈  ', media: ['my:public/album/a.png'] }, options), { ok: true, id: 'p_1' });
        const feed = await callTool('moments', { action: 'feed', author: 'alice', limit: 5, before: 'b0' }, options);
        assert.deepEqual(feed, {
            items: [{ id: 'p_1', author: 'alice', text: 'x'.repeat(160), at: post.createdAt, likes: 2, comments: 1, url: '/moments/p_1' }],
            next: 'cursor-1',
        }, 'feed 用 compactPost 摘要，不把整篇/评论灌给模型');
        assert.equal(gateway.requests.length, 0, 'moments 请求绝不能打到网关 base');
        assert.deepEqual(moments.requests.map((r) => `${r.method} ${r.path}${r.query}`), [
            'GET /v1/me',
            'POST /v1/posts',
            'GET /v1/posts?author=alice&limit=5&before=b0',
        ]);
        assert.ok(moments.requests.every((r) => r.headers.authorization === 'Bearer mom-token'));
        assert.deepEqual(JSON.parse(moments.requests[1].body), { text: '你好，朋友圈', media: ['my:public/album/a.png'] });
    }
    finally {
        await gateway.close();
        await moments.close();
    }
});

test('T56 moments：朋友圈未启动 → 明确「朋友圈服务不可达」错误，不崩进程', async () => {
    const dead = await closedUrl();
    const gateway = await listen((req, res) => json(res, 500, {}));
    try {
        await assert.rejects(
            () => callTool('moments', { action: 'feed' }, { base: gateway.url, momentsBase: dead, token: 't' }),
            (error) => {
                assert.equal(error.code, 'UPSTREAM_UNAVAILABLE');
                assert.match(error.message, /朋友圈服务不可达/);
                assert.match(error.message, new RegExp(dead.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
                return true;
            },
        );
        const response = await handleMessage({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'moments', arguments: { action: 'feed' } } }, { base: gateway.url, momentsBase: dead, token: 't' });
        assert.equal(response.id, 7);
        assert.equal(response.result.isError, true);
        assert.match(response.result.content[0].text, /朋友圈服务不可达/);
        assert.equal(gateway.requests.length, 0);
    }
    finally { await gateway.close(); }
});

test('T56 tools/call：handleMessage 成功时返回 JSON 文本，支持注入 base/token', async () => {
    const gateway = await listen((req, res) => json(res, 200, { ok: true, items: [{ id: 'p1', status: 'open' }] }));
    try {
        const response = await handleMessage({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'promise', arguments: { action: 'list' } } }, { base: gateway.url, token: 'tok-3' });
        assert.equal(response.result.isError, undefined);
        assert.deepEqual(JSON.parse(response.result.content[0].text), { ok: true, items: [{ id: 'p1', status: 'open' }] });
        assert.deepEqual(JSON.parse(gateway.requests[0].body), { action: 'list' });
        assert.equal(gateway.requests[0].headers.authorization, 'Bearer tok-3');
    }
    finally { await gateway.close(); }
});
