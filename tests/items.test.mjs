/**
 * I 系列：文档驱动的商品 / 背包（items.json + inventory.json）。
 *
 * 钉住的口径：
 *   1. 商品数据校验：坏条目进 errors 不崩；id 重复后一条忽略；
 *   2. 背包：容量 8、同类堆叠、满了买不了（INVENTORY_FULL）；
 *   3. 买新商品进背包（米/邮票仍走老字段，不进背包）；
 *   4. 用道具：ap 加行动值（perTurnLimit / capAboveBase）、flavor 纯描述；不扣 AP；
 *   5. bag 动作只读（不 openTurn、不写事件）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createWorldEngine } from '../gateway/world.mjs';
import {
    addToBag, bagSummary, canAddToBag, normalizeInventory, normalizeItem, normalizeItemsFile, takeFromBag,
} from '../plugin/lib/items.mjs';

const ENERGY = { id: 'energy-tea', name: '提神茶', kind: 'consumable', price: 8, stock: 5, desc: '喝一口，脑子清醒一点。', effect: { type: 'ap', amount: 3, perTurnLimit: 1, capAboveBase: 3 } };
const SNACK = { id: 'snack', name: '点心', kind: 'consumable', price: 3, stock: 5, desc: '甜的。', effect: { type: 'flavor', line: '点心很甜，心情好了一点。' } };
const GIFT = { id: 'flower', name: '小花', kind: 'gift', price: 5, stock: 5, desc: '一朵小花。', effect: { type: 'flavor', line: '花很香。' } };

function makeWorld(items = [ENERGY, SNACK]) {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-items-'));
    const worldDir = join(root, 'worlds', 'default');
    mkdirSync(join(worldDir, 'homes', 'a'), { recursive: true });
    mkdirSync(join(worldDir, 'homes', 'b'), { recursive: true });
    const homeOf = (id) => join(worldDir, 'homes', id);
    const engine = createWorldEngine({ worldDir, agents: () => ['a', 'b'], homeOf });
    writeFileSync(join(worldDir, 'items.json'), JSON.stringify({ schemaVersion: 1, items }, null, 2), 'utf8');
    return { root, worldDir, homeOf, engine, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
const statusFile = (w, id) => join(w.homeOf(id), 'status.json');
const bagFile = (w, id) => join(w.homeOf(id), 'inventory.json');
const setMoney = (w, id, money) => {
    const f = statusFile(w, id);
    const cur = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
    writeFileSync(f, JSON.stringify({ ...cur, money }), 'utf8');
};
const readBag = (w, id) => JSON.parse(readFileSync(bagFile(w, id), 'utf8'));

test('normalizeItem：合法商品通过；坏 id / effect / price 报错', () => {
    const ok = normalizeItem(ENERGY);
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.item.effect, { type: 'ap', amount: 3, perTurnLimit: 1, capAboveBase: 3 });
    assert.equal(normalizeItem(SNACK).ok, true);
    assert.equal(normalizeItem({ ...ENERGY, id: 'Bad Id' }).ok, false);
    assert.equal(normalizeItem({ ...ENERGY, price: 0 }).ok, false);
    assert.equal(normalizeItem({ ...ENERGY, effect: { type: 'fly' } }).ok, false, '未知 effect 类型要改代码');
    assert.equal(normalizeItem({ ...ENERGY, effect: { type: 'ap', amount: 0 } }).ok, false);
    assert.equal(normalizeItem({ ...ENERGY, kind: 'weapon' }).ok, false);
});

test('normalizeItemsFile：重复 id 后一条忽略；坏条目进 errors 不崩', () => {
    const r = normalizeItemsFile({ schemaVersion: 1, items: [ENERGY, { id: 'bad' }, { ...ENERGY, name: '重复的提神茶' }, SNACK] });
    assert.equal(r.items.length, 2);
    assert.deepEqual(r.items.map((i) => i.id), ['energy-tea', 'snack']);
    assert.equal(r.errors.length, 2);
    assert.match(r.errors[0].error, /bad/);
    assert.match(r.errors[1].error, /重复/);
});

test('背包：默认容量 8、同类堆叠、满了 INVENTORY_FULL、take 不够返回 null', () => {
    const empty = normalizeInventory(undefined);
    assert.equal(empty.capacity, 8);
    let inv = addToBag(empty, 'energy-tea', 2);
    inv = addToBag(inv, 'energy-tea', 1);
    assert.equal(inv.slots['energy-tea'], 3, '同类堆叠');
    assert.equal(canAddToBag(inv, 'snack').ok, true);
    const full = { schemaVersion: 1, capacity: 2, slots: { a: 1, b: 1 } };
    assert.equal(canAddToBag(full, 'c').ok, false);
    assert.equal(canAddToBag(full, 'a').ok, true, '已有同 id 堆叠不算新格');
    const summary = bagSummary(inv, [ENERGY]);
    assert.equal(summary.used, 1);
    assert.deepEqual(summary.items, [{ id: 'energy-tea', name: '提神茶', count: 3 }]);
    assert.equal(takeFromBag(inv, 'energy-tea', 3).slots['energy-tea'], undefined);
    assert.equal(takeFromBag(inv, 'energy-tea', 9), null);
});

test('买商品进背包 → use 加 AP（每回合 1 次、上限基础+3）→ 再 use 被拒', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        setMoney(w, 'a', 100);
        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        assert.equal(w.engine.act('a', 'go', { place: 'rice-shop' }).ok, true);
        const bought = w.engine.act('a', 'buy', { item: 'energy-tea', qty: 1 });
        assert.equal(bought.ok, true, JSON.stringify(bought));
        assert.equal(bought.cost, 8);
        assert.equal(bought.money, 92);
        assert.equal(readBag(w, 'a').slots['energy-tea'], 1);
        assert.equal(w.engine.act('a', 'bag').items.find((i) => i.id === 'energy-tea').count, 1);
        const beforeUse = w.engine.state('a').ap;
        const used = w.engine.act('a', 'use', { item: 'energy-tea' });
        assert.equal(used.ok, true, JSON.stringify(used));
        assert.equal(used.ap, beforeUse + 3, '提神茶 +3 AP（没超 基础+3 的上限）');
        assert.equal(readBag(w, 'a').slots['energy-tea'], undefined, '用掉就没了');
        // 再买一个同回合用：perTurnLimit=1
        assert.equal(w.engine.act('a', 'buy', { item: 'energy-tea', qty: 1 }).ok, true);
        const again = w.engine.act('a', 'use', { item: 'energy-tea' });
        assert.equal(again.error, 'ITEM_LIMIT');
    }
    finally { w.cleanup(); }
});

test('use flavor 返回描述；没有道具 NO_ITEM；state 带 bag；bag 动作只读', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        setMoney(w, 'a', 100);
        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        w.engine.act('a', 'go', { place: 'rice-shop' });
        assert.equal(w.engine.act('a', 'buy', { item: 'snack', qty: 2 }).ok, true);
        const r = w.engine.act('a', 'use', { item: 'snack' });
        assert.equal(r.ok, true);
        assert.equal(r.line, '点心很甜，心情好了一点。');
        assert.equal(readBag(w, 'a').slots.snack, 1);
        assert.equal(w.engine.act('a', 'use', { item: 'nope' }).error, 'NO_ITEM');
        assert.ok(Array.isArray(w.engine.state('a').bag), 'state 带 bag');
    }
    finally { w.cleanup(); }
});

test('背包满时买不了（INVENTORY_FULL），不扣钱不扣 AP', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        setMoney(w, 'a', 100);
        const slots = {};
        for (let i = 0; i < 8; i += 1) slots[`junk-${i}`] = 1;
        writeFileSync(bagFile(w, 'a'), JSON.stringify({ schemaVersion: 1, capacity: 8, slots }), 'utf8');
        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        w.engine.act('a', 'go', { place: 'rice-shop' });
        const apBefore = w.engine.state('a').ap;
        const r = w.engine.act('a', 'buy', { item: 'energy-tea', qty: 1 });
        assert.equal(r.error, 'INVENTORY_FULL');
        assert.equal(JSON.parse(readFileSync(statusFile(w, 'a'), 'utf8')).money, 100, '没扣钱');
        assert.equal(w.engine.state('a').ap, apBefore, 'buy 没扣 AP（只花了 go 的）');
    }
    finally { w.cleanup(); }
});

test('bag 动作只读：不 openTurn、不写 turns（新世界）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const r = w.engine.act('a', 'bag', {});
        assert.equal(r.ok, true);
        assert.deepEqual(r.items, []);
        assert.equal(existsSync(join(w.worldDir, 'turns')), false, 'bag 不建回合文件');
        assert.equal(existsSync(join(w.worldDir, 'events.jsonl')), false, 'bag 不写事件');
    }
    finally { w.cleanup(); }
});

test('背包里的道具可以 give 给同地点的人（进对方背包）', () => {
    const w = makeWorld([ENERGY, SNACK, GIFT]);
    try {
        w.engine.ensure();
        setMoney(w, 'a', 100);
        w.engine.openTurn('a', { kind: 'slot', ap: 10 });
        w.engine.act('a', 'go', { place: 'rice-shop' });
        assert.equal(w.engine.act('a', 'buy', { item: 'flower', qty: 1 }).ok, true);
        const presenceFile = join(w.worldDir, 'presence.json');
        const presence = JSON.parse(readFileSync(presenceFile, 'utf8'));
        presence.b = { ...(presence.b || {}), place: 'rice-shop', at: new Date().toISOString() };
        writeFileSync(presenceFile, JSON.stringify(presence), 'utf8');
        const r = w.engine.act('a', 'give', { to: 'b', item: 'flower', qty: 1 });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(readBag(w, 'b').slots.flower, 1, 'b 的背包里有了');
        assert.equal(readBag(w, 'a').slots.flower, undefined, 'a 的没了');
    }
    finally { w.cleanup(); }
});
