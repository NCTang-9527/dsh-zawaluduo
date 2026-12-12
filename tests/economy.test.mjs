/**
 * 二阶 · 经济水龙头与通道（T15–T20、T22）的单元测试。
 *
 * 这一组的共同前提是**钱和米必须每回合可复算**：G2 的判据是
 * `balance(city.json) === Σ ledger[to === 'city']`，只要有一条进账漏记或多记，
 * 三阶的交易就没有地基。所以这里不测「界面能不能点」，只测账对不对。
 *
 * 跑：node --test --test-isolation=none tests/economy.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    closeTurnOnDisk,
    createWorldEngine,
    ECONOMY_DEFAULTS,
    readCity,
    reconcileCity,
    restockShops,
    resolveEconomy,
    updateEconomy,
} from '../gateway/world.mjs';
import { closeBeat, openBeat, recordEntry } from '../plugin/lib/roster.mjs';
import { hungerLine, economyPreview } from '../plugin/lib/economy.mjs';
import { renderUnreadLines } from '../plugin/lib/unread.mjs';

const localDay = () => new Intl.DateTimeFormat('sv-SE').format(new Date());

function makeWorld({ agents = ['a', 'b'] } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-econ-'));
    const worldDir = join(root, 'worlds', 'default');
    for (const id of agents)
        mkdirSync(join(worldDir, 'homes', id), { recursive: true });
    const homeOf = (id) => join(worldDir, 'homes', id);
    const engine = createWorldEngine({ worldDir, agents: () => agents, homeOf });
    return {
        root,
        worldDir,
        homeOf,
        engine,
        statusFile: (id) => join(homeOf(id), 'status.json'),
        readStatus: (id) => JSON.parse(readFileSync(join(homeOf(id), 'status.json'), 'utf8')),
        writeStatus: (id, patch) => {
            const file = join(homeOf(id), 'status.json');
            const current = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
            writeFileSync(file, JSON.stringify({ ...current, ...patch }), 'utf8');
        },
        settingsFile: join(worldDir, 'settings.json'),
        readSettings: () => JSON.parse(readFileSync(join(worldDir, 'settings.json'), 'utf8')),
        writeSettings: (patch) => {
            const file = join(worldDir, 'settings.json');
            const current = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
            writeFileSync(file, JSON.stringify({ ...current, ...patch }), 'utf8');
        },
        readEvents: () => {
            const file = join(worldDir, 'events.jsonl');
            if (!existsSync(file))
                return [];
            return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
        },
        readLedger: () => {
            const file = join(worldDir, 'ledger.jsonl');
            if (!existsSync(file))
                return [];
            return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
        },
        cleanup: () => rmSync(root, { recursive: true, force: true }),
    };
}

/** 像调度器那样开一个行动回合。 */
const openSlot = (engine, id, ap = 10, slot = '08:00') =>
    engine.openTurn(id, { kind: 'slot', ap, slotKey: `${localDay()}@${slot}` });

// ═══════════════════════════════════════════════════════════════════════════
// T15b：吃米按回合
// ═══════════════════════════════════════════════════════════════════════════

test('T15b：跑满三拍，米正好少 3 袋', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 10, money: 100, lastSettle: localDay() });
        for (const slot of ['08:00', '12:30', '19:00']) {
            openSlot(w.engine, 'a', 10, slot);
            w.engine.act('a', 'end');
        }
        assert.equal(w.readStatus('a').rice, 7, '10 − 3 袋');
    }
    finally { w.cleanup(); }
});

test('T15b：超时收尾也吃米（T15a 的核心：不再绕过引擎）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 5, money: 100, lastSettle: localDay() });
        openSlot(w.engine, 'a');
        // 插件的超时收尾走的就是这条：closeTurnOnDisk，与 engine.closeTurn 同一个函数
        const result = closeTurnOnDisk({ worldDir: w.worldDir, homeOf: w.homeOf, agent: 'a', reason: 'timeout' });
        assert.equal(result.closed, true);
        assert.equal(w.readStatus('a').rice, 4, '超时那一拍也吃 1 袋');
        const turn = JSON.parse(readFileSync(join(w.worldDir, 'turns', 'a.json'), 'utf8'));
        assert.equal(turn.closeReason, 'timeout');
        assert.ok(turn.meal, '回合文件里留下吃米的痕迹');
        assert.equal(turn.meal.eaten, 1);
    }
    finally { w.cleanup(); }
});

