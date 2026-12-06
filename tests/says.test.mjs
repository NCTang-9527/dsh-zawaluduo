/**
 * 「城主来过」记录的单元测试（node:test，零依赖）。
 *
 * 这条记录只有一个用途：让日结那一轮知道「今天有人来找过她」，
 * 从而在日记里把城主那半份也写上。所以测试的重点是
 * **它会不会漏、会不会把两条粘成一条、会不会把没发生的事写进去**。
 *
 * 跑：node --test --test-isolation=none tests/says.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    SAY_TEXT_LIMIT, appendSay, countSaysByDay, readSays, renderSaysForDiary, saysFile,
} from '../plugin/lib/says.mjs';

function makeRoot() {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-says-'));
    return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const DAY = '2026-12-06';
const AT = `${DAY}T10:12:33.000Z`;

test('appendSay + readSays：一条记录能原样读回来', () => {
    const w = makeRoot();
    try {
        assert.equal(appendSay(w.root, 'jingjing', '能买，但这一轮出不了门。', { at: AT }), true);
        const list = readSays(w.root, 'jingjing', DAY);
        assert.equal(list.length, 1);
        assert.equal(list[0].at, AT);
        assert.equal(list[0].text, '能买，但这一轮出不了门。');
    }
    finally { w.cleanup(); }
});

test('appendSay：按天分文件，跨天不串', () => {
    const w = makeRoot();
    try {
        appendSay(w.root, 'jingjing', '一号的话', { at: '2026-12-05T23:00:00.000Z' });
        appendSay(w.root, 'jingjing', '二号的话', { at: '2026-12-06T01:00:00.000Z' });
        assert.equal(readSays(w.root, 'jingjing', '2026-12-05').length, 1);
        assert.equal(readSays(w.root, 'jingjing', '2026-12-06').length, 1);
    }
    finally { w.cleanup(); }
});

test('appendSay：按人分目录，两个居民不串', () => {
    const w = makeRoot();
    try {
        appendSay(w.root, 'jingjing', '跟鲸鲸说的', { at: AT });
        appendSay(w.root, 'probeagent', '跟探针说的', { at: AT });
        assert.equal(readSays(w.root, 'jingjing', DAY)[0].text, '跟鲸鲸说的');
        assert.equal(readSays(w.root, 'probeagent', DAY)[0].text, '跟探针说的');
    }
    finally { w.cleanup(); }
});

test('appendSay：太长的话截断，免得把一句寒暄变成逐字稿', () => {
    const w = makeRoot();
    try {
        appendSay(w.root, 'jingjing', '啊'.repeat(SAY_TEXT_LIMIT + 50), { at: AT });
        assert.equal(readSays(w.root, 'jingjing', DAY)[0].text.length, SAY_TEXT_LIMIT);
    }
    finally { w.cleanup(); }
});

test('appendSay：空话不记（没内容就不算「来过」）', () => {
    const w = makeRoot();
    try {
        assert.equal(appendSay(w.root, 'jingjing', '   ', { at: AT }), false);
        assert.equal(appendSay(w.root, 'jingjing', undefined, { at: AT }), false);
        assert.equal(existsSync(join(w.root, 'says', 'jingjing')), false, '连目录都不该建');
    }
    finally { w.cleanup(); }
});

test('appendSay：末行没换行时先补一个，两条不会粘成一条', () => {
    const w = makeRoot();
    try {
        const file = saysFile(w.root, 'jingjing', DAY);
        mkdirSync(join(w.root, 'says', 'jingjing'), { recursive: true });
        writeFileSync(file, JSON.stringify({ at: AT, text: '手写的' }), 'utf8'); // 故意不带换行
        appendSay(w.root, 'jingjing', '后来的', { at: '2026-12-06T11:00:00.000Z' });
        const list = readSays(w.root, 'jingjing', DAY);
        assert.equal(list.length, 2, '粘成一条的话这里会是 1');
        assert.equal(list[1].text, '后来的');
    }
    finally { w.cleanup(); }
});

test('appendSay：day 由调用方给本地日，不从 at 里切', () => {
    const w = makeRoot();
    try {
        // 本地 12-07 00:30 = UTC 12-06 16:30。按 at 切会落到 12-06，
        // 而日结那一轮读的是本地日 12-07 —— 那句话就永远没人看见。
        appendSay(w.root, 'jingjing', '半夜说的', { at: '2026-12-06T16:30:00.000Z', day: '2026-12-07' });
        assert.equal(readSays(w.root, 'jingjing', '2026-12-07').length, 1);
        assert.equal(readSays(w.root, 'jingjing', '2026-12-06').length, 0);
    }
    finally { w.cleanup(); }
});

test('readSays：没有文件、坏行都不崩', () => {
    const w = makeRoot();
    try {
        assert.deepEqual(readSays(w.root, 'nobody', DAY), []);
        const file = saysFile(w.root, 'jingjing', DAY);
        mkdirSync(join(w.root, 'says', 'jingjing'), { recursive: true });
        writeFileSync(file, `${JSON.stringify({ at: AT, text: '好行' })}\n不是 JSON\n{"no":"at"}\n`, 'utf8');
        const list = readSays(w.root, 'jingjing', DAY);
        assert.equal(list.length, 1);
        assert.equal(list[0].text, '好行');
    }
    finally { w.cleanup(); }
});

test('countSaysByDay：只数有记录的居民', () => {
    const w = makeRoot();
    try {
        appendSay(w.root, 'jingjing', '一', { at: AT });
        appendSay(w.root, 'jingjing', '二', { at: AT });
        appendSay(w.root, 'probeagent', '三', { at: AT });
        assert.deepEqual(countSaysByDay(w.root, DAY), { jingjing: 2, probeagent: 1 });
        assert.deepEqual(countSaysByDay(w.root, '2026-01-01'), {});
        assert.deepEqual(countSaysByDay(undefined, DAY), {});
    }
    finally { w.cleanup(); }
});

test('renderSaysForDiary：没有记录就返回空串，不给提示词加噪声', () => {
    assert.equal(renderSaysForDiary([]), '');
    assert.equal(renderSaysForDiary(undefined), '');
});

test('renderSaysForDiary：明确要求「别只写自己」', () => {
    const text = renderSaysForDiary([{ at: AT, text: '能买，但这一轮出不了门' }], { timeOf: () => '今天 18:12' });
    assert.match(text, /1 次主人来找你说过话/);
    assert.match(text, /今天 18:12：「能买，但这一轮出不了门」/);
    assert.match(text, /别只写自己/);
});

test('renderSaysForDiary：一天说太多次只带最近 8 条，但次数照实报', () => {
    const list = Array.from({ length: 12 }, (_, i) => ({ at: `2026-12-06T0${i % 10}:00:00.000Z`, text: `第 ${i} 句` }));
    const text = renderSaysForDiary(list, { timeOf: (iso) => iso });
    assert.match(text, /12 次/);
    assert.equal((text.match(/「第/g) ?? []).length, 8);
    assert.match(text, /第 11 句/, '带的是最近几条');
});

test('readSays：文件里带 BOM 也读得动（PowerShell 写过的东西）', () => {
    const w = makeRoot();
    try {
        const file = saysFile(w.root, 'jingjing', DAY);
        mkdirSync(join(w.root, 'says', 'jingjing'), { recursive: true });
        writeFileSync(file, `\uFEFF${JSON.stringify({ at: AT, text: '带 BOM' })}\n`, 'utf8');
        const list = readSays(w.root, 'jingjing', DAY);
        assert.equal(list.length, 1);
        assert.equal(list[0].text, '带 BOM');
        assert.ok(readFileSync(file, 'utf8').length > 0);
    }
    finally { w.cleanup(); }
});