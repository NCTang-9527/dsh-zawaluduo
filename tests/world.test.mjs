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

/**
 * 开一个世界回合。
 *
 * 引擎默认开的是 user 回合（AP 0、只读）——这是安全默认值，防止从聊天框说话白拿行动力。
 * 想测「正常过日子」的动作，就得像调度器那样显式开 slot 回合。
 */
function openSlot(engine, id, ap = 10) {
    return engine.openTurn(id, { kind: 'slot', ap });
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
        // T16 / D-50：初始零花从 10 提到 50。10 元连一天三顿米（15 元）都不够，
        // 那不是经济，是慢性破产——这是二阶唯一有意的破坏性变更（§7.2）。
        assert.equal(status.money, 50);
        assert.equal(status.stamps, 1);
    }
    finally { w.cleanup(); }
});

test('state() 返回位置、AP、资源和同地点的人', () => {
    const w = makeWorld();
    try {
        openSlot(w.engine, 'a');
        const s = w.engine.state('a');
        assert.equal(s.ok, true);
        assert.equal(s.agent, 'a');
        assert.equal(s.place.id, 'home-a');
        assert.equal(s.ap, 10);
        assert.equal(s.turnKind, 'slot');
        assert.deepEqual(s.here, [], '一开始家里只有自己');
        assert.ok(Array.isArray(s.neighbors) && s.neighbors.length > 0, '有相邻地点');
    }
    finally { w.cleanup(); }
});

test('go 走到相邻地点扣 AP；走到不相邻地点被拒', () => {
    const w = makeWorld();
    try {
        openSlot(w.engine, 'a');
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
        openSlot(w.engine, 'a');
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
        openSlot(w.engine, 'a');
        assert.equal(w.engine.act('a', 'buy', { item: 'rice' }).error, 'NOT_HERE', '家里不是商店');

        w.engine.act('a', 'go', { place: 'rice-shop' });
        // T16 / D-50：**价格以 `settings.json` 的 `economy` 段为准**，
        // `shops.json` 的 `price` 只是它的投影。所以「把米价抬到买不起」要改 economy。
        const settingsFile = join(w.worldDir, 'settings.json');
        const setEconomy = (patch) => {
            const current = JSON.parse(readFileSync(settingsFile, 'utf8'));
            writeFileSync(settingsFile, JSON.stringify({ ...current, economy: { ...(current.economy ?? {}), ...patch } }));
        };
        setEconomy({ ricePrice: 9999 });
        assert.equal(w.engine.act('a', 'buy', { item: 'rice' }).error, 'NO_MONEY');

        setEconomy({ ricePrice: 5 });
        const shopsFile = join(w.worldDir, 'shops.json');
        const shops = JSON.parse(readFileSync(shopsFile, 'utf8'));
        shops['rice-shop'].items.rice.stock = 1;
        writeFileSync(shopsFile, JSON.stringify(shops));
        assert.equal(w.engine.act('a', 'buy', { item: 'rice', qty: 3 }).error, 'NO_STOCK');
    }
    finally { w.cleanup(); }
});

test('talk 要求同地点；投递进对方收件箱但不唤醒', () => {
    const w = makeWorld();
    try {
        openSlot(w.engine, 'a');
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
        openSlot(w.engine, 'a');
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
        openSlot(w.engine, 'a');
        w.engine.act('a', 'letter', { to: 'b', text: '第一封' });
        openSlot(w.engine, 'b');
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
        openSlot(w.engine, 'a');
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
        openSlot(w.engine, 'a');
        const r = w.engine.act('a', 'fly', {});
        assert.equal(r.error, 'UNKNOWN_ACTION');
    }
    finally { w.cleanup(); }
});