test('T15b：summary 与 user 回合不吃米', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 9, money: 100, lastSettle: localDay() });

        w.engine.openTurn('a', { kind: 'summary', slotKey: `${localDay()}@summary` });
        w.engine.act('a', 'end');
        assert.equal(w.readStatus('a').rice, 9, '日结不动米');

        w.engine.openTurn('a', { kind: 'user' });
        w.engine.act('a', 'end');
        assert.equal(w.readStatus('a').rice, 9, '对话回合不动米');
    }
    finally { w.cleanup(); }
});

test('T15b：同一个回合关两次不会吃两顿（turn.meal 幂等）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 6, money: 100, lastSettle: localDay() });
        openSlot(w.engine, 'a');
        w.engine.act('a', 'end');
        const once = w.readStatus('a').rice;
        // 再来一次「超时收尾」：已经 closedAt 了，必须原样返回
        const again = closeTurnOnDisk({ worldDir: w.worldDir, homeOf: w.homeOf, agent: 'a', reason: 'timeout' });
        assert.equal(again.alreadyClosed, true);
        assert.equal(w.readStatus('a').rice, once, '重复收尾不再扣米');
    }
    finally { w.cleanup(); }
});

test('T15b：米 0 时仍可行动，hungry 同一天只记一条，余额不为负', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 0, money: 100, lastSettle: localDay() });
        for (const slot of ['08:00', '12:30']) {
            openSlot(w.engine, 'a', 10, slot);
            w.engine.act('a', 'end');
        }
        assert.equal(w.readStatus('a').rice, 0, '不会扣成负数');
        const hungry = w.readEvents().filter((event) => event.kind === 'hungry' && event.agent === 'a');
        assert.equal(hungry.length, 1, '同一天只记一条 hungry');
    }
    finally { w.cleanup(); }
});

test('T15b：mealsPerTurn 可配；老键 mealsPerDay 仍兼容', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 10, money: 100, lastSettle: localDay() });
        updateEconomy(w.worldDir, { mealsPerTurn: 2 });
        openSlot(w.engine, 'a');
        w.engine.act('a', 'end');
        assert.equal(w.readStatus('a').rice, 8, '每回合 2 袋');

        // 老世界：扁平 mealsPerDay 没被摊平过时也能读到
        const fresh = makeWorld();
        try {
            fresh.engine.ensure();
            fresh.writeSettings({ mealsPerDay: 3 });
            const settings = JSON.parse(readFileSync(fresh.settingsFile, 'utf8'));
            delete settings.economy.mealsPerTurn;
            writeFileSync(fresh.settingsFile, JSON.stringify({ ...settings, mealsPerDay: 3 }), 'utf8');
            assert.equal(resolveEconomy(fresh.worldDir).mealsPerTurn, 3, '老键兜底读');
        }
        finally { fresh.cleanup(); }
    }
    finally { w.cleanup(); }
});

// ═══════════════════════════════════════════════════════════════════════════
// T17：城主钱包
// ═══════════════════════════════════════════════════════════════════════════

test('T17：一天三拍 + 买 3 袋米 → 城主余额 18（米 15 + 房租 3）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeSettings({ beatTimes: ['08:00', '12:30', '19:00'] });
        w.writeStatus('a', { rice: 0, money: 100, lastSettle: '2026-01-01' });

        // 名册里记 3 拍都跑了：房租的分子（不记的话按最低一折算，只收 1 元）
        const day = localDay();
        for (const slot of ['08:00', '12:30', '19:00']) {
            const key = `${day}@${slot}`;
            openBeat(w.root, 'default', { slotKey: key, slot, kind: 'slot', order: ['a'] });
            recordEntry(w.root, 'default', key, 'a', { status: 'ran' });
            closeBeat(w.root, 'default', key, { closeReason: 'done' });
        }

        // 三拍：每拍走到粮店买 1 袋米，然后结束
        for (const slot of ['08:00', '12:30', '19:00']) {
            openSlot(w.engine, 'a', 10, slot);
            w.engine.act('a', 'go', { place: 'rice-shop' });
            assert.equal(w.engine.act('a', 'buy', { item: 'rice', qty: 1 }).ok, true);
            w.engine.act('a', 'end');
        }

        const city = readCity(w.worldDir);
        const ledgerSum = w.readLedger()
            .filter((row) => row.to === 'city')
            .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
        // 米：3 袋 × 5 元 = 15；房租：3 元（跑满三拍，满额）
        assert.equal(ledgerSum, 18);
        assert.equal(city.balance, 18);
        assert.deepEqual(reconcileCity(w.worldDir).ok, true, 'G2：balance === Σ ledger[to=city]');
    }
    finally { w.cleanup(); }
});

