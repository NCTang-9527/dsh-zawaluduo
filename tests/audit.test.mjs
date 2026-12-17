/**
 * 插件审计的单元测试（node:test，零依赖）。
 *
 * T2.8 的落点是「创世动作要留痕」，所以这里重点断言两件事：
 *   1. 哪些动作**算**创世（必须进审计）、哪些不算（噪声不能进，否则真出事时找不到）；
 *   2. 额度变动要记清 before/after，因为它是唯一被允许的救援动作。
 *
 * 跑：node --test --test-isolation=none tests/audit.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    GENESIS_ACTIONS, audit, auditDays, auditFile, budgetAudit,
    needsAudit, readAudit,
} from '../plugin/lib/audit.mjs';

function makeRoot() {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-audit-'));
    return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const DAY = '2026-12-06';

// ---------- 哪些算创世动作 ----------

test('创世动作必须审计：建/删世界、建/删角色、改模型', () => {
    for (const action of ['world.create', 'world.delete', 'agent.create', 'agent.delete', 'agent.model'])
        assert.equal(needsAudit(action), true, `${action} 不可逆或改了世界规则，必须留痕`);
});

test('花钱的动作必须审计：手动开钟、城主小钟、开关自动续接', () => {
    for (const action of ['clock.run', 'schedule.run', 'reconnect.toggle'])
        assert.equal(needsAudit(action), true, `${action} 会真花钱`);
});

test('额度与 token 上限的改动必须审计（T2.8 恢复只能改上限）', () => {
    for (const action of ['budget.raise', 'budget.set', 'token.limit'])
        assert.equal(needsAudit(action), true);
});

test('编年史升格必须审计：它把内容永久写进 shared/lore，影响之后所有提示词', () => {
    assert.equal(needsAudit('chronicle.promote'), true);
});

test('日常动作**不**进审计（噪声会淹掉关键条目）', () => {
    for (const action of ['file.read', 'file.write', 'post.create', 'roster.read', 'checkpoint.read'])
        assert.equal(needsAudit(action), false, `${action} 不该进审计`);
});

test('未知动作默认不审计', () => {
    assert.equal(needsAudit('something.random'), false);
    assert.equal(needsAudit(''), false);
    assert.equal(needsAudit(undefined), false);
});

test('GENESIS_ACTIONS 是一份封闭清单（防止有人偷偷加个不记的动作）', () => {
    assert.ok(GENESIS_ACTIONS instanceof Set);
    assert.ok(GENESIS_ACTIONS.size >= 10);
});

// ---------- 落盘 ----------

test('audit：写进 audit/YYYY-MM-DD.jsonl，带 at 和 kind', () => {
    const w = makeRoot();
    try {
        const record = audit(w.root, { action: 'agent.create', world: 'default', agent: 'a' });
        assert.ok(record.at, '自动补时间戳');
        assert.equal(record.kind, 'plugin', '和网关的审计区分开');
        assert.equal(record.action, 'agent.create');

        const file = auditFile(w.root, new Date().toISOString().slice(0, 10));
        assert.equal(existsSync(file), true);
        const lines = readFileSync(file, 'utf8').trim().split('\n');
        assert.equal(lines.length, 1);
    }
    finally { w.cleanup(); }
});

test('audit：追加不覆盖，多条按顺序留着', () => {
    const w = makeRoot();
    try {
        const day = new Date().toISOString().slice(0, 10);
        audit(w.root, { action: 'agent.create', agent: 'a' });
        audit(w.root, { action: 'agent.delete', agent: 'b' });
        const rows = readAudit(w.root, day);
        assert.equal(rows.length, 2);
        assert.equal(rows[0].action, 'agent.create');
        assert.equal(rows[1].action, 'agent.delete');
    }
    finally { w.cleanup(); }
});

test('audit：缺 action 或没配根目录就不写（不制造垃圾条目）', () => {
    const w = makeRoot();
    try {
        assert.equal(audit(w.root, {}), undefined);
        assert.equal(audit(undefined, { action: 'agent.create' }), undefined);
        assert.deepEqual(readAudit(w.root, new Date().toISOString().slice(0, 10)), []);
    }
    finally { w.cleanup(); }
});

test('readAudit / auditDays：读得到、倒序、坏行跳过', () => {
    const w = makeRoot();
    try {
        audit(w.root, { action: 'world.create' });
        // 手工造一个坏行和一个旧日期
        const dir = join(w.root, 'audit');
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, '2026-12-01.jsonl'), '{"broken":\n{"action":"ok"}\n', 'utf8');

        const days = auditDays(w.root);
        assert.equal(days.length, 2, '两个日子');
        assert.ok(days[0] >= days[1], '新的在前');

        const old = readAudit(w.root, '2026-12-01');
        assert.equal(old.length, 1, '坏行跳过');
        assert.equal(old[0].action, 'ok');
    }
    finally { w.cleanup(); }
});

test('auditDays：没有目录就是空', () => {
    const w = makeRoot();
    try {
        assert.deepEqual(auditDays(w.root), []);
    }
    finally { w.cleanup(); }
});

// ---------- 额度审计 ----------

test('budgetAudit：调高记 budget.raise，带 before/after', () => {
    const entry = budgetAudit({ world: 'default', field: 'dailyBudget', before: 3, after: 30, reason: '世界跑不动了' });
    assert.equal(entry.action, 'budget.raise');
    assert.equal(entry.before, 3);
    assert.equal(entry.after, 30);
    assert.equal(entry.note, '世界跑不动了');
    assert.equal(needsAudit(entry.action), true);
});

test('budgetAudit：调低也算 budget.set（不是 raise）', () => {
    const entry = budgetAudit({ world: 'default', field: 'dailyBudget', before: 30, after: 3 });
    assert.equal(entry.action, 'budget.set');
});

test('budgetAudit：首次设置（before 为空）记 set', () => {
    const entry = budgetAudit({ world: 'default', field: 'tokenWorldLimit', before: undefined, after: 2_000_000 });
    assert.equal(entry.action, 'budget.set');
    assert.equal(entry.before, null);
});

test('budgetAudit：写入后能读回来', () => {
    const w = makeRoot();
    try {
        audit(w.root, budgetAudit({ world: 'default', field: 'dailyBudget', before: 3, after: 30 }));
        const rows = readAudit(w.root, new Date().toISOString().slice(0, 10));
        assert.equal(rows.length, 1);
        assert.equal(rows[0].action, 'budget.raise');
        assert.equal(rows[0].after, 30);
    }
    finally { w.cleanup(); }
});
