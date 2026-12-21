/**
 * T74：按人零花与一次性发放（网关引擎层）。纯本地临时世界，不碰真实数据。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorldEngine, grantAllowance, ledgerRowsForAgent, settleDaily, updateEconomy } from '../gateway/world.mjs';

function makeWorld(agents = ['a', 'b']) {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-allow-'));
    const worldDir = join(root, 'worlds', 'default');
    for (const id of agents)
        mkdirSync(join(worldDir, 'homes', id), { recursive: true });
    const homeOf = (id) => join(worldDir, 'homes', id);
    const engine = createWorldEngine({ worldDir, agents: () => agents, homeOf });
    engine.ensure();
    writeFileSync(join(worldDir, 'settings.json'), JSON.stringify({ beatTimes: [] }) + '\n');
    const writeStatus = (id, patch) => {
        const file = join(homeOf(id), 'status.json');
        const current = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
        writeFileSync(file, JSON.stringify({ rice: 0, money: 0, stamps: 0, lastSettle: '2026-01-01', ...current, ...patch }));
    };
    const writeAgent = (id, patch) => writeFileSync(join(homeOf(id), 'agent.json'), JSON.stringify({ id, name: id, ...patch }));
    const readStatus = (id) => JSON.parse(readFileSync(join(homeOf(id), 'status.json'), 'utf8'));
    const readLedger = () => {
        const file = join(worldDir, 'ledger.jsonl');
        return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
    };
    return { root, worldDir, homeOf, engine, writeStatus, writeAgent, readStatus, readLedger, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('T74 日结按人优先：单独设置的人拿自己的，没设置的回落世界默认', () => {
    const w = makeWorld();
    try {
        updateEconomy(w.worldDir, { allowance: 50 });
        w.writeAgent('a', { allowance: 80 });
        w.writeStatus('a', { money: 0, lastSettle: '2026-01-01' });
        w.writeStatus('b', { money: 0, lastSettle: '2026-01-01' });
        const ra = settleDaily({ worldDir: w.worldDir, homeOf: w.homeOf, agent: 'a', day: '2026-12-21' });
        const rb = settleDaily({ worldDir: w.worldDir, homeOf: w.homeOf, agent: 'b', day: '2026-12-21' });
        assert.equal(ra.allowance, 80);
        assert.equal(ra.allowanceSource, 'agent');
        assert.equal(w.readStatus('a').money, 80);
        assert.equal(rb.allowance, 50);
        assert.equal(rb.allowanceSource, 'world');
        assert.equal(w.readStatus('b').money, 50);
        const ledger = w.readLedger().filter((e) => e.kind === 'allowance');
        assert.deepEqual(ledger.map((e) => [e.agent, e.amount]), [['a', 80], ['b', 50]]);
    }
    finally { w.cleanup(); }
});

test('T74 单独设 0 是有效值（不发），不是「没设置」；负数/坏值回落世界默认', () => {
    const w = makeWorld();
    try {
        updateEconomy(w.worldDir, { allowance: 50 });
        w.writeAgent('a', { allowance: 0 });
        w.writeAgent('b', { allowance: -5 });
        w.writeStatus('a', { money: 10, lastSettle: '2026-01-01' });
        w.writeStatus('b', { money: 0, lastSettle: '2026-01-01' });
        const ra = settleDaily({ worldDir: w.worldDir, homeOf: w.homeOf, agent: 'a', day: '2026-12-21' });
        const rb = settleDaily({ worldDir: w.worldDir, homeOf: w.homeOf, agent: 'b', day: '2026-12-21' });
        assert.equal(ra.allowance, 0);
        assert.equal(ra.allowanceSource, 'agent');
        assert.equal(w.readStatus('a').money, 10, '零花 0：一分不加');
        assert.equal(w.readLedger().some((e) => e.kind === 'allowance' && e.agent === 'a'), false);
        assert.equal(rb.allowance, 50);
        assert.equal(rb.allowanceSource, 'world');
        assert.equal(w.readStatus('b').money, 50);
    }
    finally { w.cleanup(); }
});

test('T74 改世界默认只影响没单独设置的人', () => {
    const w = makeWorld();
    try {
        w.writeAgent('a', { allowance: 80 });
        updateEconomy(w.worldDir, { allowance: 60 });
        w.writeStatus('a', { money: 0, lastSettle: '2026-01-01' });
        w.writeStatus('b', { money: 0, lastSettle: '2026-01-01' });
        settleDaily({ worldDir: w.worldDir, homeOf: w.homeOf, agent: 'a', day: '2026-12-21' });
        settleDaily({ worldDir: w.worldDir, homeOf: w.homeOf, agent: 'b', day: '2026-12-21' });
        assert.equal(w.readStatus('a').money, 80, 'a 仍拿自己的 80');
        assert.equal(w.readStatus('b').money, 60, 'b 跟到新默认 60');
        updateEconomy(w.worldDir, { allowance: 0 });
        w.writeStatus('b', { money: 0, lastSettle: '2026-12-21' });
        settleDaily({ worldDir: w.worldDir, homeOf: w.homeOf, agent: 'b', day: '2026-12-22' });
        assert.equal(w.readStatus('b').money, 0);
    }
    finally { w.cleanup(); }
});

test('T74 一次性发放：加钱、写 once 账、不动 lastSettle；ledgerBrief 显示「一次性零花」', () => {
    const w = makeWorld();
    try {
        w.writeStatus('a', { money: 10, lastSettle: '2026-01-01' });
        const r = grantAllowance({ worldDir: w.worldDir, homeOf: w.homeOf, agent: 'a', amount: 12.345, note: '奖励' });
        assert.equal(r.ok, true);
        assert.equal(r.amount, 12.35, '保留两位');
        assert.equal(r.money, 22.35);
        assert.equal(w.readStatus('a').money, 22.35);
        assert.equal(w.readStatus('a').lastSettle, '2026-01-01', '不动日结标记');
        const rows = w.readLedger();
        assert.equal(rows.length, 1);
        assert.equal(rows[0].kind, 'allowance');
        assert.equal(rows[0].agent, 'a');
        assert.equal(rows[0].amount, 12.35);
        assert.equal(rows[0].once, true);
        assert.equal(rows[0].note, '奖励');
        assert.equal(typeof rows[0].at, 'string', 'appendLine 会自动补时间');
        const brief = ledgerRowsForAgent(w.worldDir, 'a');
        assert.equal(brief[0].text, '一次性零花');
        assert.equal(brief[0].delta, 12.35);
        // 再发一次是再给一次（不是幂等发薪）
        const r2 = grantAllowance({ worldDir: w.worldDir, homeOf: w.homeOf, agent: 'a', amount: 5 });
        assert.equal(r2.money, 27.35);
        assert.equal(w.readLedger().filter((e) => e.once).length, 2);
    }
    finally { w.cleanup(); }
});

test('T74 一次性发放拒绝非正数/NaN，且不改状态与账本', () => {
    const w = makeWorld();
    try {
        w.writeStatus('a', { money: 10, lastSettle: '2026-01-01' });
        for (const amount of [0, -1, NaN, 'abc', null, undefined]) {
            const r = grantAllowance({ worldDir: w.worldDir, homeOf: w.homeOf, agent: 'a', amount });
            assert.equal(r.ok, false);
            assert.equal(r.error, 'BAD_AMOUNT');
        }
        assert.equal(w.readStatus('a').money, 10);
        assert.equal(w.readLedger().length, 0);
    }
    finally { w.cleanup(); }
});

test('T74 引擎也挂了 grantAllowance', () => {
    const w = makeWorld();
    try {
        w.writeStatus('a', { money: 1, lastSettle: '2026-01-01' });
        const r = w.engine.grantAllowance('a', 3);
        assert.equal(r.money, 4);
    }
    finally { w.cleanup(); }
});
