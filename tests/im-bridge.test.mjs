/**
 * IM 中转桥的纯逻辑与运行时测试。
 * 全部零网络、零 DSH、零模型调用：IM 服务 / runUserTurn / 会话事件 / 发送都用假依赖。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
    IM_BRIDGE_INPUT_MAX_CHARS, IM_BRIDGE_REPLY_MAX_CHARS, IM_BRIDGE_TIMEOUT_DEFAULT_MS,
    applyImBridgeAction, clipImReply, contentText, createImBridgeRuntime, findTurnReply,
    imBridgeFailureNotice, imReplyOperationId, normalizeImBridgeConfig, normalizeImBridgeState,
    parseImBridgeConfigText, parseImChatKey, pickImBinding, pruneImBridgeState,
    serializeImBridgeConfig, summarizeImBridgeRecord,
} from '../plugin/lib/im-bridge.mjs';

const CHAT = 'lark:cli_test|oc_chat1';
const USER = 'ou_owner';

function enabledConfig(overrides = {}) {
    return normalizeImBridgeConfig({
        enabled: true,
        replyTimeoutMs: 5000,
        bindings: [{ chatKey: CHAT, world: 'default', agent: 'jingjing', users: [USER] }],
        ...overrides,
    });
}

function fakeEvent(overrides = {}) {
    const message = {
        key: 'lark:cli_test|m1',
        chat: { key: CHAT },
        sender: { id: USER, self: false },
        text: '  你好  ',
        via: 'platform',
        ...overrides.message,
    };
    return { message, ...overrides.event };
}

/** 造一个能跑 createImBridgeRuntime 的假世界：时钟靠 sleep 推进。 */
function runtimeHarness({ config = enabledConfig(), targetOk = true, runResult, snapshots = [], state: initial = {} } = {}) {
    const clock = { t: 1_000_000 };
    let state = JSON.parse(JSON.stringify(initial));
    const calls = { run: [], send: [], snapshot: 0, writes: 0 };
    const runtime = createImBridgeRuntime({
        readConfig: () => config,
        readState: () => JSON.parse(JSON.stringify(state)),
        writeState: (next) => { state = JSON.parse(JSON.stringify(next)); calls.writes += 1; },
        now: () => clock.t,
        sleep: async (ms) => { clock.t += ms; },
        log: () => {},
        resolveTarget: () => (targetOk ? { ok: true } : { ok: false, reason: 'not-primary' }),
        runUserTurn: async (world, agent, text, options) => {
            calls.run.push([world, agent, text, options]);
            if (typeof runResult === 'function')
                return runResult(world, agent, text, options);
            return runResult ?? { ok: true, sessionId: 's-1', beforeSeq: 100, prompt: 'P' };
        },
        snapshotEvents: (sessionId) => {
            calls.snapshot += 1;
            return typeof snapshots === 'function' ? snapshots(sessionId, calls.snapshot) : snapshots;
        },
        sendReply: async (input) => { calls.send.push(input); return { status: 'confirmed' }; },
        pollMs: 250,
    });
    return { runtime, calls, getState: () => state, clock };
}

function doneEvents(prompt, reply = '最后一句回信') {
    return [
        { seq: 99, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
        { seq: 100, type: 'turn/start', data: { turn: 2 } },
        { seq: 101, type: 'user/message', data: { content: [{ type: 'text', text: prompt }] } },
        { seq: 102, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '想一想。' }, { type: 'tool-call', name: 'read_diary' }] } } },
        { seq: 103, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: reply }] } } },
        { seq: 104, type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } },
    ];
}

test('parseImChatKey：bot|chat 拆分；空、无分隔、带空白都无效', () => {
    assert.deepEqual(parseImChatKey('lark:cli_x|oc_y'), { bot: 'lark:cli_x', chat: 'oc_y', key: 'lark:cli_x|oc_y' });
    assert.deepEqual(parseImChatKey('qq:123|group9'), { bot: 'qq:123', chat: 'group9', key: 'qq:123|group9' });
    for (const bad of ['', 'no-bar', '|x', 'x|', ' lark:x|oc', 'lark:x|oc y', null, 42])
        assert.equal(parseImChatKey(bad), undefined, String(bad));
});

