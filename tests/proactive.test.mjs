/**
 * C 系列：主 agent 主动消息（tell_owner / 主人信箱）的纯逻辑测试。
 *
 * 钉住的口径：
 *   1. 设置归一：坏值回默认；quietHours=[] 可关闭静默时段；
 *   2. 限频：每天上限、最小间隔、静默时段（按北京时间，VM 系统时区是 UTC）；
 *   3. outbox 只认 kind='owner-message'，老 to-lord（无 kind）不受影响；
 *   4. 主人信箱视图：已读、投递状态、新的在前。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    PROACTIVE_DEFAULTS, checkProactive, hhmmInShanghai, inboxView, isQuietHours, localDayOf,
    newOwnerMessageId, normalizeOwnerInboxState, normalizeProactive, ownerChatTargets,
    proactivePromptLine, readOwnerMessages, shiftDay,
} from '../plugin/lib/proactive.mjs';

test('normalizeProactive：默认值、坏值回默认、空数组关闭静默', () => {
    assert.deepEqual(normalizeProactive(undefined), {
        enabled: true, maxPerDay: 3, minIntervalMin: 60, quietHours: ['23:00', '07:00'],
    });
    assert.deepEqual(PROACTIVE_DEFAULTS.quietHours, ['23:00', '07:00']);
    const bad = normalizeProactive({ enabled: false, maxPerDay: 999, minIntervalMin: -5, quietHours: ['25:00', 'x'] });
    assert.equal(bad.enabled, false);
    assert.equal(bad.maxPerDay, 20, 'clamp 到 20');
    assert.equal(bad.minIntervalMin, 0, 'clamp 到 0');
    assert.deepEqual(bad.quietHours, ['23:00', '07:00'], '坏值回默认');
    assert.deepEqual(normalizeProactive({ quietHours: [] }).quietHours, [], '空数组=关闭静默');
    assert.deepEqual(normalizeProactive({ quietHours: null }).quietHours, [], 'null=关闭静默');
    assert.deepEqual(normalizeProactive({ quietHours: '22:30-06:15' }).quietHours, ['22:30', '06:15']);
    assert.equal(normalizeProactive({ maxPerDay: 0 }).maxPerDay, 0);
});

test('isQuietHours：跨午夜与非跨午夜', () => {
    assert.equal(isQuietHours('23:30', ['23:00', '07:00']), true);
    assert.equal(isQuietHours('06:59', ['23:00', '07:00']), true);
    assert.equal(isQuietHours('07:00', ['23:00', '07:00']), false);
    assert.equal(isQuietHours('12:00', ['23:00', '07:00']), false);
    assert.equal(isQuietHours('12:00', ['12:00', '13:00']), true);
    assert.equal(isQuietHours('13:00', ['12:00', '13:00']), false);
    assert.equal(isQuietHours('12:00', []), false);
});

test('hhmmInShanghai：UTC 16:00 = 北京 00:00（静默时段按主人所在地）', () => {
    assert.equal(hhmmInShanghai(new Date('2026-12-24T16:00:00Z')), '00:00');
    assert.equal(hhmmInShanghai(new Date('2026-12-24T04:00:00Z')), '12:00');
});

test('checkProactive：关掉 / 每日上限 / 最小间隔 / 静默时段', () => {
    const noon = new Date('2026-12-24T04:00:00Z'); // 北京 12:00
    const day = localDayOf(noon);
    const mk = (hourLocal) => ({ kind: 'owner-message', at: new Date(noon.getTime() - hourLocal * 3600000).toISOString() });
    // 默认设置，今天还没发过
    assert.deepEqual(checkProactive({ settings: undefined, messages: [], now: noon }), { ok: true, remaining: 3, usedToday: 0 });
    // 关掉
    assert.equal(checkProactive({ settings: { enabled: false }, messages: [], now: noon }).code, 'PROACTIVE_DISABLED');
    // 今天已发 3 条 → 上限
    const three = [{ kind: 'owner-message', at: noon.toISOString() }, mk(1), mk(2)];
    assert.equal(three.every((m) => localDayOf(new Date(m.at)) === day), true);
    const over = checkProactive({ settings: undefined, messages: three, now: noon });
    assert.equal(over.ok, false);
    assert.equal(over.code, 'PROACTIVE_LIMIT');
    // 上限 0 = 不允许主动发
    assert.equal(checkProactive({ settings: { maxPerDay: 0 }, messages: [], now: noon }).code, 'PROACTIVE_LIMIT');
    // 最小间隔：5 分钟前刚发过 → 冷却
    const recent = [{ kind: 'owner-message', at: new Date(noon.getTime() - 5 * 60000).toISOString() }];
    const cool = checkProactive({ settings: undefined, messages: recent, now: noon });
    assert.equal(cool.code, 'PROACTIVE_COOLDOWN');
    assert.match(cool.message, /60 分钟/);
    // 最小间隔为 0 时不管
    assert.equal(checkProactive({ settings: { minIntervalMin: 0 }, messages: recent, now: noon }).ok, true);
    // 静默时段：北京 00:30
    const midnight = new Date('2026-12-24T16:30:00Z');
    assert.equal(checkProactive({ settings: undefined, messages: [], now: midnight }).code, 'QUIET_HOURS');
    assert.equal(checkProactive({ settings: { quietHours: [] }, messages: [], now: midnight }).ok, true);
    // 老 to-lord 记录（没有 kind）不占主动消息配额
    assert.equal(checkProactive({ settings: undefined, messages: [{ text: 'old', at: noon.toISOString() }], now: noon }).ok, true);
});

test('readOwnerMessages：只读 kind=owner-message；老 to-lord 行忽略；坏行跳过', () => {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-proactive-'));
    try {
        const world = 'default';
        const agent = 'jingjing';
        const now = new Date('2026-12-24T04:00:00Z');
        const day = localDayOf(now);
        const dir = join(root, 'worlds', world, 'homes', agent, 'outbox');
        mkdirSync(dir, { recursive: true });
        const lines = [
            JSON.stringify({ text: '给城主的信（老 to-lord，没有 kind）', read: false }),
            'not json',
            JSON.stringify({ kind: 'owner-message', id: 'om-1', at: new Date(now.getTime() - 60000).toISOString(), text: '第一条' }),
            JSON.stringify({ kind: 'owner-message', id: 'om-2', at: now.toISOString(), text: '第二条' }),
        ];
        writeFileSync(join(dir, `${day}.jsonl`), lines.join('\n') + '\n', 'utf8');
        // 昨天的一条
        const y = shiftDay(day, -1);
        writeFileSync(join(dir, `${y}.jsonl`), JSON.stringify({ kind: 'owner-message', id: 'om-0', at: new Date(now.getTime() - 86400000).toISOString(), text: '昨天' }) + '\n', 'utf8');
        const got = readOwnerMessages(root, world, agent, now);
        assert.deepEqual(got.map((m) => m.id), ['om-0', 'om-1', 'om-2'], '按时间升序，含昨天');
        assert.equal(got.every((m) => m.kind === 'owner-message'), true);
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('inboxView：新的在前、已读与投递状态合并；normalizeOwnerInboxState 容错', () => {
    const messages = [
        { id: 'a', at: '2026-12-24T01:00:00Z', text: '早' },
        { id: 'b', at: '2026-12-24T03:00:00Z', text: '午' },
    ];
    const state = normalizeOwnerInboxState({ read: { a: true, junk: 'x' }, delivery: { b: { status: 'sent', at: '2026-12-24T03:00:05Z' } } });
    assert.deepEqual(state.read, { a: true });
    const view = inboxView(messages, state);
    assert.deepEqual(view.map((m) => m.id), ['b', 'a'], '新的在前');
    assert.equal(view[0].delivery.status, 'sent');
    assert.equal(view[1].read, true);
    assert.deepEqual(view[0].delivery, { status: 'sent', at: '2026-12-24T03:00:05Z' });
    assert.deepEqual(inboxView(messages, undefined)[0].delivery, { status: 'pending' });
});

test('ownerChatTargets：只取该世界主 agent 的绑定；proactivePromptLine 关掉时为空', () => {
    const config = { bindings: [
        { world: 'default', agent: 'jingjing', chatKey: 'qq:1|u1' },
        { world: 'default', agent: 'probeagent', chatKey: 'qq:1|u2' },
        { world: 'other', agent: 'jingjing', chatKey: 'qq:1|u3' },
        { world: 'default', agent: 'jingjing', chatKey: 'qq:1|u1' },
    ] };
    assert.deepEqual(ownerChatTargets(config, 'default', 'jingjing'), ['qq:1|u1']);
    assert.match(proactivePromptLine(undefined), /tell_owner/);
    assert.equal(proactivePromptLine({ enabled: false }), '');
    assert.equal(proactivePromptLine({ maxPerDay: 0 }), '');
    assert.ok(newOwnerMessageId(new Date('2026-12-24T04:00:00Z'), () => 0.123456).startsWith('om-'));
});
