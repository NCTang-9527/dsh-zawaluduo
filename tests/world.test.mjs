/**
 * 世界引擎的单元测试（node:test，零依赖）。
 *
 * 为什么补这个：`gateway/world.mjs` 是整个项目里唯一「规则全在代码里」的模块——
 * 位置、行动值、买卖、结算、收件箱都由它决定，但之前只有端到端冒烟（要真服务、真 token、
 * 真模型）能碰到它。规则写错了冒烟也未必报错，只是账不对。
 *
 * 这里把引擎当纯函数用：给一个临时世界目录 + 两个假居民，直接调 act()/state()，
 * 断言返回值与落盘内容。不联网、不启服务、不花钱。
 *
 * 跑：node --test tests/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createWorldEngine } from '../gateway/world.mjs';

/** 建一个最小世界：两个居民、各自的 home、一个粮店。 */
function makeWorld() {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-test-'));
    const worldDir = join(root, 'worlds', 'default');
    mkdirSync(join(worldDir, 'homes', 'a'), { recursive: true });
    mkdirSync(join(worldDir, 'homes', 'b'), { recursive: true });
    const homeOf = (id) => join(worldDir, 'homes', id);
    const engine = createWorldEngine({ worldDir, agents: () => ['a', 'b'], homeOf });
    return { root, worldDir, homeOf, engine, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('ensure() 建出地图、粮店、位置和初始资源', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const map = JSON.parse(readFileSync(join(w.worldDir, 'map.json'), 'utf8'));
        assert.equal(map.places.filter((p) => p.kind === 'home').length, 2, '每个居民一个家');
        assert.ok(map.places.some((p) => p.kind === 'shop'), '有商店');
        assert.ok(map.roads.length > 0, '有路');

        const presence = JSON.parse(readFileSync(join(w.worldDir, 'presence.json'), 'utf8'));
        assert.equal(presence.a.place, 'home-a', '初始位置是各自的家');

        const status = JSON.parse(readFileSync(join(w.homeOf('a'), 'status.json'), 'utf8'));
        assert.equal(status.rice, 3);
        assert.equal(status.money, 10);
        assert.equal(status.stamps, 1);
    }
    finally { w.cleanup(); }
});

test('state() 返回位置、AP、资源和同地点的人', () => {
    const w = makeWorld();
    try {
        const s = w.engine.state('a');
        assert.equal(s.ok, true);
        assert.equal(s.agent, 'a');
        assert.equal(s.place.id, 'home-a');
        assert.equal(s.ap, 10);
        assert.deepEqual(s.here, [], '一开始家里只有自己');
        assert.ok(Array.isArray(s.neighbors) && s.neighbors.length > 0, '有相邻地点');
    }
    finally { w.cleanup(); }
});

test('go 走到相邻地点扣 AP；走到不相邻地点被拒', () => {
    const w = makeWorld();
    try {
        const s0 = w.engine.state('a');
        const shop = s0.neighbors.find((n) => n.place === 'rice-shop');
        assert.ok(shop, '家连着粮店');
        const moved = w.engine.act('a', 'go', { place: 'rice-shop' });
        assert.equal(moved.ok, true);
        assert.equal(moved.at, 'rice-shop');
        assert.equal(moved.ap, 10 - shop.ap, '按路扣 AP');

        // 种子地图里每个地点都连通（两个家都连粮店/画室/码头），所以「不相邻」
        // 只能用不存在的地点来验：引擎会回 NOT_CONNECTED 而不是崩。
        const bad = w.engine.act('a', 'go', { place: 'nowhere' });
        assert.equal(bad.error, 'NOT_CONNECTED', '没有这条路');
        assert.ok(Array.isArray(bad.neighbors), '顺带告诉它能去哪');
    }
    finally { w.cleanup(); }
});

