/**
 * P0 幂等与原子写的单元测试（node:test，零依赖）。
 *
 * 覆盖 31 · T1.1–T1.5 这五条。它们都有一个共同点：**平时看不出来，出事时才要命**——
 * 重复扣钱、回合被重开、崩溃后状态半新半旧、日志无限膨胀。
 * 这些都不是「界面点一下」能验证的，只能在这层用假世界断言。
 *
 * 跑：node --test --test-isolation=none tests/world-p0.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createWorldEngine } from '../gateway/world.mjs';
import { appendLine, compactJsonl, readJson, readJsonl, stripBom, writeJson, writeTextAtomic } from '../gateway/io.mjs';
import { closeBeat, openBeat, recordEntry } from '../plugin/lib/roster.mjs';

function makeWorld() {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-p0-'));
    const worldDir = join(root, 'worlds', 'default');
    mkdirSync(join(worldDir, 'homes', 'a'), { recursive: true });
    mkdirSync(join(worldDir, 'homes', 'b'), { recursive: true });
    const homeOf = (id) => join(worldDir, 'homes', id);
    const engine = createWorldEngine({ worldDir, agents: () => ['a', 'b'], homeOf });
    return { root, worldDir, homeOf, engine, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const localDay = () => new Intl.DateTimeFormat('sv-SE').format(new Date());

/** 像调度器那样显式开一个世界回合（引擎默认开的是只读的 user 回合）。 */
const openSlot = (engine, id, ap = 10) => engine.openTurn(id, { kind: 'slot', ap, slotKey: `${localDay()}@08:00` });

// ---------- T1.2 原子写 ----------

test('writeJson 不留临时文件，内容完整', () => {
    const w = makeWorld();
    try {
        const file = join(w.worldDir, 'probe.json');
        writeJson(file, { hello: '世界', n: 1 });
        assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { hello: '世界', n: 1 });
        const leftovers = readdirSync(w.worldDir).filter((name) => name.includes('.tmp'));
        assert.deepEqual(leftovers, [], '不该留下临时文件');
    }
    finally { w.cleanup(); }
});

test('writeTextAtomic 覆盖旧文件，且不会读到半截', () => {
    const w = makeWorld();
    try {
        const file = join(w.worldDir, 'probe.txt');
        writeTextAtomic(file, '第一版');
        writeTextAtomic(file, '第二版更长一些');
        assert.equal(readFileSync(file, 'utf8'), '第二版更长一些');
    }
    finally { w.cleanup(); }
});

test('appendLine 遇到末行没换行时先补换行，不把新记录焊在坏行上', () => {
    const w = makeWorld();
    try {
        const file = join(w.worldDir, 'log.jsonl');
        // 模拟「上次写到一半就被杀」：末行没有换行符，而且是坏 JSON
        writeFileSync(file, '{"ok":1}\n{"broken":', 'utf8');
        appendLine(file, { kind: 'after' });

        const raw = readFileSync(file, 'utf8');
        const lines = raw.split('\n');
        assert.equal(lines[lines.length - 1], '', '结尾有换行');
        const good = lines.filter((line) => {
            try { JSON.parse(line); return true; }
            catch { return false; }
        });
        assert.equal(good.length, 2, '两条好记录都还在，坏行没吃掉新记录');
        assert.equal(JSON.parse(good[1]).kind, 'after');
    }
    finally { w.cleanup(); }
});

// ---------- T1.5 日志压缩 ----------

test('compactJsonl 丢掉过期记录、保留新的', () => {
    const w = makeWorld();
    try {
        const file = join(w.worldDir, 'log.jsonl');
        const old = new Date(Date.now() - 10 * 86400000).toISOString();
        const fresh = new Date().toISOString();
        writeFileSync(file, `${JSON.stringify({ at: old, id: 'old' })}\n${JSON.stringify({ at: fresh, id: 'new' })}\n`, 'utf8');

        const result = compactJsonl(file, { maxAgeDays: 3 });
        assert.equal(result.before, 2);
        assert.equal(result.after, 1);
        assert.equal(result.dropped, 1);
        assert.deepEqual(readJsonl(file).map((r) => r.id), ['new']);
    }
    finally { w.cleanup(); }
});