test('T17：老世界第一次见到 city.json 时，余额从账本历史抄一遍（否则永远对不上）', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        // 造一个「一阶世界」：账本里已经有房租进城，但没有 city.json
        // （`ensure()` 现在会顺手建钱包，所以这里把它删掉来模拟部署前的老世界）
        rmSync(join(w.worldDir, 'city.json'), { force: true });
        const ledgerFile = join(w.worldDir, 'ledger.jsonl');
        writeFileSync(ledgerFile, [
            JSON.stringify({ at: '2026-12-06T06:25:19.612Z', kind: 'rent', agent: 'a', amount: 1, to: 'city', day: '2026-12-06' }),
            JSON.stringify({ at: '2026-12-07T06:25:19.612Z', kind: 'rent', agent: 'b', amount: 2, to: 'city', day: '2026-12-07' }),
            JSON.stringify({ at: '2026-12-07T06:25:19.612Z', kind: 'buy', agent: 'a', item: 'rice', qty: 1, cost: 5 }),
        ].join('\n') + '\n', 'utf8');
        assert.equal(existsSync(join(w.worldDir, 'city.json')), false, '先确认没有 city.json');

        const report = reconcileCity(w.worldDir);
        assert.equal(report.ledgerSum, 3, '只算 to:city 的两条');
        assert.equal(report.balance, 3, '余额从账本抄');
        assert.equal(report.ok, true, '一建出来就是平的');
        assert.equal(existsSync(join(w.worldDir, 'city.json')), true, '顺手把文件建出来');
    }
    finally { w.cleanup(); }
});

test('T17：对账偏差只报不修', () => {    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 3, money: 100, lastSettle: localDay() });
        openSlot(w.engine, 'a');
        w.engine.act('a', 'go', { place: 'rice-shop' });
        w.engine.act('a', 'buy', { item: 'rice', qty: 1 });
        w.engine.act('a', 'end');

        const before = readCity(w.worldDir).balance;
        assert.ok(before > 0, '先有一笔进账');
        // 手工把余额改错 1 元
        const file = join(w.worldDir, 'city.json');
        const city = JSON.parse(readFileSync(file, 'utf8'));
        writeFileSync(file, JSON.stringify({ ...city, balance: city.balance + 1 }), 'utf8');

        const report = reconcileCity(w.worldDir);
        assert.equal(report.ok, false, '要报出来');
        assert.equal(report.drift, 1, '偏差 1 元');
        assert.equal(readCity(w.worldDir).balance, before + 1, '**不自动修**');
    }
    finally { w.cleanup(); }
});

// ═══════════════════════════════════════════════════════════════════════════
// T18：邮资
// ═══════════════════════════════════════════════════════════════════════════

test('T18：买 2 张邮票 → buy + postage 两条账，城主 +4', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 3, money: 100, lastSettle: localDay() });
        openSlot(w.engine, 'a');
        w.engine.act('a', 'go', { place: 'rice-shop' });
        assert.equal(w.engine.act('a', 'buy', { item: 'stamp', qty: 2 }).ok, true);

        const rows = w.readLedger();
        const buy = rows.filter((row) => row.kind === 'buy');
        const postage = rows.filter((row) => row.kind === 'postage');
        assert.equal(buy.length, 1);
        assert.equal(postage.length, 1);
        assert.equal(postage[0].qty, 2, '一次买 5 张是一条 postage，不是 5 条');
        assert.equal(postage[0].amount, 4);
        assert.equal(postage[0].to, 'city');
        assert.equal(buy[0].to, undefined, 'buy 行不再带 to:city，否则邮资进城两次');
        assert.equal(readCity(w.worldDir).balance, 4);
    }
    finally { w.cleanup(); }
});

