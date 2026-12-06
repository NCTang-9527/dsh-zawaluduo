/**
 * 回合摘要的单元测试（node:test，零依赖）。
 *
 * T4.1 的全部逻辑都在一个纯函数里，所以这里钉住四件事：
 *   1. **窗口**——回合会拖到下一拍，窗口外的动作（别人的、上一拍的）不能混进来；
 *   2. **不跨人**——别人的走动、别人的买卖不能算进她的账；
 *   3. **空回合**——落盘要写「你没做什么」，但注入要跳过；
 *   4. **切片**——摘要短，注入还有 200 字上限。
 *
 * 跑：node --test --test-isolation=none tests/turn-summary.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    SUMMARY_INJECT_LIMIT, SUMMARY_KINDS, buildTurnFacts, isIdleTurn,
    packForPrompt, readSummaryForPrompt, renderSummaryForPrompt, renderTurnSummary,
    summaryLabel, summaryName, turnWindow,
} from '../plugin/lib/turn-summary.mjs';

const DAY = '2026-12-06';
const TURN = {
    id: 'jingjing',
    day: DAY,
    kind: 'slot',
    slot: '12:30',
    slotIndex: 2,
    slotKey: `${DAY}@12:30`,
    openedAt: `${DAY}T04:30:00.000Z`,
    closedAt: `${DAY}T04:33:00.000Z`,
    ap: 3,
    place: 'rice-shop',
};

const PLACES = { 'rice-shop': '粮店', dock: '码头', 'home-jingjing': '鲸鲸的家' };
const placeName = (id) => PLACES[id] ?? id;

const AT = (offsetMinutes) => new Date(Date.parse(TURN.openedAt) + offsetMinutes * 60000).toISOString();

const EVENTS = [
    // 窗口内：她走到粮店、在粮店说话、寄了信
    { kind: 'arrive', agent: 'jingjing', place: 'rice-shop', at: AT(1) },
    { kind: 'talk', from: 'jingjing', to: 'probeagent', place: 'rice-shop', at: AT(2) },
    { kind: 'letter', from: 'jingjing', to: 'probeagent', at: AT(2.5) },
    // 窗口内：别人的动作（不能算进她）
    { kind: 'arrive', agent: 'probeagent', place: 'dock', at: AT(1.5) },
    { kind: 'turn/close', agent: 'probeagent', reason: 'model', at: AT(2.2) },
    // 窗口外：上一拍 / 下一拍
    { kind: 'arrive', agent: 'jingjing', place: 'dock', at: `${DAY}T03:00:00.000Z` },
    { kind: 'arrive', agent: 'jingjing', place: 'dock', at: `${DAY}T06:00:00.000Z` },
];

const LEDGER = [
    { kind: 'buy', agent: 'jingjing', item: 'rice', qty: 1, cost: 5, at: AT(1.2) },
    { kind: 'buy', agent: 'probeagent', item: 'rice', qty: 2, cost: 10, at: AT(1.3) },
    { kind: 'buy', agent: 'jingjing', item: 'rice', qty: 1, cost: 5, at: `${DAY}T06:10:00.000Z` },
    { kind: 'allowance', agent: 'jingjing', amount: 10, days: 1, at: AT(0.5) },
];

const INBOX = [
    { from: 'probeagent', kind: 'talk', text: '米够不够', read: true, readAt: AT(2.1) },
    { from: 'probeagent', kind: 'talk', text: '还在吗', read: false, at: AT(2.2) },
    { from: 'probeagent', kind: 'letter', text: '旧信', read: true, readAt: `${DAY}T01:00:00.000Z` },
];

const STATUS = { rice: 3, money: 20, stamps: 2 };

function facts(overrides = {}) {
    return buildTurnFacts({
        turn: TURN,
        events: EVENTS,
        ledger: LEDGER,
        inbox: INBOX,
        status: STATUS,
        placeName,
        now: Date.parse(TURN.closedAt),
        ...overrides,
    });
}

// ---------- 窗口与命名 ----------

test('turnWindow：开+关就是窗口；只开没关用 now 补齐', () => {
    const win = turnWindow(TURN);
    assert.equal(win.from, Date.parse(TURN.openedAt));
    assert.equal(win.to, Date.parse(TURN.closedAt));
    const open = turnWindow({ ...TURN, closedAt: undefined }, Date.parse(TURN.closedAt));
    assert.equal(open.to, Date.parse(TURN.closedAt));
});

test('turnWindow：没有 openedAt 就算不出窗口', () => {
    assert.equal(turnWindow({ closedAt: TURN.closedAt }), undefined);
    assert.equal(turnWindow(undefined), undefined);
});

test('summaryName：行动钟用 HHMM，城主小钟用 manual-N', () => {
    assert.equal(summaryName(TURN), `${DAY}-1230.md`);
    assert.equal(summaryName({ ...TURN, slot: '08:00' }), `${DAY}-0800.md`);
    assert.equal(summaryName({ ...TURN, kind: 'manual', slotKey: `${DAY}@manual-3` }), `${DAY}-manual-3.md`);
    assert.equal(summaryName({ ...TURN, kind: 'manual', slotKey: undefined }), `${DAY}-manual.md`);
    assert.equal(summaryName({}), undefined);
});

test('summaryName：同一时刻的两次拍不会撞名（真机踩过：14:20 与 14:34 都算第 3 轮）', () => {
    const a = summaryName({ ...TURN, slot: '14:20', slotIndex: 3 });
    const b = summaryName({ ...TURN, slot: '14:34', slotIndex: 3 });
    assert.notEqual(a, b);
    assert.equal(a, `${DAY}-1420.md`);
    assert.equal(b, `${DAY}-1434.md`);
});

test('summaryLabel：第 N 轮 / 城主小钟', () => {
    assert.equal(summaryLabel(TURN), '第 2 轮 12:30');
    assert.equal(summaryLabel({ ...TURN, kind: 'manual' }), '城主小钟 12:30');
});

test('SUMMARY_KINDS：只有行动钟和城主小钟写摘要', () => {
    assert.equal(SUMMARY_KINDS.has('slot'), true);
    assert.equal(SUMMARY_KINDS.has('manual'), true);
    assert.equal(SUMMARY_KINDS.has('summary'), false);
    assert.equal(SUMMARY_KINDS.has('user'), false);
});

// ---------- 提取 ----------

test('buildTurnFacts：只收窗口内、只收她自己的动作', () => {
    const f = facts();
    assert.equal(f.moves.length, 1, '窗口外的两次走动不算，别人的也不算');
    assert.equal(f.moves[0].place, '粮店', '地点要显示成人名');
    assert.equal(f.talks.length, 1);
    assert.equal(f.talks[0].to, 'probeagent');
    assert.equal(f.talks[0].place, '粮店');
    assert.equal(f.letters.length, 1);
    assert.equal(f.buys.length, 1, '别人的买卖、窗口外的买卖都不算');
    assert.equal(f.buys[0].cost, 5);
    assert.equal(f.received.length, 1, '只数这一轮读到的（readAt 在窗口内）');
});

test('buildTurnFacts：没有窗口就返回 undefined，不瞎猜', () => {
    assert.equal(buildTurnFacts({ turn: { day: DAY, id: 'x' } }), undefined);
    assert.equal(buildTurnFacts({}), undefined);
});

test('buildTurnFacts：地点解析失败就原样用 id', () => {
    const f = buildTurnFacts({
        turn: TURN,
        events: [{ kind: 'arrive', agent: 'jingjing', place: 'unknown-place', at: AT(1) }],
        now: Date.parse(TURN.closedAt),
    });
    assert.equal(f.moves[0].place, 'unknown-place');
});

test('buildTurnFacts：坏时间戳不炸，只是不进窗口', () => {
    const f = buildTurnFacts({
        turn: TURN,
        events: [{ kind: 'arrive', agent: 'jingjing', place: 'dock', at: '不是时间' }],
        ledger: [{ kind: 'buy', agent: 'jingjing', item: 'rice', qty: 1, cost: 5 }],
        now: Date.parse(TURN.closedAt),
    });
    assert.equal(f.moves.length, 0);
    assert.equal(f.buys.length, 0);
});

// ---------- 落盘版 ----------

test('renderTurnSummary：四行，第二人称，带余额', () => {
    const text = renderTurnSummary(facts());
    assert.match(text, /^# 第 2 轮 12:30/);
    assert.match(text, /你去了粮店/);
    assert.match(text, /买了 米 1 袋（¥5）/);
    assert.match(text, /在粮店跟 probeagent 说了话/);
    assert.match(text, /给 probeagent 寄了信/);
    assert.match(text, /读到 1 条留言（probeagent）/);
    assert.match(text, /这一轮还剩 3 点行动值；现在米 3 袋、钱 ¥20、邮票 2 张/);
});

test('renderTurnSummary：同一个人同一地点说多次，合成一句', () => {
    const f = buildTurnFacts({
        turn: TURN,
        events: [
            { kind: 'talk', from: 'jingjing', to: 'probeagent', place: 'dock', at: AT(1) },
            { kind: 'talk', from: 'jingjing', to: 'probeagent', place: 'dock', at: AT(2) },
            { kind: 'talk', from: 'jingjing', to: 'probeagent', place: 'rice-shop', at: AT(3) },
        ],
        status: STATUS,
        placeName,
        now: Date.parse(TURN.closedAt),
    });
    const text = renderTurnSummary(f);
    assert.match(text, /在码头跟 probeagent 说了 2 次话/);
    assert.match(text, /在粮店跟 probeagent 说了话/);
    assert.equal((text.match(/跟 probeagent/g) ?? []).length, 2, '码头合成一句，粮店另算一句');
});

test('renderTurnSummary：空回合也写，但写的是「你没做什么」', () => {
    const f = buildTurnFacts({
        turn: TURN,
        events: [],
        ledger: [],
        inbox: [],
        status: STATUS,
        placeName,
        now: Date.parse(TURN.closedAt),
    });
    assert.equal(isIdleTurn(f), true);
    const text = renderTurnSummary(f);
    assert.match(text, /这一轮你没做什么，在粮店待着/);
});

test('renderTurnSummary：走两个地方用「走了」', () => {
    const f = buildTurnFacts({
        turn: TURN,
        events: [
            { kind: 'arrive', agent: 'jingjing', place: 'rice-shop', at: AT(1) },
            { kind: 'arrive', agent: 'jingjing', place: 'dock', at: AT(2) },
        ],
        status: STATUS,
        placeName,
        now: Date.parse(TURN.closedAt),
    });
    assert.match(renderTurnSummary(f), /你走了粮店、码头/);
});

// ---------- 注入版 ----------

test('renderSummaryForPrompt：两行以内，不带余额和留言', () => {
    const text = renderSummaryForPrompt(facts());
    assert.equal(text.split('\n').length, 2);
    assert.match(text, /^【你上一轮】第 2 轮 12:30/);
    assert.ok(!text.includes('留言'));
    assert.ok(!text.includes('¥20'));
});

test('renderSummaryForPrompt：空回合返回空串（注入跳过，但落盘那份还在）', () => {
    const f = buildTurnFacts({ turn: TURN, status: STATUS, placeName, now: Date.parse(TURN.closedAt) });
    assert.equal(renderSummaryForPrompt(f), '');
    assert.ok(renderTurnSummary(f).length > 0);
});

// ---------- 打包注入 ----------

test('packForPrompt：从最新的往回拿，超过上限就停', () => {
    const items = [
        { name: 'a', text: 'A'.repeat(100) },
        { name: 'b', text: 'B'.repeat(100) },
    ];
    assert.equal(packForPrompt(items, 200), 'B'.repeat(100), '第二个装不下，只带最新那份');
    assert.equal(packForPrompt(items, 300), `${'A'.repeat(100)}\n${'B'.repeat(100)}`, '放得下就都带，旧的在前');
});

test('packForPrompt：空数组、坏条目都安全', () => {
    assert.equal(packForPrompt([]), '');
    assert.equal(packForPrompt(undefined), '');
    assert.equal(packForPrompt([{ text: '' }, null, {}]), '');
    assert.equal(SUMMARY_INJECT_LIMIT, 200);
});

// ---------- 从落盘文件回到注入文本 ----------

test('readSummaryForPrompt：取标题和动作那一行，丢掉留言与余额', () => {
    const text = '# 第 2 轮 12:30\n你去了粮店；买了 米 1 袋（¥5）。\n读到 1 条留言（probeagent）。\n这一轮还剩 3 点行动值；现在米 3 袋、钱 ¥20、邮票 2 张。';
    assert.equal(readSummaryForPrompt(text), '【你上一轮】第 2 轮 12:30\n你去了粮店；买了 米 1 袋（¥5）。');
});

test('readSummaryForPrompt：空回合的落盘不注入', () => {
    const text = '# 第 2 轮 12:30\n这一轮你没做什么，在粮店待着。\n这一轮还剩 10 点行动值；现在米 3 袋、钱 ¥20、邮票 2 张。';
    assert.equal(readSummaryForPrompt(text), '');
});

test('readSummaryForPrompt：坏输入返回空串', () => {
    assert.equal(readSummaryForPrompt(''), '');
    assert.equal(readSummaryForPrompt('# 只有标题'), '');
    assert.equal(readSummaryForPrompt(undefined), '');
});
