/**
 * 二阶 · 编年史（T33 / T34）的纯逻辑测试。
 *
 * 这一层要钉住的是三件「算错了看不出来」的事：
 *   1. 增量窗口——写多了会重写历史，写少了会漏一整天；
 *   2. 锚点与条目切分——升格和 ref 跳转全靠它定位；
 *   3. 证据校验——没有证据的条目必须整条丢弃，不许「看起来像真的」。
 *
 * 跑：node --test --test-isolation=none tests/chronicle.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    anchorOf, alreadyPromoted, appendEntry, buildInput, countEntries, daysInWindow, extractEntry,
    isObserverEntry, isValidTopic, lorePath, nextWindow, parseEntries, promotionBlock, readState, validateEntries,
} from '../plugin/lib/chronicle.mjs';

// ── 增量窗口 ──────────────────────────────────────────────────────────────

test('T33：第一次跑——从最近 7 天里有活动的第一天开始，写到昨天为止', () => {
    const window = nextWindow({
        today: '2026-12-12',
        activityDays: ['2026-12-08', '2026-12-11', '2026-12-12'],
    });
    assert.deepEqual(window, { from: '2026-12-08', to: '2026-12-11' }, '今天不写（还没过完）');
});

test('T33：没有活动记录时回溯 7 天', () => {
    const window = nextWindow({ today: '2026-12-12', activityDays: [] });
    assert.deepEqual(window, { from: '2026-12-05', to: '2026-12-11' });
});

test('T33：有 lastDay 就只写它的下一天起（增量，不重写历史）', () => {
    assert.deepEqual(
        nextWindow({ today: '2026-12-12', lastDay: '2026-12-09' }),
        { from: '2026-12-10', to: '2026-12-11' },
    );
});

test('T33：已经写到昨天 → 没有新东西可写（不生成空文件）', () => {
    assert.equal(nextWindow({ today: '2026-12-12', lastDay: '2026-12-11' }), undefined);
    assert.equal(nextWindow({ today: '2026-12-12', lastDay: '2026-12-12' }), undefined);
    assert.equal(nextWindow({ today: '不是日期', lastDay: '2026-12-01' }), undefined);
});

test('T33：窗口里的每一天', () => {
    assert.deepEqual(daysInWindow({ from: '2026-12-10', to: '2026-12-12' }), ['2026-12-10', '2026-12-11', '2026-12-12']);
    assert.deepEqual(daysInWindow(undefined), []);
});

// ── 锚点与条目 ────────────────────────────────────────────────────────────

test('T33：锚点形状固定，条目切分能把整段原样取出来', () => {
    const markdown = [
        '# 2026-12-11',
        '',
        '## 19:40–20:10 · 鲸鲸 ↔ probeagent',
        '- 起因：在粮店碰上',
        '- 结果：约好明天一起去码头',
        `- 证据：m1.abc123`,
        anchorOf('2026-12-11', 1),
        '',
        '## 08:00–08:30 · 鲸鲸',
        '- 起因：醒来',
        `- 证据：m1.def456`,
        anchorOf('2026-12-11', 2),
    ].join('\n');

    assert.equal(countEntries(markdown), 2);
    const entries = parseEntries(markdown);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].heading, '19:40–20:10 · 鲸鲸 ↔ probeagent');
    assert.equal(entries[0].anchor, '<!-- c:2026-12-11-1 -->');
    assert.match(entries[0].text, /约好明天一起去码头/);

    const one = extractEntry(markdown, '<!-- c:2026-12-11-2 -->');
    assert.equal(one.heading, '08:00–08:30 · 鲸鲸');
    assert.equal(extractEntry(markdown, '<!-- c:2026-12-11-9 -->'), undefined);
});

// ── 输入拼装 ──────────────────────────────────────────────────────────────

test('T33：输入按人分组、按轮列话，并遵守上限', () => {
    const text = buildInput({
        day: '2026-12-11',
        people: ['鲸鲸', 'probeagent'],
        events: [
            { kind: 'arrive', agent: '鲸鲸', place: 'rice-shop' },
            { kind: 'buy', agent: '鲸鲸', item: 'rice', qty: 2, amount: 10 },
            { kind: 'talk', agent: 'probeagent', to: '鲸鲸', place: 'rice-shop' },
        ],
        turns: [{ who: '鲸鲸', text: '今天风大' }],
        limits: { perPerson: 1 },
    });
    assert.match(text, /# 2026-12-11/);
    assert.match(text, /今天在世界里的：鲸鲸、probeagent/);
    assert.match(text, /## 鲸鲸 做了什么/);
    assert.match(text, /- arrive @ rice-shop/, '第一条事件');
    assert.doesNotMatch(text, /rice×2/, 'perPerson 上限生效');
    assert.match(text, /## 说过的话/);
    assert.match(text, /鲸鲸：今天风大/);
});

test('T33：输入超 40k 字符要截断（那是喂模型的，不是存档）', () => {
    const turns = Array.from({ length: 500 }, (_, index) => ({ who: '她', text: '很长的一句话'.repeat(30) + index }));
    const text = buildInput({ day: '2026-12-11', turns, limits: { maxTurns: 500, maxChars: 2000 } });
    assert.ok(text.length <= 2020, `实际 ${text.length}`);
    assert.match(text, /后面截断了/);
});

// ── 证据校验 ──────────────────────────────────────────────────────────────

test('T33：没有证据的条目整条丢弃；证据读不回来的也丢弃', () => {
    const entries = [
        { anchor: '<!-- c:2026-12-11-1 -->', text: '- 证据：m1.good' },
        { anchor: '<!-- c:2026-12-11-2 -->', text: '- 什么都没写' },
        { anchor: '<!-- c:2026-12-11-3 -->', text: '- 证据：m1.bad' },
    ];
    const verify = (ref) => ref === 'm1.good';
    const result = validateEntries(entries, verify);
    assert.equal(result.ok, false);
    assert.equal(result.bad.length, 2);
    assert.equal(result.bad[0].reason, 'no-ref');
    assert.equal(result.bad[1].reason, 'bad-ref');

    assert.equal(validateEntries([entries[0]], verify).ok, true);
    assert.equal(validateEntries([], verify).ok, true, '空输入不算错');
});

test('T33：verify 抛异常也当坏证据（不许因为异常把编造放过去）', () => {
    const result = validateEntries([{ anchor: 'a', text: 'm1.boom' }], () => { throw new Error('磁盘炸了'); });
    assert.equal(result.ok, false);
    assert.equal(result.bad[0].reason, 'bad-ref');
});

// ── 升格（T34） ───────────────────────────────────────────────────────────

test('T34：topic 只允许小写字母/数字/连字符，1–32 位', () => {
    assert.equal(isValidTopic('rice-shop-2026'), true);
    assert.equal(isValidTopic('Rice'), false);
    assert.equal(isValidTopic('a'.repeat(33)), false);
    assert.equal(isValidTopic(''), false);
    assert.equal(isValidTopic('有中文'), false);
    assert.equal(lorePath('rice-shop-2026'), 'lore/rice-shop-2026.md');
    assert.equal(lorePath('bad topic'), undefined);
});

test('T34：升格块带幂等标记，重复升格不再追加', () => {
    const block = promotionBlock({
        day: '2026-12-11',
        anchor: '<!-- c:2026-12-11-1 -->',
        topic: 'rice-shop',
        entry: { heading: '19:40–20:10 · 鲸鲸 ↔ probeagent', text: '## 19:40–20:10 · 鲸鲸 ↔ probeagent\n- 起因：在粮店碰上' },
    });
    assert.ok(block.marker.includes('promoted:2026-12-11'));
    // 锚点必须洗干净再进标记：原始锚点是 `<!-- c:… -->`，直接拼会嵌套注释，
    // 在第一个 `-->` 就断了，标记再也匹配不上（VM 上见过这种畸形标记）。
    assert.equal(block.marker.includes('<!--', 4), false, '标记里不许再出现 <!--');
    assert.equal((block.marker.match(/-->/g) ?? []).length, 1, '只能有一个 --> 收尾');
    assert.match(block.marker, /promoted:2026-12-11-c:2026-12-11-1-rice-shop/);
    assert.match(block.text, /## 2026-12-11 · 19:40–20:10/);
    assert.doesNotMatch(block.text, /^## 19:40/m, '原标题不重复保留');
    assert.equal(alreadyPromoted('', block.marker), false);
    assert.equal(alreadyPromoted(`${block.text}`, block.marker), true);
});

// ── 游标：雾条目不算观察者写过 ──────────────────────────────────────────

test('appendEntry 不推进游标；雾条目不等于观察者交稿（12-23 实测的 NO_WINDOW 回归）', () => {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-chronicle-'));
    try {
        const world = 'default';
        const stateFile = join(root, 'worlds', world, 'chronicle', '.state.json');
        // 行动钟里 logFogOnce 写的雾条目
        const fog = appendEntry({
            root, world,
            entry: { day: '2026-12-23', period: '雾', who: '世界', cause: '世界停摆', middle: '两天', result: '城主驱散了雾' },
        });
        assert.equal(existsSync(stateFile), false, 'appendEntry 不写游标（只由 runChronicle 的 advanceChronicleCursor 推）');
        assert.equal(readState(root, world).lastDay, undefined);
        assert.equal(parseEntries(readFileSync(fog.file, 'utf8')).filter(isObserverEntry).length, 0, '雾条目不算观察者条目');

        // 有雾条目时游标仍在 12-21 → 00:10 的窗口还包含 12-23，不会被 NO_WINDOW 吞掉
        assert.deepEqual(
            nextWindow({ today: '2026-12-24', lastDay: '2026-12-21' }),
            { from: '2026-12-22', to: '2026-12-23' },
        );

        // 观察者真正写的条目才算交稿
        const obs = appendEntry({
            root, world,
            entry: { day: '2026-12-23', period: '19:40–20:10', who: '鲸鲸 ↔ probeagent', cause: 'c', middle: 'm', result: 'r', refs: 'm1.abc' },
        });
        assert.equal(readState(root, world).lastDay, undefined, '观察者追加也不自己动游标（由 runChronicle 写）');
        const entries = parseEntries(readFileSync(obs.file, 'utf8'));
        assert.equal(entries.filter(isObserverEntry).length, 1, '观察者条目才算已写');
        assert.equal(entries.filter(isObserverEntry)[0].heading, '19:40–20:10 · 鲸鲸 ↔ probeagent');
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});