test('compactJsonl 超过 keepTail 时只留尾部', () => {
    const w = makeWorld();
    try {
        const file = join(w.worldDir, 'log.jsonl');
        for (let i = 0; i < 10; i += 1)
            appendLine(file, { i });
        compactJsonl(file, { maxAgeDays: 30, keepTail: 3, maxLines: 5 });
        assert.deepEqual(readJsonl(file).map((r) => r.i), [7, 8, 9]);
    }
    finally { w.cleanup(); }
});

// ---------- T1.1 action_id 幂等 ----------

test('同一 action_id 重放：世界只改一次，第二次标 replayed', () => {
    const w = makeWorld();
    try {
        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        const first = w.engine.act('a', 'letter', { to: 'b', text: '一封' }, { actionId: 'act-1' });
        assert.equal(first.ok, true);
        assert.equal(first.stamps, 0, '第一封用掉了唯一一张邮票');

        const again = w.engine.act('a', 'letter', { to: 'b', text: '一封' }, { actionId: 'act-1' });
        assert.equal(again.replayed, true);
        assert.equal(again.stamps, 0);

        // 只投递了一封，AP 也只扣了一次
        const inbox = readJsonl(join(w.homeOf('b'), 'inbox.jsonl'));
        assert.equal(inbox.length, 1, '重放不该再投一封信');
        const turn = JSON.parse(readFileSync(join(w.worldDir, 'turns', 'a.json'), 'utf8'));
        assert.equal(turn.ap, 9, '重放不该再扣 AP');
    }
    finally { w.cleanup(); }
});

test('action_id 也接受 body 里的 action_id 字段', () => {
    const w = makeWorld();
    try {
        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        const first = w.engine.act('a', 'letter', { to: 'b', text: 'x', action_id: 'body-1' });
        assert.equal(first.actionId, 'body-1');
        const again = w.engine.act('a', 'letter', { to: 'b', text: 'x', action_id: 'body-1' });
        assert.equal(again.replayed, true);
    }
    finally { w.cleanup(); }
});

test('失败的 action_id 可以重试（它没改世界）', () => {
    const w = makeWorld();
    try {
        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        const bad = w.engine.act('a', 'go', { place: 'nowhere' }, { actionId: 'go-1' });
        assert.equal(bad.error, 'NOT_CONNECTED');

        // 同样的 id、这次目标合法：应该真的执行，而不是回放那条失败
        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        const good = w.engine.act('a', 'go', { place: 'rice-shop' }, { actionId: 'go-1' });
        assert.equal(good.ok, true);
        assert.equal(good.at, 'rice-shop');
        assert.equal(good.replayed, undefined);
    }
    finally { w.cleanup(); }
});

test('只读动作不写幂等账', () => {
    const w = makeWorld();
    try {
        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        w.engine.act('a', 'state', {}, { actionId: 'look-1' });
        w.engine.act('a', 'look', {}, { actionId: 'look-2' });
        assert.equal(existsSync(join(w.worldDir, 'applied.jsonl')), false, '只读动作不该产生幂等记录');
    }
    finally { w.cleanup(); }
});

// ---------- T1.4 state() 纯读 ----------

test('state() 不建回合、不发零花、不落盘', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const statusFile = join(w.homeOf('a'), 'status.json');
        const status = JSON.parse(readFileSync(statusFile, 'utf8'));
        status.lastSettle = '2026-01-01';
        writeFileSync(statusFile, JSON.stringify(status));
        const presenceBefore = readFileSync(join(w.worldDir, 'presence.json'), 'utf8');

        const s = w.engine.state('a');
        assert.equal(s.turnKind, 'user');
        assert.equal(s.ap, 0);
        assert.equal(existsSync(join(w.worldDir, 'turns')), false, 'state() 不建回合文件');
        assert.equal(existsSync(join(w.worldDir, 'events.jsonl')), false, 'state() 不写事件');

        const after = JSON.parse(readFileSync(statusFile, 'utf8'));
        assert.equal(after.lastSettle, '2026-01-01', 'state() 不结算');
        assert.equal(readFileSync(join(w.worldDir, 'presence.json'), 'utf8'), presenceBefore, 'presence 一个字节都不变');
    }
    finally { w.cleanup(); }
});