test('normalizeImBridgeConfig：默认关闭；坏条目跳过并写 errors；空 users、重复 chatKey、坏超时都拒', () => {
    const off = normalizeImBridgeConfig(undefined);
    assert.equal(off.enabled, false);
    assert.deepEqual(off.bindings, []);
    assert.equal(off.replyTimeoutMs, IM_BRIDGE_TIMEOUT_DEFAULT_MS);

    const cfg = normalizeImBridgeConfig({
        enabled: true,
        replyTimeoutMs: 1000,
        bindings: [
            { chatKey: CHAT, world: 'default', agent: 'jingjing', users: [' ou_owner ', 'ou_owner'] },
            { chatKey: CHAT, world: 'default', agent: 'other', users: [USER] },
            { chatKey: 'bad', world: 'default', agent: 'jingjing', users: [USER] },
            { chatKey: 'lark:cli_test|oc_chat2', world: 'default', agent: 'jingjing', users: [] },
            { chatKey: 'lark:cli_test|oc_chat3', world: '../x', agent: 'jingjing', users: [USER] },
            null,
        ],
    });
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.bindings.length, 1);
    assert.deepEqual(cfg.bindings[0].users, ['ou_owner']);
    assert.equal(cfg.bindings[0].bot, 'lark:cli_test');
    assert.equal(cfg.bindings[0].chat, 'oc_chat1');
    assert.ok(cfg.errors.length >= 5, `应有坏条目说明，实际 ${JSON.stringify(cfg.errors)}`);
    assert.ok(cfg.errors.some((line) => line.includes('重复')));
    assert.ok(cfg.errors.some((line) => line.includes('users')));

    const timeout = normalizeImBridgeConfig({ replyTimeoutMs: 10, bindings: [] });
    assert.equal(timeout.replyTimeoutMs, IM_BRIDGE_TIMEOUT_DEFAULT_MS);
    assert.ok(timeout.errors.some((line) => line.includes('replyTimeoutMs')));
});

test('parseImBridgeConfigText：空文本 = 未启用；坏 JSON 变 errors；BOM 可读', () => {
    assert.equal(parseImBridgeConfigText('').enabled, false);
    const bad = parseImBridgeConfigText('{oops');
    assert.equal(bad.enabled, false);
    assert.ok(bad.errors[0].includes('不是合法 JSON'));
    const good = parseImBridgeConfigText('\uFEFF' + JSON.stringify({ enabled: true, bindings: [{ chatKey: CHAT, world: 'default', agent: 'jingjing', users: [USER] }] }));
    assert.equal(good.enabled, true);
    assert.equal(good.bindings.length, 1);
});

test('pickImBinding：开关、绑定、发信人白名单三道门，前后顺序给得出原因', () => {
    const cfg = enabledConfig();
    assert.equal(pickImBinding(cfg, { chatKey: CHAT, userId: USER }).ok, true);
    assert.equal(pickImBinding(cfg, { chatKey: CHAT, userId: 'ou_stranger' }).reason, 'sender-not-allowed');
    assert.equal(pickImBinding(cfg, { chatKey: 'lark:cli_test|oc_other', userId: USER }).reason, 'no-binding');
    assert.equal(pickImBinding(enabledConfig({ enabled: false }), { chatKey: CHAT, userId: USER }).reason, 'disabled');
    const withDisabledBinding = normalizeImBridgeConfig({
        enabled: true,
        bindings: [{ chatKey: CHAT, world: 'default', agent: 'jingjing', users: [USER], enabled: false }],
    });
    assert.equal(pickImBinding(withDisabledBinding, { chatKey: CHAT, userId: USER }).reason, 'no-binding');
});

