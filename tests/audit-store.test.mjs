/**
 * 审计日志读取与保留期的单测（T05 / D-43）。
 *
 * 重点：分页不能漏行也不能重复；过期压缩只碰老文件，最近的一天必须还在。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { auditSize, listAuditDays, readAuditPage, sweepAudit } from '../gateway/audit-store.mjs';

function makeDir() {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-audit-'));
    mkdirSync(dir, { recursive: true });
    return dir;
}

test('listAuditDays：只认 YYYY-MM-DD.jsonl，按天升序', () => {
    const dir = makeDir();
    try {
        writeFileSync(join(dir, '2026-12-01.jsonl'), 'a\n');
        writeFileSync(join(dir, '2026-11-30.jsonl'), 'b\n');
        writeFileSync(join(dir, 'moments-2026-12-01.jsonl'), 'c\n');
        writeFileSync(join(dir, 'notes.txt'), 'd\n');
        assert.deepEqual(listAuditDays(dir), ['2026-11-30', '2026-12-01']);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('readAuditPage：分页不漏不重，total 是全量行数', () => {
    const dir = makeDir();
    try {
        writeFileSync(join(dir, '2026-12-01.jsonl'), '1\n2\n3\n4\n5\n');
        const first = readAuditPage({ auditDir: dir, day: '2026-12-01', offset: 0, limit: 2 });
        const second = readAuditPage({ auditDir: dir, day: '2026-12-01', offset: 2, limit: 2 });
        const third = readAuditPage({ auditDir: dir, day: '2026-12-01', offset: 4, limit: 2 });
        assert.equal(first.total, 5);
        assert.deepEqual(first.lines, ['1', '2']);
        assert.deepEqual(second.lines, ['3', '4']);
        assert.deepEqual(third.lines, ['5']);
        // 越界不炸
        assert.deepEqual(readAuditPage({ auditDir: dir, day: '2026-12-01', offset: 99 }).lines, []);
        assert.equal(readAuditPage({ auditDir: dir, day: '2026-01-01' }).total, 0);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('sweepAudit：过期压缩成 .gz 并删原件，最近的一天不动', async () => {
    const dir = makeDir();
    try {
        const now = Date.parse('2026-12-12T00:00:00Z');
        writeFileSync(join(dir, '2026-06-01.jsonl'), 'old\n');
        writeFileSync(join(dir, '2026-12-11.jsonl'), 'new\n');
        const result = await sweepAudit({ auditDir: dir, keepDays: 90, now });
        assert.deepEqual(result.compressed, ['2026-06-01']);
        assert.equal(existsSync(join(dir, '2026-06-01.jsonl')), false);
        assert.equal(existsSync(join(dir, '2026-06-01.jsonl.gz')), true);
        assert.equal(existsSync(join(dir, '2026-12-11.jsonl')), true);
        // 再跑一次不重复压
        const again = await sweepAudit({ auditDir: dir, keepDays: 90, now });
        assert.deepEqual(again.compressed, []);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('auditSize：目录不存在返回 0', () => {
    assert.equal(auditSize('/no/such/audit/dir'), 0);
    const dir = makeDir();
    try {
        writeFileSync(join(dir, '2026-12-01.jsonl'), '12345');
        assert.equal(auditSize(dir), 5);
        assert.equal(readdirSync(dir).length, 1);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

// ---------- T57：审计分页/归档边界补测 ----------

test('T57 readAuditPage：坏 offset/limit 归一（负数→0，0/非数→200，超大→2000，小数取整）', () => {
    const dir = makeDir();
    try {
        writeFileSync(join(dir, '2026-12-01.jsonl'), '1\n2\n3\n');
        const negative = readAuditPage({ auditDir: dir, day: '2026-12-01', offset: -5, limit: 0 });
        assert.equal(negative.offset, 0);
        assert.equal(negative.limit, 200);
        assert.deepEqual(negative.lines, ['1', '2', '3']);
        const huge = readAuditPage({ auditDir: dir, day: '2026-12-01', offset: 1.9, limit: 999999 });
        assert.equal(huge.offset, 1, '小数 offset 向下取整');
        assert.equal(huge.limit, 2000, 'limit 封顶 2000');
        assert.deepEqual(huge.lines, ['2', '3']);
        const bad = readAuditPage({ auditDir: dir, day: '2026-12-01', offset: 'x', limit: NaN });
        assert.equal(bad.offset, 0);
        assert.equal(bad.limit, 200);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('T57 readAuditPage：空行不算记录，原始 JSON 行原样返回', () => {
    const dir = makeDir();
    try {
        const a = JSON.stringify({ at: '2026-12-01T00:00:00Z', op: 'GET', ok: true });
        const b = JSON.stringify({ at: '2026-12-01T00:00:01Z', op: 'GET', ok: false, code: 'FORBIDDEN' });
        writeFileSync(join(dir, '2026-12-01.jsonl'), `\n${a}\n\n${b}\n\n`);
        const page = readAuditPage({ auditDir: dir, day: '2026-12-01', offset: 0, limit: 10 });
        assert.equal(page.total, 2);
        assert.deepEqual(page.lines, [a, b]);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('T57 readAuditPage：按 offset=上一页 offset+lines.length 翻页，拼接后不漏不重', () => {
    const dir = makeDir();
    try {
        const all = Array.from({ length: 11 }, (_, i) => `line-${i + 1}`);
        writeFileSync(join(dir, '2026-12-01.jsonl'), `${all.join('\n')}\n`);
        const got = [];
        let offset = 0;
        let pages = 0;
        for (;;) {
            const page = readAuditPage({ auditDir: dir, day: '2026-12-01', offset, limit: 3 });
            assert.equal(page.total, 11);
            pages += 1;
            if (!page.lines.length)
                break;
            got.push(...page.lines);
            offset += page.lines.length;
            if (offset >= page.total)
                break;
        }
        assert.equal(pages, 4, '11 行每页 3 行 = 4 页（末页 2 行）');
        assert.deepEqual(got, all);
        assert.equal(new Set(got).size, all.length, '不重');
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('T57 sweepAudit：已有 .gz 时残留的过期原件被清理，计入 removed 且不重复压缩', async () => {
    const dir = makeDir();
    try {
        const now = Date.parse('2026-12-12T00:00:00Z');
        writeFileSync(join(dir, '2026-06-01.jsonl'), 'leftover\n');
        writeFileSync(join(dir, '2026-06-01.jsonl.gz'), 'already-gz');
        const result = await sweepAudit({ auditDir: dir, keepDays: 90, now });
        assert.deepEqual(result.compressed, []);
        assert.equal(result.removed, 1);
        assert.equal(existsSync(join(dir, '2026-06-01.jsonl')), false);
        assert.equal(existsSync(join(dir, '2026-06-01.jsonl.gz')), true);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('T57 sweepAudit：保留窗口内不动，过期边界按当天 23:59:59Z 判断', async () => {
    const dir = makeDir();
    try {
        const now = Date.parse('2026-12-12T00:00:00Z');
        // keepDays=10 → cutoff = 2026-12-02T00:00:00Z；12-01 23:59:59Z 已早于 cutoff → 压缩；12-02 23:59:59Z 保留。
        writeFileSync(join(dir, '2026-12-01.jsonl'), 'older\n');
        writeFileSync(join(dir, '2026-12-02.jsonl'), 'kept\n');
        const result = await sweepAudit({ auditDir: dir, keepDays: 10, now });
        assert.deepEqual(result.compressed, ['2026-12-01']);
        assert.equal(existsSync(join(dir, '2026-12-01.jsonl.gz')), true);
        assert.equal(existsSync(join(dir, '2026-12-02.jsonl')), true, '保留窗口内的一天不能被压走');
        assert.equal(existsSync(join(dir, '2026-12-02.jsonl.gz')), false);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