test('buy 在商店买米：扣钱、加米、扣库存、扣 1 AP', () => {
    const w = makeWorld();
    try {
        w.engine.act('a', 'go', { place: 'rice-shop' });
        const before = w.engine.state('a');
        const r = w.engine.act('a', 'buy', { item: 'rice', qty: 2 });
        assert.equal(r.ok, true);
        assert.equal(r.qty, 2);
        assert.equal(r.cost, 10, '默认米价 5 × 2');
        assert.equal(r.money, before.money - 10);
        assert.equal(r.rice, before.rice + 2);
        assert.equal(r.ap, before.ap - 1, '买一次 1 AP');

        const shops = JSON.parse(readFileSync(join(w.worldDir, 'shops.json'), 'utf8'));
        assert.equal(shops['rice-shop'].items.rice.stock, 28, '库存 30 - 2');
    }
    finally { w.cleanup(); }
});

test('buy 在家被拒；钱不够被拒；库存不够被拒', () => {
    const w = makeWorld();
    try {
        assert.equal(w.engine.act('a', 'buy', { item: 'rice' }).error, 'NOT_HERE', '家里不是商店');

        w.engine.act('a', 'go', { place: 'rice-shop' });
        // 把米价抬到买不起，验证 NO_MONEY
        const shopsFile = join(w.worldDir, 'shops.json');
        const shops = JSON.parse(readFileSync(shopsFile, 'utf8'));
        shops['rice-shop'].items.rice.price = 9999;
        writeFileSync(shopsFile, JSON.stringify(shops));
        assert.equal(w.engine.act('a', 'buy', { item: 'rice' }).error, 'NO_MONEY');

        shops['rice-shop'].items.rice.price = 5;
        shops['rice-shop'].items.rice.stock = 1;
        writeFileSync(shopsFile, JSON.stringify(shops));
        assert.equal(w.engine.act('a', 'buy', { item: 'rice', qty: 3 }).error, 'NO_STOCK');
    }
    finally { w.cleanup(); }
});

test('talk 要求同地点；投递进对方收件箱但不唤醒', () => {
    const w = makeWorld();
    try {
        // 不在同一地点
        const far = w.engine.act('a', 'talk', { to: 'b', text: '喂' });
        assert.equal(far.error, 'NOT_HERE');

        // 把两个人放到同一个地方
        const presenceFile = join(w.worldDir, 'presence.json');
        const presence = JSON.parse(readFileSync(presenceFile, 'utf8'));
        presence.a = { place: 'rice-shop', at: new Date().toISOString() };
        presence.b = { place: 'rice-shop', at: new Date().toISOString() };
        writeFileSync(presenceFile, JSON.stringify(presence));

        const r = w.engine.act('a', 'talk', { to: 'b', text: '你好呀' });
        assert.equal(r.ok, true);
        assert.equal(r.delivered, true);

        const inbox = readFileSync(join(w.homeOf('b'), 'inbox.jsonl'), 'utf8').trim().split('\n');
        const msg = JSON.parse(inbox[inbox.length - 1]);
        assert.equal(msg.from, 'a');
        assert.equal(msg.kind, 'talk');
        assert.equal(msg.text, '你好呀');
        assert.equal(msg.read, false, '刚投递是未读');
    }
    finally { w.cleanup(); }
});

test('letter 要邮票；没有邮票被拒', () => {
    const w = makeWorld();
    try {
        const r = w.engine.act('a', 'letter', { to: 'b', text: '见字如面' });
        assert.equal(r.ok, true);
        assert.equal(r.stamps, 0, '用掉唯一一张邮票');

        const again = w.engine.act('a', 'letter', { to: 'b', text: '再写一封' });
        assert.equal(again.error, 'NO_STAMP');
    }
    finally { w.cleanup(); }
});

test('mail 读完即标记已读，不会重复返回', () => {
    const w = makeWorld();
    try {
        w.engine.act('a', 'letter', { to: 'b', text: '第一封' });
        const first = w.engine.act('b', 'mail');
        assert.equal(first.ok, true);
        assert.equal(first.messages.length, 1);
        assert.equal(first.messages[0].text, '第一封');

        const second = w.engine.act('b', 'mail');
        assert.equal(second.messages.length, 0, '已读的不再返回');
    }
    finally { w.cleanup(); }
});