test('findTurnReply：只认我们那条 user/message；取最后一段 assistant 文本；排队中=in-progress', () => {
    const prompt = '完整唤醒词（含时间与记忆）';
    const events = doneEvents(prompt, '这是最后回信');
    assert.deepEqual(findTurnReply(events, { beforeSeq: 100, prompt }), {
        state: 'done', reply: '这是最后回信', texts: ['想一想。', '这是最后回信'], reason: 'completed',
    });
    assert.equal(findTurnReply(events, { beforeSeq: 100, prompt: '不是我的' }).state, 'not-started');
    assert.equal(findTurnReply(events.slice(0, 3), { beforeSeq: 100, prompt }).state, 'in-progress');
    assert.equal(findTurnReply(events, { beforeSeq: 105, prompt }).state, 'not-started', 'beforeSeq 之后才找');
    assert.equal(findTurnReply(null, { beforeSeq: 0, prompt }).state, 'not-started');
});

test('findTurnReply：同 beforeSeq 里先来一个别人的回合，也不能把别人的文本当回信', () => {
    const prompt = '我的唤醒词';
    const events = [
        { seq: 100, type: 'turn/start', data: { turn: 7 } },
        { seq: 101, type: 'user/message', data: { content: [{ type: 'text', text: '定时回合的提示' }] } },
        { seq: 102, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '我去码头了。' }] } } },
        { seq: 103, type: 'turn/end', data: { turn: 7, reason: { kind: 'completed' } } },
        { seq: 104, type: 'turn/start', data: { turn: 8 } },
        { seq: 105, type: 'user/message', data: { content: [{ type: 'text', text: prompt }] } },
        { seq: 106, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '回你的信。' }] } } },
        { seq: 107, type: 'turn/end', data: { turn: 8, reason: { kind: 'completed' } } },
    ];
    const found = findTurnReply(events, { beforeSeq: 100, prompt });
    assert.equal(found.state, 'done');
    assert.equal(found.reply, '回你的信。');
    assert.deepEqual(found.texts, ['回你的信。']);
});

test('clipImReply：不超限不改；超限截断加说明且不切断代理对', () => {
    assert.equal(clipImReply('  正常一句话 '), '正常一句话');
    const long = '字'.repeat(IM_BRIDGE_REPLY_MAX_CHARS + 10);
    const cut = clipImReply(long);
    assert.ok(cut.length <= IM_BRIDGE_REPLY_MAX_CHARS + 20);
    assert.ok(cut.endsWith('…（后面省略）'));
    const emoji = '😀'.repeat(IM_BRIDGE_REPLY_MAX_CHARS + 1);
    const emojiCut = clipImReply(emoji, 3);
    assert.equal(emojiCut, '😀…（后面省略）', '第 3 个 UTF-16 单元是代理对的一半，应退一格');
});

test('imReplyOperationId：同 messageKey 稳定、不同 key 不同；形是 zawaluduo:reply:<32 hex>', () => {
    const a = imReplyOperationId('lark:cli|m1');
    assert.equal(a, imReplyOperationId('lark:cli|m1'));
    assert.notEqual(a, imReplyOperationId('lark:cli|m2'));
    assert.match(a, /^zawaluduo:reply:[0-9a-f]{32}$/);
});

test('imBridgeFailureNotice：常见失败给中文括号提示；未知码不漏内部对象', () => {
    assert.ok(imBridgeFailureNotice('GATEWAY_DOWN').includes('网关'));
    assert.ok(imBridgeFailureNotice('NO_EXTERNAL_CHANNEL').includes('主 agent'));
    assert.ok(imBridgeFailureNotice(undefined).startsWith('（没送到：'));
});

