/**
 * 读写原语的单元测试（T11.5，node:test，零依赖，全部在临时目录里）。
 *
 * 这些函数是整个世界的「落盘闸门」：原子写、完整追加、日志压缩。
 * P0 那一轮已经用 `world-p0.test.mjs` 钉过一遍行为；这里补的是**搬家之后**的保证——
 * 实现在 `plugin/lib/store.mjs`，`gateway/io.mjs` 只是转发，两边必须是同一份。
 *
 * 跑：node --test --test-isolation=none tests/store.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    appendLine, compactJsonl, readJson, readJsonl, readText, resetIoCache,
    stripBom, writeJson, writeTextAtomic,
} from '../plugin/lib/store.mjs';
import * as gatewayIo from '../gateway/io.mjs';

function makeDir() {
    const dir = mkdtempSync(join(tmpdir(), 'zawaluduo-store-'));
    return { dir, file: (name) => join(dir, name), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('gateway/io.mjs 转发的是同一份实现（不是第二套）', () => {
    const names = ['appendLine', 'compactJsonl', 'readJson', 'readJsonl', 'readText', 'resetIoCache', 'stripBom', 'writeJson', 'writeTextAtomic'];
    const store = { appendLine, compactJsonl, readJson, readJsonl, readText, resetIoCache, stripBom, writeJson, writeTextAtomic };
    for (const name of names)
        assert.equal(gatewayIo[name], store[name], `${name} 应当来自同一模块`);
});

test('stripBom / readText：PowerShell 写的 BOM 要剥掉，没有文件返回 undefined', () => {
    const w = makeDir();
    try {
        assert.equal(stripBom('\uFEFFhello'), 'hello');
        writeFileSync(w.file('bom.txt'), '\uFEFF内容\n', 'utf8');
        assert.equal(readText(w.file('bom.txt')), '内容\n');
        assert.equal(readText(w.file('missing.txt')), undefined);
    }
    finally { w.cleanup(); }
});

test('writeJson / writeTextAtomic：原子写、不留临时文件、自动建目录', () => {
    const w = makeDir();
    try {
        const nested = w.file('a/b/c.json');
        writeJson(nested, { ok: true });
        assert.deepEqual(readJson(nested), { ok: true });
        assert.ok(readFileSync(nested, 'utf8').endsWith('\n'), '结尾有换行');
        const leftovers = readdirSync(join(w.dir, 'a', 'b')).filter((name) => name.includes('.tmp-'));
        assert.deepEqual(leftovers, [], '临时文件要改名掉，不能留');
        writeTextAtomic(w.file('t.txt'), 'x');
        assert.equal(readText(w.file('t.txt')), 'x');
    }
    finally { w.cleanup(); }
});

test('readJson：半截文件、坏 JSON 都返回 undefined（调用方按「没有」处理）', () => {
    const w = makeDir();
    try {
        writeFileSync(w.file('half.json'), '{"a":1', 'utf8');
        assert.equal(readJson(w.file('half.json')), undefined);
        assert.equal(readJson(w.file('none.json')), undefined);
    }
    finally { w.cleanup(); }
});

test('appendLine：一行一条，上一行没换行时先补换行', () => {
    const w = makeDir();
    try {
        const file = w.file('events.jsonl');
        appendLine(file, { kind: 'a' });
        appendLine(file, { kind: 'b' });
        // 人为制造「末行没有换行」：下一条不能焊在它屁股上
        writeFileSync(file, readFileSync(file, 'utf8').trimEnd(), 'utf8');
        resetIoCache();
        appendLine(file, { kind: 'c' });
        const rows = readJsonl(file);
        assert.deepEqual(rows.map((row) => row.kind), ['a', 'b', 'c']);
        assert.ok(rows.every((row) => typeof row.at === 'string'), 'at 自动补');
    }
    finally { w.cleanup(); }
});

test('appendLine：可以把自己的时间戳传进去（不被覆盖）', () => {
    const w = makeDir();
    try {
        const file = w.file('x.jsonl');
        appendLine(file, { at: '2026-12-07T00:00:00.000Z', kind: 'fixed' });
        assert.equal(readJsonl(file)[0].at, '2026-12-07T00:00:00.000Z');
    }
    finally { w.cleanup(); }
});

test('compactJsonl：丢掉过期的，保留尾部，坏行忽略', () => {
    const w = makeDir();
    try {
        const file = w.file('log.jsonl');
        const old = new Date(Date.now() - 10 * 86400000).toISOString();
        const fresh = new Date().toISOString();
        writeFileSync(file, [
            JSON.stringify({ at: old, kind: 'old' }),
            JSON.stringify({ at: fresh, kind: 'new' }),
            '{坏行',
        ].join('\n') + '\n', 'utf8');
        const result = compactJsonl(file, { maxAgeDays: 3, keepTail: 100 });
        assert.equal(result.before, 3);
        const rows = readJsonl(file);
        assert.deepEqual(rows.map((row) => row.kind), ['new'], '过期与坏行都不留');
        resetIoCache();
    }
    finally { w.cleanup(); }
});

test('compactJsonl：文件不存在也不炸', () => {
    const w = makeDir();
    try {
        const result = compactJsonl(w.file('none.jsonl'), { maxAgeDays: 1 });
        assert.deepEqual(result, { before: 0, after: 0, dropped: 0 });
        assert.equal(existsSync(w.file('none.jsonl')), false, '不该顺手建文件');
    }
    finally { w.cleanup(); }
});