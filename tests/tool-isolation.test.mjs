/**
 * 工具隔离的单测（T03 / D-41）。
 *
 * 用假 tools 服务把三条降级路径全走一遍——真机上「restrict 不生效」这种情况
 * 没法自然出现，只能在这里造。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { OWN_TOOLS, TURN_PROFILES, allowsInTurn, isolateTools } from '../agent/isolation.mjs';
import { apply as applyAgent, inject as agentInject } from '../agent/index.js';
import { apply as applyWatch, inject as watchInject } from '../agent/watch.js';

/** 造一个假 tools 服务：definitions 返回给定工具，restrict/guard 的行为可注入。 */
function fakeTools({ visible, restrictThrows = false, withRestrict = true, withGuard = true }) {
    const state = { restricted: undefined, guard: undefined };
    const tools = {
        definitions: () => visible.map((name) => ({ name })),
    };
    if (withRestrict) {
        tools.restrict = (filter) => {
            if (restrictThrows)
                throw new Error('restrict failed');
            state.restricted = filter;
        };
    }
    if (withGuard) {
        tools.guard = (fn) => { state.guard = fn; };
    }
    return { tools, state };
}

test('agent 两个插件静态 inject tools/workingDirectory，并在 apply 的 ctx 上注册全部工具', () => {
    assert.deepEqual(agentInject, ['tools', 'workingDirectory']);
    assert.deepEqual(watchInject, ['tools', 'workingDirectory']);

    const registered = [];
    const tools = {
        definitions: () => [{ name: 'working_directory' }],
        register(definition) { registered.push(definition.name); return () => {}; },
        restrict() {},
        guard() {},
    };
    const ctx = {
        tools,
        workingDirectory: { ensure: async () => '/tmp' },
        logger: { info() {}, warn() {}, error() {} },
        inject() {},
        on() {},
    };
    applyAgent(ctx);
    assert.equal(registered.length, OWN_TOOLS.length);
    assert.ok(registered.includes('world'));
    assert.ok(registered.includes('memory_find'));

    const watchRegistered = [];
    const watchTools = {
        ...tools,
        register(definition) { watchRegistered.push(definition.name); return () => {}; },
    };
    applyWatch({ ...ctx, tools: watchTools });
    assert.deepEqual(watchRegistered, ['world_overview', 'read_agent', 'chronicle_append']);
});