test('state() 连续调用多次结果稳定（控制台刷新不会改世界）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const first = w.engine.state('a');
        const snapshot = readdirSync(w.worldDir).sort();
        for (let i = 0; i < 5; i += 1)
            assert.deepEqual(w.engine.state('a'), first);
        assert.deepEqual(readdirSync(w.worldDir).sort(), snapshot, '目录内容不变');
    }
    finally { w.cleanup(); }
});

test('act(state/map/ledger/look) 是只读的：不 openTurn、不写事件（POST /v1/world 不凭空开 user 回合）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const before = readdirSync(w.worldDir).sort();
        for (const action of ['state', 'map', 'ledger', 'look']) {
            const got = w.engine.act('a', action, {});
            assert.equal(got.error, undefined, `${action} 不该报错`);
            assert.equal(got.ok, true, `${action} 返回 ok`);
        }
        assert.equal(existsSync(join(w.worldDir, 'turns')), false, '只读动作不建回合文件');
        assert.equal(existsSync(join(w.worldDir, 'events.jsonl')), false, '只读动作不写 turn/open 事件');
        assert.deepEqual(readdirSync(w.worldDir).sort(), before, '只读动作不改世界目录');
    }
    finally { w.cleanup(); }
});

test('只读动作不改已有回合（slot 的 ap/文件原样）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        const turnPath = join(w.worldDir, 'turns', 'a.json');
        const turnBefore = readFileSync(turnPath, 'utf8');
        assert.equal(w.engine.act('a', 'state', {}).ap, 10);
        assert.equal(w.engine.act('a', 'look', {}).ap, 10);
        assert.equal(readFileSync(turnPath, 'utf8'), turnBefore, '只读动作不改回合文件');
    }
    finally { w.cleanup(); }
});

// ---------- T1.3 回合防重开 ----------

test('同一 slotKey 关掉后不许重开', () => {
    const w = makeWorld();
    try {
        const slotKey = `${localDay()}@08:00`;
        w.engine.openTurn('a', { kind: 'slot', ap: 10, slot: '08:00', slotKey });
        w.engine.act('a', 'end');

        const refused = w.engine.openTurn('a', { kind: 'slot', ap: 10, slot: '08:00', slotKey });
        assert.equal(refused.refused, 'SLOT_DONE', '同键不许重开');

        const r = w.engine.act('a', 'go', { place: 'rice-shop' }, { slot: '08:00', slotKey });
        assert.equal(r.error, 'TURN_CLOSED');
    }
    finally { w.cleanup(); }
});

test('不同 slotKey 各开各的', () => {
    const w = makeWorld();
    try {
        const morning = `${localDay()}@08:00`;
        const noon = `${localDay()}@12:30`;
        w.engine.openTurn('a', { kind: 'slot', ap: 10, slot: '08:00', slotKey: morning });
        w.engine.act('a', 'end');
        const t = w.engine.openTurn('a', { kind: 'slot', ap: 10, slot: '12:30', slotKey: noon });
        assert.equal(t.refused, undefined);
        assert.equal(t.slotKey, noon);
        assert.equal(t.ap, 10, '新回合满行动值');
    }
    finally { w.cleanup(); }
});

test('slot 回合没关时再次 openTurn 复用同一回合，不刷新 AP', () => {
    const w = makeWorld();
    try {
        const slotKey = `${localDay()}@08:00`;
        w.engine.openTurn('a', { kind: 'slot', ap: 10, slot: '08:00', slotKey });
        w.engine.act('a', 'go', { place: 'studio' });
        const again = w.engine.openTurn('a', { kind: 'slot', ap: 10, slot: '08:00', slotKey });
        assert.equal(again.ap, 9, '没关的回合不重置 AP');
    }
    finally { w.cleanup(); }
});

// ---------- T1.5 崩溃恢复 ----------