test('T18：寄信只消耗邮票，城主余额不变，events 不新增', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 3, money: 100, stamps: 5, lastSettle: localDay() });
        openSlot(w.engine, 'a');
        const before = readCity(w.worldDir).balance;
        const eventsBefore = w.readEvents().filter((event) => event.kind === 'letter').length;

        w.engine.act('a', 'letter', { to: 'b', text: '第一封' });
        w.engine.act('a', 'letter', { to: 'b', text: '第二封' });

        assert.equal(w.readStatus('a').stamps, 3, '5 − 2');
        assert.equal(readCity(w.worldDir).balance, before, '寄信不进城主的账');
        const eventsAfter = w.readEvents().filter((event) => event.kind === 'letter').length;
        assert.equal(eventsAfter - eventsBefore, 2, '每封信一条事件，不多不少');
    }
    finally { w.cleanup(); }
});

test('T18：单价改成 3 后买 1 张 → 城主 +3', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 3, money: 100, lastSettle: localDay() });
        updateEconomy(w.worldDir, { stampPrice: 3 });
        openSlot(w.engine, 'a');
        w.engine.act('a', 'go', { place: 'rice-shop' });
        w.engine.act('a', 'buy', { item: 'stamp', qty: 1 });
        assert.equal(readCity(w.worldDir).balance, 3);
    }
    finally { w.cleanup(); }
});

// ═══════════════════════════════════════════════════════════════════════════
// T19：give + 饿文案
// ═══════════════════════════════════════════════════════════════════════════

test('T19：give 2 袋米 → 双方对账、账本一条、事件一条', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 5, money: 100, lastSettle: localDay() });
        w.writeStatus('b', { rice: 1, money: 100, lastSettle: localDay() });
        // 把两个人放到同一个地点
        const presenceFile = join(w.worldDir, 'presence.json');
        const presence = JSON.parse(readFileSync(presenceFile, 'utf8'));
        presence.a = { place: 'rice-shop', at: new Date().toISOString() };
        presence.b = { place: 'rice-shop', at: new Date().toISOString() };
        writeFileSync(presenceFile, JSON.stringify(presence));

        openSlot(w.engine, 'a');
        const result = w.engine.act('a', 'give', { to: 'b', item: 'rice', qty: 2 });
        assert.equal(result.ok, true);
        assert.equal(w.readStatus('a').rice, 3);
        assert.equal(w.readStatus('b').rice, 3);

        const give = w.readLedger().filter((row) => row.kind === 'give');
        assert.equal(give.length, 1);
        assert.equal(give[0].to, 'b', '记账给的是收件人，不是 city');
        assert.equal(give[0].to === 'city', false);
        const events = w.readEvents().filter((event) => event.kind === 'give');
        assert.equal(events.length, 1);
        assert.equal(events[0].place, 'rice-shop');
    }
    finally { w.cleanup(); }
});

test('T19：give 不同地点 → NOT_HERE；钱不够 → NO_MONEY；给自己 → SELF_GIVE', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 5, money: 1, lastSettle: localDay() });
        openSlot(w.engine, 'a');

        assert.equal(w.engine.act('a', 'give', { to: 'b', item: 'rice', qty: 1 }).error, 'NOT_HERE');
        assert.equal(w.engine.act('a', 'give', { to: 'a', item: 'rice', qty: 1 }).error, 'SELF_GIVE');

        const presenceFile = join(w.worldDir, 'presence.json');
        const presence = JSON.parse(readFileSync(presenceFile, 'utf8'));
        presence.b = { place: presence.a.place, at: new Date().toISOString() };
        writeFileSync(presenceFile, JSON.stringify(presence));
        assert.equal(w.engine.act('a', 'give', { to: 'b', item: 'money', qty: 100 }).error, 'NO_MONEY');
        assert.equal(w.engine.act('a', 'give', { to: 'b', item: 'rice', qty: 9 }).error, 'BAD_QTY');
    }
    finally { w.cleanup(); }
});

