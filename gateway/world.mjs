/**
 * 世界引擎（V1）：地图、位置、行动值、回合。
 *
 * 纯文件状态，不依赖宿主：
 *   <world>/map.json        地点与道路
 *   <world>/presence.json   谁在哪
 *   <world>/turns/<id>.json 当天的回合（AP、位置、开合）
 *   <world>/shops.json      米价、库存、邮票价
 *   <world>/settings.json   每回合 AP、每天零花、每天吃几袋
 *   <world>/ledger.jsonl    账
 *   <world>/events.jsonl    事件
 *   <home>/status.json      { rice, money, stamps, lastSettle }
 *   <home>/inbox.jsonl      收到的话与信
 *
 * 模型只提交动作，规则和数据都在这里。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const DEFAULT_AP = 10;
const DEFAULT_RICE_PRICE = 5;
const DEFAULT_STAMP_PRICE = 2;
const DEFAULT_ALLOWANCE = 10;
const MAX_QTY = 5;
const HOUSE_ROOM = '我们家';
const SHOP_ROOM = '食堂';

function readJson(file) {
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; }
}
function writeJson(file, value) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}
function appendLine(file, value) {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...value }) + '\n', 'utf8');
}
const today = (now = new Date()) => new Intl.DateTimeFormat('sv-SE').format(now);

export function createWorldEngine({ worldDir, agents, homeOf }) {
    const mapFile = join(worldDir, 'map.json');
    const presenceFile = join(worldDir, 'presence.json');
    const shopsFile = join(worldDir, 'shops.json');
    const settingsFile = join(worldDir, 'settings.json');
    const turnsDir = join(worldDir, 'turns');
    const ledgerFile = join(worldDir, 'ledger.jsonl');
    const eventsFile = join(worldDir, 'events.jsonl');

    // ---------- 种子 ----------

    function ensure() {
        if (!existsSync(mapFile)) {
            const places = agents().map((id) => ({ id: `home-${id}`, name: `${id} 的家`, kind: 'home', agent: id, room: HOUSE_ROOM }));
            places.push(
                { id: 'rice-shop', name: '粮店', kind: 'shop', room: SHOP_ROOM },
                { id: 'studio', name: '画室', kind: 'workplace', room: '画室' },
                { id: 'dock', name: '码头', kind: 'scenery', room: '码头' },
            );
            const roads = [];
            const link = (a, b, ap) => {
                roads.push({ from: a, to: b, ap });
                roads.push({ from: b, to: a, ap });
            };
            for (const place of places.filter((p) => p.kind === 'home')) {
                link(place.id, 'rice-shop', 2);
                link(place.id, 'studio', 1);
                link(place.id, 'dock', 3);
            }
            link('rice-shop', 'studio', 2);
            link('rice-shop', 'dock', 2);
            writeJson(mapFile, { start: places[0]?.id, places, roads });
        }
        if (!existsSync(shopsFile)) {
            writeJson(shopsFile, {
                'rice-shop': {
                    name: '粮店',
                    items: {
                        rice: { name: '米', price: DEFAULT_RICE_PRICE, stock: 30 },
                        stamp: { name: '邮票', price: DEFAULT_STAMP_PRICE, stock: 50 },
                    },
                },
            });
        }
        if (!existsSync(settingsFile)) {
            writeJson(settingsFile, { ap: DEFAULT_AP, allowance: DEFAULT_ALLOWANCE, mealsPerDay: 1 });
        }
        const presence = readJson(presenceFile) ?? {};
        const map = readJson(mapFile);
        for (const id of agents()) {
            if (!presence[id]) {
                const home = map.places.find((p) => p.kind === 'home' && p.agent === id);
                if (home)
                    presence[id] = { place: home.id, at: new Date().toISOString() };
            }
            const statusFile = join(homeOf(id), 'status.json');
            if (!existsSync(statusFile))
                writeJson(statusFile, { rice: 3, money: DEFAULT_ALLOWANCE, stamps: 1, lastSettle: today() });
        }
        writeJson(presenceFile, presence);
    }

    // ---------- 读 ----------

    const map = () => readJson(mapFile);
    const presence = () => readJson(presenceFile) ?? {};
    const shops = () => readJson(shopsFile) ?? {};
    const settings = () => ({ ap: DEFAULT_AP, allowance: DEFAULT_ALLOWANCE, mealsPerDay: 1, ...(readJson(settingsFile) ?? {}) });
    const place = (id) => map().places.find((p) => p.id === id);
    const statusFile = (id) => join(homeOf(id), 'status.json');
    const status = (id) => readJson(statusFile(id)) ?? { rice: 0, money: 0, stamps: 0, lastSettle: today() };
    const saveStatus = (id, value) => writeJson(statusFile(id), value);
    const neighbors = (id) => map().roads.filter((r) => r.from === id).map((r) => ({ place: r.to, ap: r.ap }));
    const whoIsAt = (placeId) => Object.entries(presence()).filter(([, p]) => p.place === placeId).map(([id]) => id);

    function turnOf(id) {
        const file = join(turnsDir, `${id}.json`);
        const turn = readJson(file);
        if (turn && !turn.closedAt && turn.day === today())
            return turn;
        return undefined;
    }
    function openTurn(id) {
        const existing = turnOf(id);
        if (existing)
            return existing;
        const turn = {
            id, day: today(), ap: settings().ap, openedAt: new Date().toISOString(),
            place: presence()[id]?.place ?? map().start,
        };
        writeJson(join(turnsDir, `${id}.json`), turn);
        appendLine(eventsFile, { kind: 'turn/open', agent: id, place: turn.place, ap: turn.ap });
        return turn;
    }
    function saveTurn(turn) {
        writeJson(join(turnsDir, `${turn.id}.json`), turn);
    }
    function closeTurn(turn, reason) {
        turn.closedAt = new Date().toISOString();
        turn.closeReason = reason;
        saveTurn(turn);
        appendLine(eventsFile, { kind: 'turn/close', agent: turn.id, reason, ap: turn.ap });
        return { ok: true, turnEnd: true, reason, ap: turn.ap };
    }

    // ---------- 每天结算 ----------

    function settle(id) {
        const s = status(id);
        const day = today();
        if (s.lastSettle === day)
            return s;
        const last = Date.parse(`${s.lastSettle}T00:00:00`);
        const nowMs = Date.parse(`${day}T00:00:00`);
        const days = Number.isFinite(last) ? Math.max(0, Math.round((nowMs - last) / 86400000)) : 1;
        const meals = Math.max(0, Math.min(days, 30));
        const eaten = Math.min(s.rice, meals);
        s.rice -= eaten;
        const hungry = meals > eaten;
        const allowance = settings().allowance;
        if (allowance > 0) {
            s.money += allowance;
            appendLine(ledgerFile, { kind: 'allowance', agent: id, amount: allowance, days });
        }
        s.lastSettle = day;
        saveStatus(id, s);
        if (hungry)
            appendLine(eventsFile, { kind: 'hungry', agent: id, rice: s.rice });
        return s;
    }

    // ---------- 动作 ----------

    function state(id) {
        ensure();
        settle(id);
        const turn = openTurn(id);
        const s = status(id);
        const here = presence()[id]?.place ?? turn.place;
        const at = place(here);
        return {
            ok: true,
            agent: id,
            place: { id: at.id, name: at.name, kind: at.kind },
            ap: turn.ap,
            rice: s.rice,
            money: s.money,
            stamps: s.stamps,
            hungry: s.rice <= 0,
            here: whoIsAt(here).filter((x) => x !== id),
            neighbors: neighbors(here),
        };
    }

    function act(id, action, args = {}) {
        ensure();
        settle(id);
        const turn = openTurn(id);
        turn.place = presence()[id]?.place ?? turn.place;
        const here = turn.place;
        const s = status(id);
        const price = shops()['rice-shop']?.items ?? {};

        const need = (ap) => {
            if (turn.ap < ap)
                return { error: 'NO_AP', ap: turn.ap, need: ap };
            return undefined;
        };
        const spend = (ap) => { turn.ap -= ap; };

        switch (action) {
            case 'state':
            case 'map':
                return state(id);
            case 'look': {
                const at = place(here);
                return {
                    ok: true, place: { id: at.id, name: at.name, kind: at.kind },
                    here: whoIsAt(here).filter((x) => x !== id),
                    shop: at.kind === 'shop' ? price : undefined,
                    ap: turn.ap,
                };
            }
            case 'go': {
                const target = String(args.place ?? '');
                const road = map().roads.find((r) => r.from === here && r.to === target);
                if (!road)
                    return { error: 'NOT_CONNECTED', from: here, neighbors: neighbors(here) };
                const poor = need(road.ap);
                if (poor)
                    return poor;
                spend(road.ap);
                turn.place = target;
                const p = presence();
                p[id] = { place: target, at: new Date().toISOString() };
                writeJson(presenceFile, p);
                saveTurn(turn);
                appendLine(eventsFile, { kind: 'arrive', agent: id, place: target });
                return {
                    ok: true, at: target, ap: turn.ap,
                    seen: whoIsAt(target).filter((x) => x !== id),
                    neighbors: neighbors(target),
                };
            }
            case 'buy': {
                const at = place(here);
                if (at.kind !== 'shop')
                    return { error: 'NOT_HERE', at: here };
                const item = String(args.item ?? 'rice');
                const qty = Math.max(1, Math.min(MAX_QTY, Number(args.qty ?? 1) || 1));
                const entry = price[item];
                if (!entry)
                    return { error: 'NO_STOCK', item };
                const poor = need(1);
                if (poor)
                    return poor;
                if (entry.stock < qty)
                    return { error: 'NO_STOCK', item, stock: entry.stock };
                const cost = entry.price * qty;
                if (s.money < cost)
                    return { error: 'NO_MONEY', money: s.money, cost };
                spend(1);
                s.money -= cost;
                if (item === 'rice')
                    s.rice += qty;
                if (item === 'stamp')
                    s.stamps += qty;
                saveStatus(id, s);
                entry.stock -= qty;
                const allShops = shops();
                allShops['rice-shop'].items[item] = entry;
                writeJson(shopsFile, allShops);
                saveTurn(turn);
                appendLine(ledgerFile, { kind: 'buy', agent: id, item, qty, cost });
                return { ok: true, item, qty, cost, money: s.money, rice: s.rice, stamps: s.stamps, ap: turn.ap };
            }
            case 'talk': {
                const to = String(args.to ?? '');
                if (!whoIsAt(here).includes(to))
                    return { error: 'NOT_HERE', to, here };
                const poor = need(1);
                if (poor)
                    return poor;
                spend(1);
                inboxOf(to, { from: id, kind: 'talk', text: String(args.text ?? '').slice(0, 500), place: here });
                saveTurn(turn);
                return { ok: true, delivered: true, ap: turn.ap };
            }
            case 'letter': {
                const to = String(args.to ?? '');
                if (s.stamps < 1)
                    return { error: 'NO_STAMP', stamps: 0 };
                const poor = need(1);
                if (poor)
                    return poor;
                spend(1);
                s.stamps -= 1;
                saveStatus(id, s);
                inboxOf(to, { from: id, kind: 'letter', text: String(args.text ?? '').slice(0, 2000), place: here });
                saveTurn(turn);
                appendLine(eventsFile, { kind: 'letter', from: id, to });
                return { ok: true, delivered: true, stamps: s.stamps, ap: turn.ap };
            }
            case 'mail': {
                const messages = readInbox(id);
                markInboxRead(id);
                return { ok: true, messages: messages.slice(-5), ap: turn.ap };
            }
            case 'wait': {
                turn.ap = 0;
                saveTurn(turn);
                return closeTurn(turn, 'wait');
            }
            case 'end':
            case 'end_turn':
                return closeTurn(turn, 'model');
            default:
                return { error: 'UNKNOWN_ACTION', action };
        }
    }

    // ---------- 收件箱 ----------

    function inboxFile(id) {
        return join(homeOf(id), 'inbox.jsonl');
    }
    function readInbox(id) {
        const file = inboxFile(id);
        if (!existsSync(file))
            return [];
        const out = [];
        for (const line of readFileSync(file, 'utf8').split('\n')) {
            const raw = line.trim();
            if (!raw)
                continue;
            try { out.push(JSON.parse(raw)); } catch { /* 坏行忽略 */ }
        }
        return out.filter((m) => !m.read);
    }
    function markInboxRead(id) {
        const file = inboxFile(id);
        const messages = readInbox(id);
        if (!messages.length)
            return;
        const text = messages.map((m) => JSON.stringify({ ...m, read: true })).join('\n') + '\n';
        writeFileSync(file, text, 'utf8');
    }
    function inboxOf(id, message) {
        mkdirSync(dirname(inboxFile(id)), { recursive: true });
        appendFileSync(inboxFile(id), JSON.stringify({ at: new Date().toISOString(), read: false, ...message }) + '\n', 'utf8');
        appendLine(eventsFile, { kind: message.kind, to: id, from: message.from });
    }

    return { ensure, state, act, openTurn, readInbox };
}