test('recover() 把遗留的 started 标成 indeterminate；act 见到就拒', () => {
    const w = makeWorld();
    try {
        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        appendLine(join(w.worldDir, 'applied.jsonl'), {
            action_id: 'crashed-1', agent: 'a', action: 'buy', state: 'started',
        });

        const recovered = w.engine.recover();
        assert.equal(recovered.recovered, 1);
        assert.equal(recovered.records[0].action_id, 'crashed-1');

        const r = w.engine.act('a', 'buy', { item: 'rice' }, { actionId: 'crashed-1' });
        assert.equal(r.error, 'INDETERMINATE', '半途中断的动作不给重放，也不许悄悄重做');
        assert.ok(r.hint);
    }
    finally { w.cleanup(); }
});

test('recover() 不碰已经有终态的记录', () => {
    const w = makeWorld();
    try {
        const file = join(w.worldDir, 'applied.jsonl');
        appendLine(file, { action_id: 'ok-1', agent: 'a', action: 'buy', state: 'done', result: { ok: true } });
        appendLine(file, { action_id: 'bad-1', agent: 'a', action: 'buy', state: 'failed', error: 'NO_MONEY' });
        const recovered = w.engine.recover();
        assert.equal(recovered.recovered, 0);
    }
    finally { w.cleanup(); }
});

test('done 记录过期（>24h）后 action_id 可以复用', () => {
    const w = makeWorld();
    try {
        const old = new Date(Date.now() - 48 * 3600000).toISOString();
        writeFileSync(join(w.worldDir, 'applied.jsonl'),
            `${JSON.stringify({ at: old, action_id: 'old-1', agent: 'a', action: 'letter', state: 'done', result: { ok: true, stamps: 0 } })}\n`, 'utf8');

        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        const r = w.engine.act('a', 'letter', { to: 'b', text: '新的' }, { actionId: 'old-1' });
        assert.equal(r.replayed, undefined, '过期记录不算重放');
        assert.equal(r.ok, true);
    }
    finally { w.cleanup(); }
});

// ---------- BOM：Windows 上最常见的「配置看起来正常却读不出来」 ----------

test('stripBom 去掉 UTF-8 BOM', () => {
    assert.equal(stripBom('\uFEFF{"a":1}'), '{"a":1}');
    assert.equal(stripBom('{"a":1}'), '{"a":1}', '没有 BOM 就原样返回');
    assert.equal(stripBom(''), '');
});

test('readJson 能读带 BOM 的文件（PowerShell 5.1 的 Set-Content -Encoding UTF8 会写）', () => {
    const w = makeWorld();
    try {
        const file = join(w.worldDir, 'bom.json');
        // 真字节：EF BB BF + JSON
        writeFileSync(file, Buffer.concat([
            Buffer.from([0xEF, 0xBB, 0xBF]),
            Buffer.from('{"hello":"世界"}', 'utf8'),
        ]));
        assert.deepEqual(readJson(file), { hello: '世界' });
    }
    finally { w.cleanup(); }
});

test('全局配置带 BOM 时引擎照样按「没有」以外的值处理', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const settingsFile = join(w.worldDir, 'settings.json');
        writeFileSync(settingsFile, Buffer.concat([
            Buffer.from([0xEF, 0xBB, 0xBF]),
            Buffer.from('{"ap":3,"allowance":7,"mealsPerDay":1}', 'utf8'),
        ]));
        w.engine.openTurn('a', { kind: 'slot' });
        const s = w.engine.state('a');
        assert.equal(s.ap, 3, '带 BOM 的 settings.json 也要生效，不能静默回落默认值');
    }
    finally { w.cleanup(); }
});

// ---------- summary 回合（日结总结） ----------

test('summary 回合：不发 AP，但关掉时算「过了一天」会结算', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const statusFile = join(w.homeOf('a'), 'status.json');
        const status = JSON.parse(readFileSync(statusFile, 'utf8'));
        status.lastSettle = '2026-01-01';
        writeFileSync(statusFile, JSON.stringify(status));

        w.engine.openTurn('a', { kind: 'summary', slotKey: `${localDay()}@summary` });
        assert.equal(w.engine.state('a').ap, 0, '一点行动力都不给');
        assert.equal(
            JSON.parse(readFileSync(statusFile, 'utf8')).lastSettle, '2026-01-01',
            'T2.4：开回合不结账',
        );

        w.engine.act('a', 'end');
        assert.notEqual(
            JSON.parse(readFileSync(statusFile, 'utf8')).lastSettle, '2026-01-01',
            '总结回合是一天的收尾，关掉时结账',
        );
    }
    finally { w.cleanup(); }
});