test('每天结算发零花、吃米；饿的时候记事件', () => {
    const w = makeWorld();
    try {
        const statusFile = join(w.homeOf('a'), 'status.json');
        w.engine.ensure();
        const status = JSON.parse(readFileSync(statusFile, 'utf8'));
        status.rice = 0;
        status.lastSettle = '2026-01-01';
        writeFileSync(statusFile, JSON.stringify(status));

        // T2.4（2026-12-06 定）：**所有费用统一在回合结束时算**。
        // 以前是开回合就结账，等于「开了就算过完一天」，回合没走完也照样结了。
        openSlot(w.engine, 'a');
        const beforeEnd = JSON.parse(readFileSync(statusFile, 'utf8'));
        assert.equal(beforeEnd.lastSettle, '2026-01-01', '开回合不结账');
        assert.equal(beforeEnd.money, status.money, '开回合不发钱');

        w.engine.act('a', 'end');
        const after = JSON.parse(readFileSync(statusFile, 'utf8'));
        assert.notEqual(after.lastSettle, '2026-01-01', '关回合才结账');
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

        openSlot(w.engine, 'a');
        w.engine.act('a', 'go', { place: 'rice-shop' });
        w.engine.act('a', 'buy', { item: 'rice', qty: 1 });
        // T2.4：结账在关回合时
        w.engine.act('a', 'end');
        const ledger = readFileSync(join(w.worldDir, 'ledger.jsonl'), 'utf8');
        assert.match(ledger, /"kind":"allowance"/, '跨天结算要记零花');
        assert.match(ledger, /"kind":"buy"/, '买东西要记账');
    }
    finally { w.cleanup(); }
});

// ---------- 用户额外回合 ----------

test('没开回合时默认是 user 回合：AP 0，改世界的动作全被拒', () => {
    const w = makeWorld();
    try {
        const s = w.engine.state('a');
        assert.equal(s.turnKind, 'user', '默认开的是对话回合');
        assert.equal(s.ap, 0, '不给行动力');

        for (const [action, args] of [
            ['go', { place: 'rice-shop' }],
            ['buy', { item: 'rice' }],
            ['talk', { to: 'b', text: '喂' }],
            ['letter', { to: 'b', text: '信' }],
        ]) {
            const r = w.engine.act('a', action, args);
            assert.equal(r.error, 'USER_TURN', `${action} 在对话回合里应当被拒`);
            assert.equal(r.ap, 0);
            assert.ok(r.hint, '要告诉模型下一轮再动');
        }

        // 只读动作照常可用
        assert.equal(w.engine.act('a', 'look').ok, true);
        assert.equal(w.engine.act('a', 'state').ok, true);
    }
    finally { w.cleanup(); }
});

test('user 回合不触发每日结算（半夜聊天不会提前发零花）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const statusFile = join(w.homeOf('a'), 'status.json');
        const status = JSON.parse(readFileSync(statusFile, 'utf8'));
        status.lastSettle = '2026-01-01';
        const moneyBefore = status.money;
        writeFileSync(statusFile, JSON.stringify(status));

        w.engine.state('a'); // 纯读，user 回合
        const after = JSON.parse(readFileSync(statusFile, 'utf8'));
        assert.equal(after.lastSettle, '2026-01-01', '读状态不结算');
        assert.equal(after.money, moneyBefore, '没发零花');

        // user 回合即使关掉也不结算
        w.engine.openTurn('a', { kind: 'user' });
        w.engine.act('a', 'end');
        assert.equal(JSON.parse(readFileSync(statusFile, 'utf8')).lastSettle, '2026-01-01', 'user 回合关掉也不结账');

        // 换成世界回合、关掉才结算（T2.4）
        openSlot(w.engine, 'a');
        w.engine.act('a', 'end');
        const settled = JSON.parse(readFileSync(statusFile, 'utf8'));
        assert.notEqual(settled.lastSettle, '2026-01-01', '世界回合关掉才结算');
    }
    finally { w.cleanup(); }
});

test('slot 回合的 AP 由调度器给，引擎不擅自加满', () => {
    const w = makeWorld();
    try {
        openSlot(w.engine, 'a', 3);
        const s = w.engine.state('a');
        assert.equal(s.ap, 3, '给多少就是多少');
        assert.equal(s.turnKind, 'slot');
    }
    finally { w.cleanup(); }
});