test('applyImBridgeAction：bind 新增/替换，unbind，set-enabled；坏输入不写', () => {
    const start = { enabled: false, bindings: [] };
    const bound = applyImBridgeAction(start, { action: 'bind', chatKey: CHAT, world: 'default', agent: 'jingjing', users: [USER] });
    assert.equal(bound.ok, true);
    assert.equal(bound.config.enabled, false, 'bind 不偷偷改总开关');
    assert.equal(bound.config.bindings.length, 1);

    const enabled = applyImBridgeAction(bound.config, { action: 'set-enabled', enabled: true });
    assert.equal(enabled.ok, true);
    assert.equal(enabled.config.enabled, true);

    const replaced = applyImBridgeAction(enabled.config, { action: 'bind', chatKey: CHAT, world: 'default', agent: 'probeagent', users: ['u2'] });
    assert.equal(replaced.config.bindings.length, 1);
    assert.equal(replaced.config.bindings[0].agent, 'probeagent');
    assert.deepEqual(replaced.config.bindings[0].users, ['u2']);

    assert.equal(applyImBridgeAction(enabled.config, { action: 'bind', chatKey: CHAT, world: 'default', agent: 'jingjing', users: [] }).ok, false);
    const gone = applyImBridgeAction(enabled.config, { action: 'unbind', chatKey: CHAT });
    assert.equal(gone.ok, true);
    assert.equal(gone.config.bindings.length, 0);
    assert.equal(applyImBridgeAction(enabled.config, { action: 'what' }).ok, false);
    assert.equal(applyImBridgeAction(start, { action: 'set-enabled', enabled: 'yes' }).ok, false);
});

test('serializeImBridgeConfig → normalize 往返不丢绑定/开关', () => {
    const cfg = enabledConfig();
    const round = normalizeImBridgeConfig(serializeImBridgeConfig(cfg));
    assert.equal(round.enabled, true);
    assert.equal(round.replyTimeoutMs, 5000);
    assert.equal(round.bindings[0].chatKey, CHAT);
    assert.equal(round.bindings[0].world, 'default');
    assert.equal(round.bindings[0].agent, 'jingjing');
    assert.deepEqual(round.bindings[0].users, [USER]);
    assert.equal(round.bindings[0].enabled, true);
});

test('normalizeImBridgeState/prune：坏形状给空账本；超龄与超量会清掉', () => {
    assert.deepEqual(normalizeImBridgeState('nope'), { version: 1, messages: {} });
    const state = normalizeImBridgeState({ messages: {
        old: { status: 'replied', at: 1_000 },
        a: { status: 'replied', at: 9_000 },
        b: { status: 'replied', at: 9_500 },
        c: { status: 'replied', at: 9_800 },
    } });
    pruneImBridgeState(state, { now: 10_000, keepMs: 5_000, max: 2 });
    assert.deepEqual(Object.keys(state.messages).sort(), ['b', 'c']);
    assert.equal(summarizeImBridgeRecord('c', state.messages.c).messageKey, 'c');
});

test('运行时：收信 → runUserTurn(detail) → 等本轮 turn/end → 发最后一段文本 → 记账 replied', async () => {
    const prompt = 'bridge-prompt';
    const events = doneEvents(prompt, '真正回你：今天很好。');
    const h = runtimeHarness({ runResult: { ok: true, sessionId: 's-1', beforeSeq: 100, prompt }, snapshots: events });
    const event = fakeEvent();
    const outcome = await h.runtime.handleMessage(event);
    assert.deepEqual(outcome, { kind: 'handled', by: 'zawaluduo' });
    assert.equal(h.calls.run.length, 1);
    assert.deepEqual(h.calls.run[0].slice(0, 3), ['default', 'jingjing', '你好'], '输入 trim 过');
    assert.deepEqual(h.calls.run[0][3], { waitMs: 0, detail: true });
    assert.equal(h.calls.send.length, 1);
    assert.equal(h.calls.send[0].text, '真正回你：今天很好。');
    assert.equal(h.calls.send[0].chatKey, CHAT);
    assert.equal(h.calls.send[0].messageKey, 'lark:cli_test|m1');
    assert.equal(h.calls.send[0].event, event, '把原始 event 交给 sendReply，能走 reply()');
    const record = h.getState().messages['lark:cli_test|m1'];
    assert.equal(record.status, 'replied');
    assert.equal(record.sendStatus, 'confirmed');
    assert.equal(record.reply, '真正回你：今天很好。');
    assert.equal(record.prompt, undefined, '结束后不把长篇 prompt 留在账本里');
});