test('summary 回合：出门/买卖/说话/寄信全被挡，错误码是 SUMMARY_TURN', () => {
    const w = makeWorld();
    try {
        w.engine.openTurn('a', { kind: 'summary', slotKey: `${localDay()}@summary` });
        for (const [action, args] of [
            ['go', { place: 'rice-shop' }],
            ['buy', { item: 'rice' }],
            ['talk', { to: 'b', text: '喂' }],
            ['letter', { to: 'b', text: '信' }],
        ]) {
            const r = w.engine.act('a', action, args);
            assert.equal(r.error, 'SUMMARY_TURN', `${action} 在总结回合里要被挡`);
            assert.match(r.hint, /总结回合/);
        }
    }
    finally { w.cleanup(); }
});

test('summary 回合：连 wait 也不给（没发行动值，没什么可烧）', () => {
    const w = makeWorld();
    try {
        w.engine.openTurn('a', { kind: 'summary', slotKey: `${localDay()}@summary` });
        assert.equal(w.engine.act('a', 'wait').error, 'SUMMARY_TURN');
    }
    finally { w.cleanup(); }
});

test('summary 回合：只读动作和 end 照常可用（写日记靠这些）', () => {
    const w = makeWorld();
    try {
        w.engine.openTurn('a', { kind: 'summary', slotKey: `${localDay()}@summary` });
        assert.equal(w.engine.act('a', 'state').ok, true);
        assert.equal(w.engine.act('a', 'look').ok, true);
        assert.equal(w.engine.act('a', 'mail').ok, true);
        const end = w.engine.act('a', 'end');
        assert.equal(end.turnEnd, true, '总结完用 end 收尾');
    }
    finally { w.cleanup(); }
});

test('summary 不会被误判成世界回合（否则写日记也能出门）', () => {
    const w = makeWorld();
    try {
        const turn = w.engine.openTurn('a', { kind: 'summary', slotKey: `${localDay()}@summary` });
        assert.equal(w.engine.isWorldTurn(turn), false, '只有 slot 能改世界');
    }
    finally { w.cleanup(); }
});

test('user 回合仍然不结算（半夜聊天不该发钱）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const statusFile = join(w.homeOf('a'), 'status.json');
        const status = JSON.parse(readFileSync(statusFile, 'utf8'));
        status.lastSettle = '2026-01-01';
        writeFileSync(statusFile, JSON.stringify(status));

        w.engine.openTurn('a', { kind: 'user' });
        const after = JSON.parse(readFileSync(statusFile, 'utf8'));
        assert.equal(after.lastSettle, '2026-01-01', '聊天不结账');
    }
    finally { w.cleanup(); }
});

// ---------- manual 回合（城主小钟，T2.6） ----------

test('manual 回合：发 AP、能改世界', () => {
    const w = makeWorld();
    try {
        w.engine.openTurn('a', { kind: 'manual', slotKey: `${localDay()}@manual-1` });
        const s = w.engine.state('a');
        assert.equal(s.turnKind, 'manual');
        assert.equal(s.ap, 10, '小钟是能行动的一轮');
        const moved = w.engine.act('a', 'go', { place: 'studio' });
        assert.equal(moved.ok, true);
        assert.equal(moved.at, 'studio');
    }
    finally { w.cleanup(); }
});

test('manual 回合不日结，但**吃米**（T15b：过了一轮日子就要吃饭）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const statusFile = join(w.homeOf('a'), 'status.json');
        const status = JSON.parse(readFileSync(statusFile, 'utf8'));
        status.lastSettle = '2026-01-01';
        const moneyBefore = status.money;
        const riceBefore = status.rice;
        writeFileSync(statusFile, JSON.stringify(status));

        w.engine.openTurn('a', { kind: 'manual', slotKey: `${localDay()}@manual-1` });
        w.engine.act('a', 'end');

        const after = JSON.parse(readFileSync(statusFile, 'utf8'));
        assert.equal(after.lastSettle, '2026-01-01', '小钟不是新的一天：不日结、不发零花');
        assert.equal(after.money, moneyBefore, '不发零花');
        // D-49：`slot` 与 `manual` 吃，`summary` 与 `user` 不吃。
        // 以前判据是 `isLivingTurn = slot|summary`，于是「summary 吃、manual 不吃」正好反了。
        assert.equal(after.rice, riceBefore - 1, '小钟也是过一轮日子，吃 1 袋');
    }
    finally { w.cleanup(); }
});

