/**
 * Plan A：自己的账本流水（只读、只含自己）。
 * 零网络：临时世界目录 + 手写 ledger.jsonl。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createWorldEngine, ledgerBriefForAgent, ledgerRowsForAgent } from '../gateway/world.mjs';

function makeLedgerWorld() {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-ledger-'));
    const worldDir = join(root, 'worlds', 'default');
    mkdirSync(join(worldDir, 'homes', 'a'), { recursive: true });
    mkdirSync(join(worldDir, 'homes', 'b'), { recursive: true });
    const lines = [
        { at: '2026-12-19T13:04:38Z', kind: 'allowance', agent: 'a', amount: 50, days: 1 },
        { at: '2026-12-19T13:04:38Z', kind: 'rent', agent: 'a', amount: 1, to: 'city', day: '2026-12-19' },
        { at: '2026-12-19T13:05:10Z', kind: 'allowance', agent: 'b', amount: 50, days: 1 },
        { at: '2026-12-19T19:00:38Z', kind: 'buy', agent: 'a', item: 'rice', qty: 3, cost: 15, to: 'city', amount: 15 },
        { at: '2026-12-19T19:00:41Z', kind: 'buy', agent: 'a', item: 'stamp', qty: 2, cost: 4 },
        { at: '2026-12-19T19:00:41Z', kind: 'postage', agent: 'a', qty: 2, amount: 4, to: 'city' },
        { at: '2026-12-19T19:01:00Z', kind: 'give', agent: 'b', to: 'a', item: 'money', qty: 7, amount: 7 },
        { at: '2026-12-19T19:01:01Z', kind: 'give', agent: 'a', to: 'b', item: 'rice', qty: 1 },
    ];
    writeFileSync(join(worldDir, 'ledger.jsonl'), lines.map((line) => JSON.stringify(line)).join('\n') + '\n', 'utf8');
    return { root, worldDir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('ledgerRowsForAgent：只含自己的收支；零花+50/房租-1/买米-15/买邮票-4；跳过 postage 镜像；收到 b 给的钱 +7', () => {
    const w = makeLedgerWorld();
    try {
        const rows = ledgerRowsForAgent(w.worldDir, 'a', 20);
        assert.deepEqual(rows.map((row) => [row.kind, row.text, row.delta]), [
            ['allowance', '零花', 50],
            ['rent', '房租', -1],
            ['buy', '买米 3 袋', -15],
            ['buy', '买邮票 2 张', -4],
            ['give', 'b 给的钱', 7],
            ['give', '给 b 的米 1 袋', 0],
        ]);
        assert.ok(!rows.some((row) => row.text.includes('b 的零花')), '不含 b 的零花');
        assert.ok(!rows.some((row) => row.kind === 'postage'), 'postage 镜像不重复计');
    }
    finally { w.cleanup(); }
});

test('ledgerBriefForAgent：一句话含符号；只返回自己的；无记录空串', () => {
    const w = makeLedgerWorld();
    try {
        const brief = ledgerBriefForAgent(w.worldDir, 'a', 6);
        assert.match(brief, /零花 \+50/);
        assert.match(brief, /房租 -1/);
        assert.match(brief, /买米 3 袋 -15/);
        assert.ok(!brief.includes('b 的零花'));
        assert.match(brief, /b 给的钱 \+7/);
        assert.equal(ledgerBriefForAgent(w.worldDir, 'nobody', 6), '');
    }
    finally { w.cleanup(); }
});

test('engine.act ledger / state：只读、只返回自己的账本；state 带 ledgerBrief', () => {
    const w = makeLedgerWorld();
    try {
        const homeOf = (id) => join(w.worldDir, 'homes', id);
        const engine = createWorldEngine({ worldDir: w.worldDir, agents: () => ['a', 'b'], homeOf });
        const got = engine.act('a', 'ledger', {});
        assert.equal(got.ok, true);
        assert.equal(got.agent, 'a');
        assert.equal(got.entries.length, 6);
        assert.ok(got.entries.every((row) => row.kind !== 'postage'));
        assert.match(engine.state('a').ledgerBrief, /零花 \+50/);
        const other = engine.act('b', 'ledger', {});
        assert.equal(other.ok, true);
        assert.ok(!JSON.stringify(other.entries).includes('买米'), 'b 看不到 a 的买米');
    }
    finally { w.cleanup(); }
});
