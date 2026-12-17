/**
 * 二阶 · 记忆地基与故障登记（T28 / T29 / T31）的单元测试。
 *
 * 这两块都有一条共同的风险：**静默地少收/多收**。
 * 抄本少收一条，检索就永远找不到；故障登记漏一条，`/health` 就会骗人。
 * 所以这里测的是边界，不是 happy path。
 *
 * 跑：node --test --test-isolation=none tests/memory.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    MAX_TEXT_BYTES, appendTranscript, expiredDays, groupTurns, makeRecord, recordKey, renderTurn,
    resetTranscriptCache, textOfContent, truncateBytes,
} from '../plugin/lib/transcript.mjs';
import { clearFault, healthFaults, readFaults, recordFault } from '../plugin/lib/faults.mjs';
import {
    addPromise, dueReminders, markRemindersFired, openPromiseCount, openPromises,
    renderReminders, sweepPromises,
} from '../gateway/promises.mjs';
import {
    daysBetween, makeRef, normalizeRange, parseRef, readByRef, search, shiftDay, verifyText,
} from '../plugin/lib/memory-search.mjs';
import { transcriptFile, diaryFile } from '../plugin/lib/layout.mjs';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';

// ── T28：抄本 ──────────────────────────────────────────────────────────────

test('T28：只收 text 块，reasoning 与工具块一律不收', () => {
    assert.equal(textOfContent('直接是字符串'), '直接是字符串');
    assert.equal(textOfContent([
        { type: 'reasoning', text: '我在想……' },
        { type: 'text', text: '第一段' },
        { type: 'tool-call', name: 'world' },
        { type: 'text', text: '第二段' },
    ]), '第一段\n第二段');
    assert.equal(textOfContent([{ type: 'reasoning', text: '只有推理' }]), '');
    assert.equal(textOfContent(undefined), '');
});

test('T28：超 32 KB 截断，且不切坏多字节字符', () => {
    const small = truncateBytes('很短');
    assert.equal(small.truncated, false);

    // 每条 3 字节的中文：正好跨过上限，验证不会留下半个字
    const text = '米'.repeat(Math.ceil(MAX_TEXT_BYTES / 3) + 100);
    const cut = truncateBytes(text);
    assert.equal(cut.truncated, true);
    assert.ok(Buffer.byteLength(cut.text, 'utf8') <= MAX_TEXT_BYTES);
    assert.equal(cut.text.includes('\uFFFD'), false, '不能留半个字符');
    assert.ok(cut.text.startsWith('米'));
});

test('T28：去重键——助手按 seq，用户按正文 hash', () => {
    assert.equal(recordKey({ role: 'assistant', session: 'abcd1234', seq: 7, text: 'a' }), 'abcd1234:7');
    const first = recordKey({ role: 'user', session: 'abcd1234', text: '你好' });
    const same = recordKey({ role: 'user', session: 'abcd1234', text: '你好' });
    const other = recordKey({ role: 'user', session: 'abcd1234', text: '你好呀' });
    assert.equal(first, same, '同样的正文同一个键');
    assert.notEqual(first, other);
});

test('T28：同一条消息写两次只落一行（重启后靠盘上文件重建去重）', () => {
    resetTranscriptCache();
    const file = 'transcript/2026-12-12.jsonl';
    const record = makeRecord({ role: 'assistant', text: '我在。', session: 'abcd1234', seq: 3 });
    const writes = [];
    const write = (target, records) => writes.push({ target, records });

    const first = appendTranscript(file, [record], [], write);
    assert.equal(first.written, 1);
    const second = appendTranscript(file, [record], [], write);
    assert.equal(second.written, 0, '内存索引挡住了重复');
    assert.equal(second.skipped, 1);

    // 模拟进程重启：清掉内存索引，只靠盘上已有记录重建
    resetTranscriptCache();
    const third = appendTranscript(file, [record], [record], write);
    assert.equal(third.written, 0, '重启后也不会重写');
    assert.equal(writes.length, 1);
});

test('T28：按轮分组——一个用户发言 + 其后全部助手发言', () => {
    const records = [
        { role: 'assistant', text: '日结写的日记（前面没有用户发言）' },
        { role: 'user', text: '今天怎么样' },
        { role: 'assistant', text: '还好' },
        { role: 'assistant', text: '就是有点冷' },
        { role: 'user', text: '多穿点' },
        { role: 'assistant', text: '嗯' },
    ];
    const turns = groupTurns(records);
    assert.equal(turns.length, 2, '没有用户发言开头的助手行不算一轮');
    assert.equal(turns[0].messages.length, 3);
    assert.equal(turns[1].messages.length, 2);
    assert.equal(renderTurn(turns[0]), '你：今天怎么样\n她：还好\n她：就是有点冷');
});

test('T28：空正文不产生记录', () => {
    assert.equal(makeRecord({ role: 'user', text: '   ' }), undefined);
    assert.equal(makeRecord({ role: 'user', text: '' }), undefined);
    const record = makeRecord({ role: 'user', text: '  有内容  ', session: 'session-abcdef012345' });
    assert.equal(record.text, '有内容');
    // 完整保留：DSH 的 id 是 `session-<uuid>`，前 8 位恒等于 `session-`，
    // 截断会让所有会话在抄本里长得一样（去重键跨会话撞车、ref 指错人）。
    assert.equal(record.session, 'session-abcdef012345');
});

// ── T27：自留提醒 ─────────────────────────────────────────────────────────

test('T27：便条要 remind，缺了就 BAD_REMIND；别人的承诺不许带 remind', () => {
    const home = mkdtempSync(join(tmpdir(), 'zawaluduo-me-'));
    try {
        const today = '2026-12-12';
        assert.equal(addPromise(home, { to: 'me', what: '买米', today }).error, 'BAD_REMIND');
        assert.equal(addPromise(home, { to: 'me', what: '买米', today, remind: 'someday' }).error, 'BAD_REMIND');
        assert.equal(addPromise(home, { to: 'b', what: '去码头', today, remind: 'next' }).error, 'BAD_REMIND');
        const ok = addPromise(home, { to: 'me', what: '买米', today, remind: 'today' });
        assert.equal(ok.ok, true);
        assert.equal(ok.item.remind, 'today');
        assert.equal(ok.item.remindDay, today);
    }
    finally { rmSync(home, { recursive: true, force: true }); }
});

test('T27：到日子才响、响一次就没了、summary/user 回合不响', () => {
    const home = mkdtempSync(join(tmpdir(), 'zawaluduo-me2-'));
    try {
        const today = '2026-12-12';
        const tomorrow = shiftDay(today, 1);
        addPromise(home, { to: 'me', what: '今天买米', today, remind: 'today' });
        addPromise(home, { to: 'me', what: '明天写信', today, remind: 'tomorrow' });
        addPromise(home, { to: 'me', what: '下次记着', today, remind: 'next' });

        // 今天：today + next 该响，tomorrow 不该
        const due = dueReminders(home, { today, kind: 'slot' });
        assert.equal(due.length, 2);
        assert.deepEqual(due.map((item) => item.what).sort(), ['下次记着', '今天买米']);
        assert.match(renderReminders(due), /【你留给自己的提醒】/);

        // 日结 / 对话回合不响
        assert.deepEqual(dueReminders(home, { today, kind: 'summary' }), []);
        assert.deepEqual(dueReminders(home, { today, kind: 'user' }), []);

        // 响过就一次性消费
        assert.equal(markRemindersFired(home, due.map((item) => item.id)), 2);
        assert.equal(dueReminders(home, { today, kind: 'slot' }).length, 0, '响过的不再出现');
        assert.equal(markRemindersFired(home, due.map((item) => item.id)), 0, '重复标记不写');

        // 明天：tomorrow 那条该响了
        const nextDay = dueReminders(home, { today: tomorrow, kind: 'slot' });
        assert.equal(nextDay.length, 1);
        assert.equal(nextDay[0].what, '明天写信');
    }
    finally { rmSync(home, { recursive: true, force: true }); }
});

test('T27：便条上限 3 条；到期不记失信', () => {
    const home = mkdtempSync(join(tmpdir(), 'zawaluduo-me3-'));
    try {
        const today = '2026-12-12';
        for (const what of ['一', '二', '三'])
            assert.equal(addPromise(home, { to: 'me', what, today, remind: 'next' }).ok, true);
        assert.equal(addPromise(home, { to: 'me', what: '四', today, remind: 'next' }).error, 'TOO_MANY');

        // 到期的便条**不该**被扫成 broken（那是欠别人的债才有的概念）
        addPromise(home, { to: 'me', what: '早就过了', due: '2026-12-01', today, remind: 'next' });
        const broken = sweepPromises(home, { today });
        assert.equal(broken.length, 0, '便条不判失信');
        assert.equal(openPromiseCount(openPromises(home), { today }), 0, '便条不计入「欠别人几件」');
    }
    finally { rmSync(home, { recursive: true, force: true }); }
});

test('T31：抄本清理只挑该删的那几天，坏文件名一律跳过', () => {
    const days = ['2026-12-12', '2026-06-01', '2026-06-15', 'nonsense', '2026-12-13'];
    // keepDays=180：2026-12-12 往前 180 天是 2026-06-15，所以 06-15 保留、06-01 删
    const expired = expiredDays(days, { today: '2026-12-12', keepDays: 180 });
    assert.deepEqual(expired, ['2026-06-01']);
    assert.deepEqual(expiredDays(days, { today: '不是日期', keepDays: 180 }), []);
    assert.deepEqual(expiredDays(days, { today: '2026-12-12', keepDays: 1 }), ['2026-06-01', '2026-06-15'], 'keepDays 很小时才删更多');
    assert.deepEqual(expiredDays([], { today: '2026-12-12', keepDays: 180 }), []);
});

// ── T31：故障登记 ─────────────────────────────────────────────────────────

test('T31：同一个 key 只留最新一条，新的排前面', () => {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-faults-'));
    try {
        recordFault(root, { key: 'turn:close', text: '第一次失败' });
        recordFault(root, { key: 'memory:inject', text: '注入失败' });
        recordFault(root, { key: 'turn:close', text: '第二次失败' });

        const faults = readFaults(root);
        assert.equal(faults.length, 2, '同 key 不累积');
        assert.equal(faults[0].key, 'turn:close', '最新的一条在前');
        assert.equal(faults[0].text, '第二次失败');
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('T31：/health 的形状——有故障就不 ok，修好后清掉', () => {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-faults2-'));
    try {
        const clean = healthFaults(root);
        assert.equal(clean.ok, true);
        assert.deepEqual(clean.faults, []);
        assert.ok(clean.checkedAt, '带检查时刻');

        recordFault(root, { key: 'city:reconcile', text: '差 1 元' });
        const bad = healthFaults(root);
        assert.equal(bad.ok, false);
        assert.equal(bad.faults[0].key, 'city:reconcile');

        clearFault(root, 'city:reconcile');
        assert.equal(healthFaults(root).ok, true, '修好了就该变绿');
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('T31：没有根目录 / 空 key 不抛异常（错误处理路径上不能二次崩）', () => {
    assert.deepEqual(recordFault('', { key: 'x' }), { ok: false, items: [] });
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-faults3-'));
    try {
        assert.deepEqual(recordFault(root, { key: '' }), { ok: false, items: [] });
        assert.deepEqual(readFaults(root), []);
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

// ── T30：检索与回读 ───────────────────────────────────────────────────────

test('T30：ref 编解码往返，坏 ref 不抛异常只返回 undefined', () => {
    const ref = makeRef({ kind: 'diary', id: '2026-12-11', text: '今天很冷' });
    assert.ok(ref.startsWith('m1.'));
    assert.deepEqual(parseRef(ref), {
        kind: 'diary',
        id: '2026-12-11',
        hash: parseRef(ref).hash,
    });
    assert.equal(parseRef('nonsense'), undefined);
    assert.equal(parseRef('m1.!!!!'), undefined);
    assert.equal(parseRef('m2.abc'), undefined, '换版本号就不认');
    assert.equal(verifyText(ref, '今天很冷'), true);
    assert.equal(verifyText(ref, '今天很热'), false);
});

test('T30：日期区间——默认 90 天；from > to 报 BAD_RANGE', () => {
    const ok = normalizeRange({ today: '2026-12-12' });
    assert.equal(ok.to, '2026-12-12');
    assert.equal(ok.from, shiftDay('2026-12-12', -89));
    assert.equal(normalizeRange({ from: '2026-12-12', to: '2026-12-01', today: '2026-12-12' }).error, 'BAD_RANGE');
    assert.equal(daysBetween('2026-12-01', '2026-12-03').length, 3);
});

test('T30：抄本检索命中并能 memory_read 回读原文', () => {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-mem-'));
    try {
        const day = '2026-12-12';
        const file = transcriptFile(root, 'default', 'a', day);
        mkdirSync(join(root, 'worlds', 'default', 'homes', 'a', 'transcript'), { recursive: true });
        appendFileSync(file, `${JSON.stringify({ at: `${day}T09:00:00.000Z`, seq: 1, role: 'user', text: '今天去码头吗', session: 'abcd1234', via: 'chat' })}\n`, 'utf8');
        appendFileSync(file, `${JSON.stringify({ at: `${day}T09:01:00.000Z`, seq: 2, role: 'assistant', text: '去，风大我多穿件衣服', session: 'abcd1234', via: 'chat' })}\n`, 'utf8');

        const hits = search({ kind: 'chat', root, world: 'default', agent: 'a', from: day, to: day, query: '码头', limit: 10 });
        assert.equal(hits.length, 1);
        assert.equal(hits[0].who, '你');
        assert.match(hits[0].snippet, /码头/);

        const read = readByRef({ root, world: 'default', agent: 'a', ref: hits[0].ref });
        assert.equal(read.ok, true);
        assert.equal(read.text, '今天去码头吗');

        // 空 query = 按时间列最近：两条都出来，最新的在前
        const recent = search({ kind: 'chat', root, world: 'default', agent: 'a', from: day, to: day, query: '', limit: 10 });
        assert.equal(recent.length, 2);
        assert.match(recent[0].snippet, /多穿件衣服/);
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('T30：原文被改过 → sourceChanged，绝不返回改过的正文', () => {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-mem2-'));
    try {
        const day = '2026-12-12';
        const file = diaryFile(root, 'default', 'a', day);
        mkdirSync(join(root, 'worlds', 'default', 'homes', 'a', 'diary'), { recursive: true });
        writeFileSync(file, '今天去了码头，风很大。', 'utf8');

        const hits = search({ kind: 'diary', root, world: 'default', agent: 'a', from: day, to: day, query: '码头', limit: 5 });
        assert.equal(hits.length, 1);
        const ref = hits[0].ref;
        assert.equal(readByRef({ root, world: 'default', agent: 'a', ref }).ok, true);

        writeFileSync(file, '今天去了码头，风很大，还捡了一块石头。', 'utf8');
        const after = readByRef({ root, world: 'default', agent: 'a', ref });
        assert.equal(after.ok, false);
        assert.equal(after.error, 'sourceChanged');
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('T30：读不到的 ref 返回 NOT_FOUND，不抛', () => {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-mem3-'));
    try {
        const ref = makeRef({ kind: 'diary', id: '2026-01-01', text: '不存在的一天' });
        assert.equal(readByRef({ root, world: 'default', agent: 'a', ref }).error, 'NOT_FOUND');
        assert.equal(readByRef({ root, world: 'default', agent: 'a', ref: 'bad' }).error, 'BAD_REF');
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('T31：memory 设置保存后能读回生效值，loadSettings 不得丢掉 memory 段', async () => {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-mem-settings-'));
    const before = process.env.DSH_ZAWALUDUO_HOME;
    process.env.DSH_ZAWALUDUO_HOME = root;
    try {
        writeFileSync(join(root, 'settings.json'), JSON.stringify({
            memory: {
                enabled: true, turns: 7, windowHours: 12, keepDays: 90,
                scope: 'world', injectOn: ['session', 'compaction'],
            },
        }), 'utf8');
        const { loadSettings, memoryConfig } = await import('../plugin/index.js');
        const cfg = memoryConfig(loadSettings());
        assert.equal(cfg.turns, 7);
        assert.equal(cfg.windowHours, 12);
        assert.equal(cfg.keepDays, 90);
        assert.equal(cfg.scope, 'world');
        assert.deepEqual(cfg.injectOn, ['session', 'compaction']);
    }
    finally {
        if (before === undefined)
            delete process.env.DSH_ZAWALUDUO_HOME;
        else
            process.env.DSH_ZAWALUDUO_HOME = before;
        rmSync(root, { recursive: true, force: true });
    }
});