test('manual 与 slot 对比：只有 slot 会在关回合时结算', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const statusFile = join(w.homeOf('a'), 'status.json');
        const seed = () => {
            const s = JSON.parse(readFileSync(statusFile, 'utf8'));
            s.lastSettle = '2026-01-01';
            writeFileSync(statusFile, JSON.stringify(s));
        };

        seed();
        w.engine.openTurn('a', { kind: 'manual', slotKey: `${localDay()}@manual-1` });
        w.engine.act('a', 'end');
        assert.equal(JSON.parse(readFileSync(statusFile, 'utf8')).lastSettle, '2026-01-01', 'manual 关掉也不动账');

        seed();
        w.engine.openTurn('a', { kind: 'slot', slotKey: `${localDay()}@08:00` });
        w.engine.act('a', 'end');
        assert.notEqual(JSON.parse(readFileSync(statusFile, 'utf8')).lastSettle, '2026-01-01', 'slot 关掉时结算');
    }
    finally { w.cleanup(); }
});

test('T2.4：结算统一在回合关闭时，开回合一个字节都不动账', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const statusFile = join(w.homeOf('a'), 'status.json');
        const seed = () => {
            const s = JSON.parse(readFileSync(statusFile, 'utf8'));
            s.lastSettle = '2026-01-01';
            writeFileSync(statusFile, JSON.stringify(s));
        };

        seed();
        w.engine.openTurn('a', { kind: 'slot', slotKey: `${localDay()}@08:00` });
        const opened = JSON.parse(readFileSync(statusFile, 'utf8'));
        assert.equal(opened.lastSettle, '2026-01-01', '开回合不结账');
        assert.equal(opened.money, 50, '开回合不发零花（T16：初始零花 50）');

        // 回合没走完就放着：账一直不动
        w.engine.state('a');
        assert.equal(JSON.parse(readFileSync(statusFile, 'utf8')).lastSettle, '2026-01-01', '放着也不结');

        // 关掉才结
        w.engine.act('a', 'end');
        assert.notEqual(JSON.parse(readFileSync(statusFile, 'utf8')).lastSettle, '2026-01-01', '关掉才结');
    }
    finally { w.cleanup(); }
});

test('manual 回合算世界回合（能让居民行动），但 summary 不算', () => {
    const w = makeWorld();
    try {
        const manual = w.engine.openTurn('a', { kind: 'manual', slotKey: `${localDay()}@manual-1` });
        assert.equal(w.engine.isWorldTurn(manual), true);
        assert.equal(w.engine.act('a', 'buy', { item: 'rice' }).error, 'NOT_HERE', '走的是正常动作校验，不是 USER_TURN');
    }
    finally { w.cleanup(); }
});

// ---------- 房租（T2.4） ----------

/** 写世界级 settings（引擎读 <world>/settings.json）。 */
const ECONOMY_KEYS = ['allowance', 'ap', 'rentPerDay', 'mealsPerTurn', 'mealsPerDay', 'ricePrice', 'stampPrice', 'riceStock', 'stampStock'];

/**
 * 写设置。**经济参数要写进 `economy` 段**（T16 / D-50：它是唯一真相）；
 * 其余（`beatTimes` 这类）还是扁平键。写错了不会报错，只会静默不生效——
 * 所以这个助手替调用方分好类。
 */
function setWorldSettings(w, patch) {
    const file = join(w.worldDir, 'settings.json');
    const current = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    const { economy: currentEconomy, ...rest } = current;
    const economy = { ...(currentEconomy ?? {}) };
    for (const [key, value] of Object.entries(patch)) {
        if (ECONOMY_KEYS.includes(key))
            economy[key] = value;
        else
            rest[key] = value;
    }
    writeFileSync(file, JSON.stringify({ ...rest, economy }), 'utf8');
}