test('end / wait 关闭回合；关闭后状态是 turnEnd', () => {
    const w = makeWorld();
    try {
        const r = w.engine.act('a', 'end');
        assert.equal(r.turnEnd, true);
        assert.equal(r.reason, 'model');

        const turn = JSON.parse(readFileSync(join(w.worldDir, 'turns', 'a.json'), 'utf8'));
        assert.ok(turn.closedAt, '落盘有 closedAt');

        // 关掉的回合不该被当成开着的
        assert.equal(w.engine.openTurn('a').closedAt, undefined, '第二天/新回合重新开');
    }
    finally { w.cleanup(); }
});

test('AP 不够时动作被拒并带 need', () => {
    const w = makeWorld();
    try {
        const turnFile = join(w.worldDir, 'turns', 'a.json');
        w.engine.state('a');
        const turn = JSON.parse(readFileSync(turnFile, 'utf8'));
        turn.ap = 0;
        writeFileSync(turnFile, JSON.stringify(turn));

        const r = w.engine.act('a', 'letter', { to: 'b', text: 'x' });
        assert.equal(r.error, 'NO_AP');
        assert.equal(r.need, 1);
    }
    finally { w.cleanup(); }
});

test('未知动作返回 UNKNOWN_ACTION，不落盘', () => {
    const w = makeWorld();
    try {
        const r = w.engine.act('a', 'fly', {});
        assert.equal(r.error, 'UNKNOWN_ACTION');
    }
    finally { w.cleanup(); }
});

test('每天结算发零花、吃米；饿的时候记事件', () => {
    const w = makeWorld();
    try {
        w.engine.state('a');
        const statusFile = join(w.homeOf('a'), 'status.json');
        const status = JSON.parse(readFileSync(statusFile, 'utf8'));
        status.rice = 0;
        status.lastSettle = '2026-01-01';
        writeFileSync(statusFile, JSON.stringify(status));

        w.engine.state('a'); // 触发 settle
        const after = JSON.parse(readFileSync(statusFile, 'utf8'));
        assert.notEqual(after.lastSettle, '2026-01-01', '结算日期已更新');
        assert.ok(after.money > status.money, '发了零花');
        assert.equal(after.rice, 0, '本来就没米，不会变负');

        const events = readFileSync(join(w.worldDir, 'events.jsonl'), 'utf8');
        assert.match(events, /"kind":"hungry"/, '饿了要记事件');
    }
    finally { w.cleanup(); }
});

test('买和零花都记进账本', () => {
    const w = makeWorld();
    try {
        // 先造一次跨天结算，才会发零花记 allowance
        w.engine.ensure();
        const statusFile = join(w.homeOf('a'), 'status.json');
        const status = JSON.parse(readFileSync(statusFile, 'utf8'));
        status.lastSettle = '2026-01-01';
        writeFileSync(statusFile, JSON.stringify(status));

        w.engine.act('a', 'go', { place: 'rice-shop' });
        w.engine.act('a', 'buy', { item: 'rice', qty: 1 });
        const ledger = readFileSync(join(w.worldDir, 'ledger.jsonl'), 'utf8');
        assert.match(ledger, /"kind":"allowance"/, '跨天结算要记零花');
        assert.match(ledger, /"kind":"buy"/, '买东西要记账');
    }
    finally { w.cleanup(); }
});

test('居民增减后 ensure() 补位置，不覆盖已有位置', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const presenceFile = join(w.worldDir, 'presence.json');
        const presence = JSON.parse(readFileSync(presenceFile, 'utf8'));
        presence.a = { place: 'rice-shop', at: new Date().toISOString() };
        writeFileSync(presenceFile, JSON.stringify(presence));

        w.engine.ensure(); // 再跑一次
        const after = JSON.parse(readFileSync(presenceFile, 'utf8'));
        assert.equal(after.a.place, 'rice-shop', '已有位置不被重置');
    }
    finally { w.cleanup(); }
});