test('watch world_overview 的输出是 lossless JSON：缺失的事件字段不得留 undefined', async () => {
    const root = mkdtempSync(join(tmpdir(), 'zw-watch-output-'));
    try {
        mkdirSync(join(root, 'watch', 'workspace'), { recursive: true });
        const home = join(root, 'worlds', 'default', 'homes', 'a');
        mkdirSync(home, { recursive: true });
        writeFileSync(join(home, 'agent.json'), JSON.stringify({ id: 'a', name: 'A' }));
        writeFileSync(join(root, 'worlds', 'default', 'presence.json'), JSON.stringify({ a: { place: 'home-a' } }));
        writeFileSync(join(root, 'worlds', 'default', 'events.jsonl'), [
            JSON.stringify({ at: new Date().toISOString(), kind: 'turn/open', agent: 'a', place: 'home-a' }),
            JSON.stringify({ at: new Date().toISOString(), kind: 'arrive', agent: 'a' }),
        ].join('\n') + '\n');

        const defs = [];
        const tools = {
            definitions: () => [],
            register(definition) { defs.push(definition); return () => {}; },
            restrict() {},
            guard() {},
        };
        const ctx = {
            tools,
            workingDirectory: { ensure: async () => join(root, 'watch', 'workspace') },
            logger: { info() {}, warn() {}, error() {} },
            inject() {},
            on() {},
        };
        applyWatch(ctx);
        const overview = defs.find((def) => def.name === 'world_overview');
        const result = await overview.execute({}, { agent: {} });
        assert.deepEqual(result, JSON.parse(JSON.stringify(result)));
        assert.ok(result.recentEvents.every((event) => event.to === null || typeof event.to === 'string'));
        assert.ok(result.recentEvents.every((event) => event.place === null || typeof event.place === 'string'));
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('观察者花费按次留档：记下每次的模型与时刻，跨峰谷折算才可能对得上', () => {
    const root = mkdtempSync(join(tmpdir(), 'zw-watch-spend-'));
    const saved = [];
    try {
        mkdirSync(join(root, 'watch', 'workspace'), { recursive: true });
        const handlers = {};
        const ctx = {
            tools: { definitions: () => [], register: () => () => {}, restrict() {}, guard() {} },
            workingDirectory: { ensure: async () => join(root, 'watch', 'workspace') },
            logger: { info() {}, warn() {}, error() {} },
            inject() {},
            on(name, fn) { handlers[name] = fn; },
        };
        applyWatch(ctx);
        const emit = handlers['session/event'];
        assert.equal(typeof emit, 'function', '必须订阅 session/event');

        const session = { header: { cwd: join(root, 'watch', 'workspace') } };
        emit(session, {
            type: 'assistant/message',
            time: Date.parse('2026-12-17T01:00:00.000Z'),
            data: {
                usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0 },
                source: { kind: 'model', provider: 'p', model: 'deepseek-v4.1-flash' },
            },
        });
        emit(session, {
            type: 'assistant/message',
            time: Date.parse('2026-12-17T06:00:00.000Z'),
            data: {
                usage: { inputTokens: 5, outputTokens: 1, cacheReadTokens: 3 },
                source: { kind: 'model', provider: 'p', model: 'deepseek-v4.1-pro' },
            },
        });

        const file = join(root, 'data', 'watch-spend.json');
        const spend = JSON.parse(readFileSync(file, 'utf8'));
        assert.equal(spend.calls, 2);
        assert.equal(spend.calls_detail.length, 2);
        assert.deepEqual(spend.calls_detail.map((c) => c.model), ['deepseek-v4.1-flash', 'deepseek-v4.1-pro']);
        assert.deepEqual(spend.calls_detail.map((c) => c.at), ['2026-12-17T01:00:00.000Z', '2026-12-17T06:00:00.000Z']);
        assert.equal(spend.calls_detail[1].cacheReadTokens, 3);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('restrict 生效：继承的工具全隐，复核通过', () => {
    const { tools, state } = fakeTools({ visible: [...OWN_TOOLS, 'bash', 'read_file_host', 'run_code'] });
    const result = isolateTools({ tools });
    assert.deepEqual(state.restricted, { deny: ['bash', 'read_file_host', 'run_code'] }, '只 deny 宿主工具，不能把自家工具也藏掉');
    assert.equal(result.mode, 'restrict');
    assert.equal(result.verified, true);
    assert.equal(result.guarded, true);
    assert.equal(typeof state.guard, 'function');
    assert.deepEqual(result.leaked, []);
    assert.equal(result.inherited, 3);
});

test('restrict 抛错时退到 guard，执行期仍拒绝宿主工具', () => {
    const { tools, state } = fakeTools({ visible: [...OWN_TOOLS, 'bash'], restrictThrows: true });
    const result = isolateTools({ tools });
    assert.equal(result.mode, 'guard');
    assert.equal(result.verified, true);
    assert.equal(result.guarded, true);
    assert.equal(result.leaked.includes('bash'), false);
    assert.equal(state.guard({ name: 'bash' }), '这个世界里没有这个工具');
    assert.equal(state.guard({ name: 'world' }), undefined);
});

test('没有 restrict：退到 guard，执行期拒绝非自家工具', () => {
    const { tools, state } = fakeTools({ visible: ['bash'], withRestrict: false });
    const result = isolateTools({ tools });
    assert.equal(result.mode, 'guard');
    assert.equal(result.guarded, true);
    assert.equal(typeof state.guard, 'function');
    assert.equal(state.guard({ name: 'bash' }), '这个世界里没有这个工具');
    assert.equal(state.guard({ name: 'world' }), undefined);
});

test('两者都没有：mode=none，泄漏清单就是全部继承工具', () => {
    const { tools } = fakeTools({ visible: [...OWN_TOOLS, 'bash', 'web_search'], withRestrict: false, withGuard: false });
    const result = isolateTools({ tools });
    assert.equal(result.mode, 'none');
    assert.equal(result.verified, false);
    assert.equal(result.guarded, false);
    assert.deepEqual(result.leaked, ['bash', 'web_search']);
    assert.equal(result.inherited, 2);
});

test('只有自家工具时也照样收紧（为将来注册的工具兜底）', () => {
    const { tools, state } = fakeTools({ visible: OWN_TOOLS });
    const result = isolateTools({ tools });
    assert.deepEqual(state.restricted, { deny: [] });
    assert.equal(result.inherited, 0);
    assert.equal(result.verified, true);
});

test('definitions 抛错时不炸，按「看不见继承工具」处理', () => {
    const tools = {
        definitions: () => { throw new Error('boom'); },
        restrict: () => {},
        get: () => undefined,
    };
    const result = isolateTools({ tools });
    assert.equal(result.mode, 'restrict');
    assert.equal(result.inherited, 0);
    assert.equal(result.verified, true);
});

// ---------- T06：按回合裁工具 ----------

test('allowsInTurn：日结只留日记相关，slot 全量', () => {
    assert.equal(allowsInTurn('read_diary', 'summary'), true);
    assert.equal(allowsInTurn('write_file', 'summary'), true);
    assert.equal(allowsInTurn('world', 'summary'), false);
    assert.equal(allowsInTurn('town_message', 'summary'), false);
    assert.equal(allowsInTurn('moments', 'summary'), false);
    // 不认识的回合 / 没回合信息 → 放行（宁可多发，不可少发）
    assert.equal(allowsInTurn('world', 'slot'), true);
    assert.equal(allowsInTurn('world', 'manual'), true);
    assert.equal(allowsInTurn('world', undefined), true);
});

test('allowsInTurn：用户回合去掉 world（必然 USER_TURN）', () => {
    assert.equal(allowsInTurn('world', 'user'), false);
    assert.equal(allowsInTurn('read_file', 'user'), true);
    assert.equal(allowsInTurn('post', 'user'), true);
});

test('TURN_PROFILES 里的工具都在 OWN_TOOLS 里（别写错名字）', () => {
    for (const [kind, list] of Object.entries(TURN_PROFILES)) {
        for (const name of list)
            assert.ok(OWN_TOOLS.includes(name), `${kind} 里有不存在的工具：${name}`);
    }
});