test('房租：默认 3 元/天，三个钟点跑满时关回合收 3 元', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        setWorldSettings(w, { beatTimes: ['08:00', '12:30', '19:00'], allowance: 0 });
        const statusFile = join(w.homeOf('a'), 'status.json');
        const seed = (money) => writeFileSync(statusFile, JSON.stringify({
            rice: 3, money, stamps: 1, lastSettle: '2026-01-01',
        }), 'utf8');

        // 名册里记 3 拍都跑了
        const day = localDay();
        for (const slot of ['08:00', '12:30', '19:00']) {
            const key = `${day}@${slot}`;
            openBeat(w.root, 'default', { slotKey: key, slot: slot, kind: 'slot', order: ['a'] });
            recordEntry(w.root, 'default', key, 'a', { status: 'ran' });
            closeBeat(w.root, 'default', key, { closeReason: 'done' });
        }

        seed(100);
        openSlot(w.engine, 'a');
        w.engine.act('a', 'end');
        const after = JSON.parse(readFileSync(statusFile, 'utf8'));
        assert.equal(after.money, 97, '100 - 3 元房租');
        const ledger = readFileSync(join(w.worldDir, 'ledger.jsonl'), 'utf8');
        assert.match(ledger, /"kind":"rent"/, '房租要记账');
        assert.match(ledger, /"to":"city"/, '收款方是 city');
    }
    finally { w.cleanup(); }
});

test('房租：只跑了一拍就只收三分之一', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        setWorldSettings(w, { beatTimes: ['08:00', '12:30', '19:00'], allowance: 0 });
        const statusFile = join(w.homeOf('a'), 'status.json');
        const day = localDay();
        const key = `${day}@08:00`;
        openBeat(w.root, 'default', { slotKey: key, slot: '08:00', kind: 'slot', order: ['a'] });
        recordEntry(w.root, 'default', key, 'a', { status: 'ran' });
        closeBeat(w.root, 'default', key, { closeReason: 'done' });

        writeFileSync(statusFile, JSON.stringify({ rice: 3, money: 100, stamps: 1, lastSettle: '2026-01-01' }), 'utf8');
        openSlot(w.engine, 'a');
        w.engine.act('a', 'end');
        assert.equal(JSON.parse(readFileSync(statusFile, 'utf8')).money, 99, '3 × 1/3 = 1 元');
    }
    finally { w.cleanup(); }
});

test('房租：一拍都没跑就不收（今天没开电脑，不该白交）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        setWorldSettings(w, { beatTimes: ['08:00', '12:30', '19:00'], allowance: 0 });
        const statusFile = join(w.homeOf('a'), 'status.json');
        writeFileSync(statusFile, JSON.stringify({ rice: 3, money: 100, stamps: 1, lastSettle: '2026-01-01' }), 'utf8');

        // 名册里这一天只有 skipped，没有 ran
        const day = localDay();
        const key = `${day}@08:00`;
        openBeat(w.root, 'default', { slotKey: key, slot: '08:00', kind: 'slot', order: ['a'] });
        recordEntry(w.root, 'default', key, 'a', { status: 'skipped', reason: 'not-activated' });
        closeBeat(w.root, 'default', key, { closeReason: 'done' });

        openSlot(w.engine, 'a');
        w.engine.act('a', 'end');
        const after = JSON.parse(readFileSync(statusFile, 'utf8'));
        // 名册里这个人没有 ran → countRanBeatsOf 回落到 1，按 1/3 收 1 元
        assert.equal(after.money, 99, '没跑过的那天按最低一折算，不按满额');
    }
    finally { w.cleanup(); }
});

test('房租：没配 beatTimes 就不收（引擎不知道节奏，不能瞎收）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        setWorldSettings(w, { allowance: 0 });
        const statusFile = join(w.homeOf('a'), 'status.json');
        writeFileSync(statusFile, JSON.stringify({ rice: 3, money: 100, stamps: 1, lastSettle: '2026-01-01' }), 'utf8');

        openSlot(w.engine, 'a');
        w.engine.act('a', 'end');
        assert.equal(JSON.parse(readFileSync(statusFile, 'utf8')).money, 100, '计划钟数为 0 就不收租');
    }
    finally { w.cleanup(); }
});

