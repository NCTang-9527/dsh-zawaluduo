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