test('开了没关的僵尸回合不再发行动力；收尾留到写路径做', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const turnFile = join(w.worldDir, 'turns', 'a.json');
        mkdirSync(join(w.worldDir, 'turns'), { recursive: true });
        // 造一个「今天开的、但没有 closedAt、已经放了很久」的回合。
        // 日期必须用引擎那套本地日历日，不能 toISOString()——那是 UTC 日，
        // 在东八区凌晨会和引擎的 today() 差一天，测试会假红。
        const localDay = new Intl.DateTimeFormat('sv-SE').format(new Date());
        const stale = {
            id: 'a',
            day: localDay,
            kind: 'slot',
            ap: 10,
            place: 'home-a',
            openedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        };
        writeFileSync(turnFile, JSON.stringify(stale));

        // 读路径（state）只判不写：僵尸回合不给行动力，也不碰盘
        const s = w.engine.state('a');
        assert.equal(s.turnKind, 'user', '僵尸回合被丢掉，退回只读回合');
        assert.equal(s.ap, 0, '不给行动力');
        assert.equal(readFileSync(turnFile, 'utf8'), JSON.stringify(stale), 'state() 不改回合文件');
        assert.equal(existsSync(join(w.worldDir, 'events.jsonl')), false, 'state() 不写事件');

        // 写路径（act）才收尾：留下 stale 记录，然后按 user 回合拒绝
        const r = w.engine.act('a', 'go', { place: 'rice-shop' });
        assert.equal(r.error, 'USER_TURN');
        const events = readFileSync(join(w.worldDir, 'events.jsonl'), 'utf8');
        assert.match(events, /"reason":"stale"/, '僵尸回合要在事件里留下收尾记录');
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

// ---------- T4.5c：偶遇 ----------

function readEvents(worldDir) {
    const file = join(worldDir, 'events.jsonl');
    if (!existsSync(file))
        return [];
    return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

test('T4.5c：有人到场时，给每个先在场的人记一条 encounter', () => {
    const w = makeWorld();
    try {
        openSlot(w.engine, 'a');
        w.engine.act('a', 'go', { place: 'dock' });
        w.engine.act('a', 'end');
        openSlot(w.engine, 'b');
        w.engine.act('b', 'go', { place: 'dock' });

        const encounters = readEvents(w.worldDir).filter((e) => e.kind === 'encounter');
        assert.equal(encounters.length, 1);
        assert.equal(encounters[0].a, 'b', '到场的是 b');
        assert.equal(encounters[0].b, 'a', '先在场的是 a，只有他知道有人来过');
        assert.equal(encounters[0].place, 'dock');
        assert.ok(encounters[0].at, '带时间戳，检查点按本地日分桶要用');
    }
    finally { w.cleanup(); }
});

test('T4.5c：到场时没人在，就不记 encounter', () => {
    const w = makeWorld();
    try {
        openSlot(w.engine, 'a');
        w.engine.act('a', 'go', { place: 'dock' });
        assert.equal(readEvents(w.worldDir).filter((e) => e.kind === 'encounter').length, 0);
    }
    finally { w.cleanup(); }
});

test('T4.5c：同一拍里同一对人同一地点只记一条（来回两趟不刷两条）', () => {
    const w = makeWorld();
    try {
        openSlot(w.engine, 'a');
        w.engine.act('a', 'go', { place: 'dock' });
        w.engine.act('a', 'end');
        openSlot(w.engine, 'b');
        w.engine.act('b', 'go', { place: 'dock' });   // 第一次遇见
        w.engine.act('b', 'go', { place: 'home-b' });
        w.engine.act('b', 'go', { place: 'dock' });   // 同一拍里又回来
        assert.equal(readEvents(w.worldDir).filter((e) => e.kind === 'encounter').length, 1);
    }
    finally { w.cleanup(); }
});