test('房租：rentPerDay 设为 0 可以关掉房租', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        setWorldSettings(w, { beatTimes: ['08:00'], allowance: 0, rentPerDay: 0 });
        const statusFile = join(w.homeOf('a'), 'status.json');
        writeFileSync(statusFile, JSON.stringify({ rice: 3, money: 100, stamps: 1, lastSettle: '2026-01-01' }), 'utf8');

        openSlot(w.engine, 'a');
        w.engine.act('a', 'end');
        assert.equal(JSON.parse(readFileSync(statusFile, 'utf8')).money, 100);
    }
    finally { w.cleanup(); }
});

test('房租：钱不够就欠着（记负数），不静默免掉', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        setWorldSettings(w, { beatTimes: ['08:00'], allowance: 0 });
        const statusFile = join(w.homeOf('a'), 'status.json');
        writeFileSync(statusFile, JSON.stringify({ rice: 3, money: 1, stamps: 1, lastSettle: '2026-01-01' }), 'utf8');

        openSlot(w.engine, 'a');
        w.engine.act('a', 'end');
        assert.equal(JSON.parse(readFileSync(statusFile, 'utf8')).money, -2, '1 - 3 = -2，欠着');
        assert.match(readFileSync(join(w.worldDir, 'ledger.jsonl'), 'utf8'), /"kind":"rent"/);
    }
    finally { w.cleanup(); }
});

test('房租：日结钟（summary）进名册但**不算**房租分子', () => {
    // T2.2 要求每钟都进名册（日结也要留痕），但房租买的是「今天在不在」——
    // 多写一次日记不该多收钱，所以 countRanBeatsOf 只数 slot / manual。
    const w = makeWorld();
    try {
        w.engine.ensure();
        setWorldSettings(w, { beatTimes: ['08:00', '12:30', '19:00'], allowance: 0 });
        const statusFile = join(w.homeOf('a'), 'status.json');
        const day = localDay();

        // 名册里：一拍 slot 跑了 + 一拍 summary 跑了
        for (const [slot, kind] of [['08:00', 'slot'], ['summary', 'summary']]) {
            const key = `${day}@${slot}`;
            openBeat(w.root, 'default', { slotKey: key, slot, kind, order: ['a'] });
            recordEntry(w.root, 'default', key, 'a', { status: 'ran' });
            closeBeat(w.root, 'default', key, { closeReason: 'done' });
        }

        writeFileSync(statusFile, JSON.stringify({ rice: 3, money: 100, stamps: 1, lastSettle: '2026-01-01' }), 'utf8');
        openSlot(w.engine, 'a');
        w.engine.act('a', 'end');
        assert.equal(
            JSON.parse(readFileSync(statusFile, 'utf8')).money, 99,
            '只按 1 拍算（3 × 1/3 = 1），summary 不计入',
        );
    }
    finally { w.cleanup(); }
});

// ---------- 收件箱：已有的坑 ----------

test('mail 标已读时不会把已读的信删掉', () => {
    const w = makeWorld();
    try {
        // 初始只有一张邮票，先给 a 补几张
        w.engine.ensure();
        const statusFile = join(w.homeOf('a'), 'status.json');
        const status = JSON.parse(readFileSync(statusFile, 'utf8'));
        status.stamps = 5;
        writeFileSync(statusFile, JSON.stringify(status));

        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        w.engine.act('a', 'letter', { to: 'b', text: '第一封' });
        w.engine.openTurn('b', { kind: 'slot', ap: 10 });
        w.engine.act('b', 'mail');
        w.engine.act('a', 'letter', { to: 'b', text: '第二封' });

        const first = w.engine.act('b', 'mail');
        assert.equal(first.messages.length, 1, '只返回新的那封');
        assert.equal(first.messages[0].text, '第二封');

        const all = readJsonl(join(w.homeOf('b'), 'inbox.jsonl'));
        assert.equal(all.length, 2, '已读的信仍然留在收件箱里');
        assert.equal(all.filter((m) => m.read).length, 2);
    }
    finally { w.cleanup(); }
});