test('T19：第二步写失败 → GIVE_PARTIAL，且自己的米已回滚', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 5, money: 100, lastSettle: localDay() });
        w.writeStatus('b', { rice: 1, money: 100, lastSettle: localDay() });
        const presenceFile = join(w.worldDir, 'presence.json');
        const presence = JSON.parse(readFileSync(presenceFile, 'utf8'));
        presence.a = { place: 'rice-shop', at: new Date().toISOString() };
        presence.b = { place: 'rice-shop', at: new Date().toISOString() };
        writeFileSync(presenceFile, JSON.stringify(presence));

        // 故障注入：把 b 的 status.json 换成一个**目录**，原子写的 rename 必然失败
        const victim = join(w.homeOf('b'), 'status.json');
        rmSync(victim, { force: true });
        mkdirSync(victim, { recursive: true });

        openSlot(w.engine, 'a');
        const result = w.engine.act('a', 'give', { to: 'b', item: 'rice', qty: 2 });
        assert.equal(result.error, 'GIVE_PARTIAL');
        assert.equal(w.readStatus('a').rice, 5, 'A 的米回滚了');
    }
    finally { w.cleanup(); }
});

test('T19：饿文案只在不够下一顿时出现', () => {
    assert.equal(hungerLine({ rice: 0 }, { mealsPerTurn: 1 }), '【肚子】米缸空了。');
    assert.equal(hungerLine({ rice: 1 }, { mealsPerTurn: 1 }), '【肚子】还剩 1 袋米。');
    assert.equal(hungerLine({ rice: 3 }, { mealsPerTurn: 1 }), '', '够吃就不说');
    assert.equal(hungerLine({ rice: 2 }, { mealsPerTurn: 3 }), '【肚子】还剩 2 袋米。');
});

// ═══════════════════════════════════════════════════════════════════════════
// T16：经济数值开放
// ═══════════════════════════════════════════════════════════════════════════

test('T16：economy 段是唯一真相，改 allowance 下一次日结生效', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 3, money: 0, lastSettle: '2026-01-01' });
        w.writeSettings({ beatTimes: [] });
        updateEconomy(w.worldDir, { allowance: 77 });
        assert.equal(resolveEconomy(w.worldDir).allowance, 77);

        openSlot(w.engine, 'a');
        w.engine.act('a', 'end');
        assert.equal(w.readStatus('a').money, 77, '日结按新零花发');
    }
    finally { w.cleanup(); }
});

test('T16：补货把库存补到上限；卖空后次日回满', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const shopsFile = join(w.worldDir, 'shops.json');
        const shops = JSON.parse(readFileSync(shopsFile, 'utf8'));
        shops['rice-shop'].items.rice.stock = 0;
        writeFileSync(shopsFile, JSON.stringify(shops));

        updateEconomy(w.worldDir, { riceStock: 12 });
        const result = restockShops({ worldDir: w.worldDir });
        assert.equal(result.restocked.length, 1);
        assert.equal(JSON.parse(readFileSync(shopsFile, 'utf8'))['rice-shop'].items.rice.stock, 12);
        assert.ok(w.readEvents().some((event) => event.kind === 'restock' && event.item === 'rice'));

        // 再补一次：已经到上限，不该重复记事件
        const again = restockShops({ worldDir: w.worldDir });
        assert.equal(again.restocked.length, 0);
    }
    finally { w.cleanup(); }
});

test('T16：老世界的扁平键摊平成 economy，且不覆盖已改的值', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        // 造一个「一阶世界」：只有扁平键，没有 economy 段
        writeFileSync(w.settingsFile, JSON.stringify({ ap: 7, allowance: 20, rentPerDay: 4, mealsPerDay: 1, beatTimes: ['08:00'] }));
        const migrated = resolveEconomy(w.worldDir);
        assert.equal(migrated.ap, 7);
        assert.equal(migrated.allowance, 20, '改过的零花不被默认值覆盖');
        assert.equal(migrated.rentPerDay, 4);
        assert.equal(migrated.mealsPerTurn, 1, 'mealsPerDay 兼容读');

        // 再走一次 ensure（会做迁移），扁平键应当被删掉
        w.engine.ensure();
        const after = w.readSettings();
        assert.ok(after.economy, '有 economy 段了');
        assert.equal(after.allowance, undefined, '旧键已删，不留两套口径');
        assert.deepEqual(after.beatTimes, ['08:00'], '非经济键原样保留');
    }
    finally { w.cleanup(); }
});