test('运行时：同一条消息重投 → 不再叫醒/不再发；返回 handled', async () => {
    const prompt = 'bridge-prompt';
    const h = runtimeHarness({ runResult: { ok: true, sessionId: 's-1', beforeSeq: 100, prompt }, snapshots: doneEvents(prompt) });
    await h.runtime.handleMessage(fakeEvent());
    const runAfterFirst = h.calls.run.length;
    const sendAfterFirst = h.calls.send.length;
    assert.deepEqual(await h.runtime.handleMessage(fakeEvent()), { kind: 'handled', by: 'zawaluduo' });
    assert.equal(h.calls.run.length, runAfterFirst, '重投不得再叫醒（不重复花钱）');
    assert.equal(h.calls.send.length, sendAfterFirst, '已完成的消息不重发');
});

test('运行时：没绑定/发信人不在白名单/未启用/非 primary → 不接手，交给 next（undefined）', async () => {
    const h1 = runtimeHarness({ config: enabledConfig() });
    assert.equal(await h1.runtime.handleMessage(fakeEvent({ message: { sender: { id: 'ou_other', self: false } } })), undefined);
    assert.equal(await h1.runtime.handleMessage(fakeEvent({ message: { chat: { key: 'lark:cli_test|oc_other' } } })), undefined);
    const h2 = runtimeHarness({ config: enabledConfig({ enabled: false }) });
    assert.equal(await h2.runtime.handleMessage(fakeEvent()), undefined);
    const h3 = runtimeHarness({ targetOk: false });
    assert.equal(await h3.runtime.handleMessage(fakeEvent()), undefined);
    const h4 = runtimeHarness();
    assert.equal(await h4.runtime.handleMessage(fakeEvent({ message: { command: { name: 'stop', rawInput: '' } } })), undefined, '斜杠命令不碰');
    for (const h of [h1, h2, h3, h4])
        assert.equal(h.calls.run.length, 0);
});

test('运行时：runUserTurn 失败 → 发一条括号提示、记 failed，不重试不叫醒多次', async () => {
    const h = runtimeHarness({ runResult: { ok: false, error: 'GATEWAY_DOWN' } });
    const outcome = await h.runtime.handleMessage(fakeEvent());
    assert.deepEqual(outcome, { kind: 'handled', by: 'zawaluduo' });
    assert.equal(h.calls.run.length, 1);
    assert.equal(h.calls.send.length, 1);
    assert.ok(h.calls.send[0].text.includes('网关'));
    assert.equal(h.getState().messages['lark:cli_test|m1'].status, 'failed');
    assert.equal(h.getState().messages['lark:cli_test|m1'].error, 'GATEWAY_DOWN');
});

test('运行时：等不到 turn/end → 超时记 timeout 并回一句提示（不会无限等）', async () => {
    const prompt = 'bridge-prompt';
    const events = [
        { seq: 100, type: 'turn/start', data: { turn: 2 } },
        { seq: 101, type: 'user/message', data: { content: [{ type: 'text', text: prompt }] } },
    ];
    const h = runtimeHarness({ runResult: { ok: true, sessionId: 's-1', beforeSeq: 100, prompt }, snapshots: events });
    await h.runtime.handleMessage(fakeEvent());
    assert.equal(h.getState().messages['lark:cli_test|m1'].status, 'timeout');
    assert.ok(h.clock.t >= 1_000_000 + 5000, '走满 replyTimeoutMs 才超时');
    assert.equal(h.calls.send.length, 1);
    assert.ok(h.calls.send[0].text.includes('还没回完'));
});

test('运行时：本轮没有文字 → 发给括号提示，记 no-reply（不会静默消失）', async () => {
    const prompt = 'bridge-prompt';
    const events = [
        { seq: 100, type: 'turn/start', data: { turn: 2 } },
        { seq: 101, type: 'user/message', data: { content: [{ type: 'text', text: prompt }] } },
        { seq: 102, type: 'assistant/message', data: { message: { content: [{ type: 'tool-call', name: 'read_diary' }] } } },
        { seq: 103, type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } },
    ];
    const h = runtimeHarness({ runResult: { ok: true, sessionId: 's-1', beforeSeq: 100, prompt }, snapshots: events });
    await h.runtime.handleMessage(fakeEvent());
    assert.equal(h.getState().messages['lark:cli_test|m1'].status, 'no-reply');
    assert.ok(h.calls.send[0].text.includes('没有回话'));
});