test('T16：旧默认 allowance 10 视作「没配」，升级到新的 50', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        writeFileSync(w.settingsFile, JSON.stringify({ allowance: 10, beatTimes: [] }));
        assert.equal(resolveEconomy(w.worldDir).allowance, ECONOMY_DEFAULTS.allowance);
    }
    finally { w.cleanup(); }
});

test('T16：updateEconomy 夹取范围，不认识的键丢掉', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        const result = updateEconomy(w.worldDir, { mealsPerTurn: 99, ricePrice: -5, nonsense: 1 });
        assert.equal(result.economy.mealsPerTurn, 5, '夹到上界');
        assert.equal(result.economy.ricePrice, 1, '夹到下界');
        assert.equal(result.economy.nonsense, undefined);
    }
    finally { w.cleanup(); }
});

test('T16：结余预览与配置一致', () => {
    const text = economyPreview({ allowance: 50, ricePrice: 5, rentPerDay: 3, mealsPerTurn: 1 }, { beatsPerDay: 3 });
    assert.equal(text, '按当前设置：一天 3 拍，吃 3 袋（¥15），房租 ¥3，零花 ¥50，结余约 ¥32');
    const negative = economyPreview({ allowance: 10, ricePrice: 5, rentPerDay: 3, mealsPerTurn: 1 }, { beatsPerDay: 3 });
    assert.match(negative, /缺口约 ¥8/, '一阶的 10 元零花是每天净亏 8 元');
});

// ═══════════════════════════════════════════════════════════════════════════
// T20：to-lord
// ═══════════════════════════════════════════════════════════════════════════

test('T20：to-lord 落家目录 outbox，不花邮票，不进 inbox/events', () => {
    const w = makeWorld();
    try {
        w.engine.ensure();
        w.writeStatus('a', { rice: 3, money: 100, stamps: 1, lastSettle: localDay() });
        openSlot(w.engine, 'a');
        // 开回合本身会记一条 `turn/open`，所以基线要在开回合之后取
        const eventsBefore = w.readEvents().length;
        const result = w.engine.act('a', 'to-lord', { text: '今年的雪来得早' });
        assert.equal(result.ok, true);
        assert.equal(result.ap, 9, '扣 1 AP');

        const file = join(w.homeOf('a'), 'outbox', `${localDay()}.jsonl`);
        assert.ok(existsSync(file), '落在 homes/<id>/outbox/<day>.jsonl');
        const rows = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
        assert.equal(rows.length, 1);
        assert.equal(rows[0].text, '今年的雪来得早');
        assert.equal(rows[0].read, false);

        assert.equal(w.readStatus('a').stamps, 1, '不花邮票');
        assert.equal(existsSync(join(w.homeOf('b'), 'inbox.jsonl')), false, '不进别人的收件箱');
        assert.equal(w.readEvents().length, eventsBefore, '不写 events');
        assert.equal(existsSync(join(w.worldDir, 'outbox')), false, '不建世界级 outbox');
    }
    finally { w.cleanup(); }
});

// ═══════════════════════════════════════════════════════════════════════════
// T22：未读可见性
// ═══════════════════════════════════════════════════════════════════════════

test('T22：20 条未读 → 显示 3 条 + 「另有 17 条」', () => {
    const messages = Array.from({ length: 20 }, (_, index) => ({
        from: 'b', kind: index % 2 ? 'letter' : 'talk', text: `第 ${index + 1} 条`,
    }));
    const lines = renderUnreadLines(messages);
    assert.equal(lines[0], '你有 20 条没看：');
    assert.equal(lines.length, 5, '头 + 3 条 + 尾');
    assert.match(lines[4], /另外还有 17 条没看/);
    assert.match(lines[1], /第 18 条/, '显示的是最后 3 条');
});

test('T22：3 条以内不显示「另有」；0 条整块不出现', () => {
    assert.deepEqual(renderUnreadLines([]), []);
    const lines = renderUnreadLines([{ from: 'b', kind: 'talk', text: '喂' }]);
    assert.equal(lines.length, 2);
    assert.equal(lines.some((line) => line.includes('另有')), false);
});