test('运行时：input 截到 2000 字（同 /agent-say 口径）', async () => {
    const prompt = 'P';
    const h = runtimeHarness({ runResult: { ok: true, sessionId: 's-1', beforeSeq: 100, prompt }, snapshots: [] });
    // 上面 runResult 的 prompt 与 events 无关；让快照立刻超时（无事件）。只看 run 的入参。
    const long = '字'.repeat(IM_BRIDGE_INPUT_MAX_CHARS + 50);
    await h.runtime.handleMessage(fakeEvent({ message: { text: long } }));
    assert.equal(h.calls.run[0][2].length, IM_BRIDGE_INPUT_MAX_CHARS);
});

test('运行时：重投一条 started 的旧消息 → 等它自己的回合并补发回复（不叫醒）', async () => {
    const prompt = 'old-prompt';
    const h = runtimeHarness({
        snapshots: doneEvents(prompt, '补发的回信'),
        state: {
            messages: {
                'lark:cli_test|m1': {
                    status: 'started', at: 1_000_000, updatedAt: 1_000_000, chatKey: CHAT,
                    world: 'default', agent: 'jingjing', sessionId: 's-1', beforeSeq: 100, prompt,
                },
            },
        },
    });
    await h.runtime.handleMessage(fakeEvent());
    assert.equal(h.calls.run.length, 0, '重投绝不重新叫醒');
    assert.equal(h.calls.send.length, 1);
    assert.equal(h.calls.send[0].text, '补发的回信');
    assert.equal(h.getState().messages['lark:cli_test|m1'].status, 'replied');
});

test('contentText：只收 text 块，字符串原样，其它块忽略', () => {
    assert.equal(contentText('hi'), 'hi');
    assert.equal(contentText([{ type: 'reasoning', text: '想' }, { type: 'text', text: ' A ' }, ' B ', { type: 'image' }]), 'A \n B');
    assert.equal(contentText(null), '');
});

test('接线契约：apply 末尾 initImBridge；只在 ctx.inject([\'im\']) 里挂 im/message；无 im 时不挂', () => {
    const host = readFileSync(join(import.meta.dirname, '..', 'plugin', 'index.js'), 'utf8');
    assert.ok(host.includes("ctx.inject(['im'], (scoped) => {"), '必须等 im 服务注入再挂，没装 bundle 时不能抛');
    assert.ok(host.includes("scoped.on('im/message', async (event, next) => {"), '只挂 im/message waterfall 监听');
    assert.ok(host.includes('const outcome = await runtime.handleMessage(event);'));
    assert.ok(host.includes('initImBridge(ctx);'), 'apply 里要真的调用 initImBridge');
    assert.ok(host.includes('async function runUserTurn(ctx, world, agent, text, options = {})'));
    assert.ok(host.includes('if (options.detail) {'), 'runUserTurn 要支持 detail（sessionId/beforeSeq/prompt）');
    assert.ok(host.includes("path === '/im-bridge' && method === 'GET'"));
    assert.ok(host.includes("path === '/im-bridge' && method === 'POST'"));
});

test('接线契约：桥不自己 sources.provide，也不把 ctx.im.send 带上 session', () => {
    const host = readFileSync(join(import.meta.dirname, '..', 'plugin', 'index.js'), 'utf8');
    const bridgeBlock = host.slice(host.indexOf('// ---------- IM 中转桥'), host.indexOf('export function apply(ctx) {'));
    assert.ok(!bridgeBlock.includes('sources.provide'), 'connector 已有 im-connector:<botId> 接纳规则；桥不能重复 provide');
    assert.ok(!bridgeBlock.includes('session:'), 'ctx.im.send 不带 session（不受托管会话绑定约束）');
    assert.ok(bridgeBlock.includes('primaryAgentOfWorld(world)'), '必须校验该世界的 primaryAgent');
});
