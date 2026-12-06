/**
 * 回合摘要（T4.1）：每一轮结束时，把「这一轮发生了什么」用代码写成两行。
 *
 * 为什么要它：回合之间现在没有连续性。她上一轮买了米、跟谁说了话，
 * 下一轮只有上下文记得——而会话每天日结就换新（T3.6），一换就没了。
 *
 * 三条定死的规矩（2026-12-06 用户拍板）：
 *   1. **代码写，不过模型**。摘要是账，不是感受；模型写错一次就沉淀成她的记忆；
 *   2. **第二人称**「你」——它直接进她的提示词，第三人称像在读别人的报告；
 *   3. **不带原话**。摘要只说「跟谁说了话」，她说过什么在 `speech/`（§2.6），
 *      想看自己读。内容塞进摘要会把 200 字封顶占满，真正重要的「我去了粮店」反被挤掉。
 *
 * 窗口用回合文件的 `openedAt`–`closedAt`，**不用 slot 时间**：
 * 回合会拖到下一拍（今天早上 08:00 那拍跑到 08:02），用 slot 切会把别人的动作切进来。
 *
 * 本文件是纯函数：读文件的事在 `plugin/index.js`，这里只处理数组。
 */

/** 注入时的合计字数上限。超了只带最后一份。 */
export const SUMMARY_INJECT_LIMIT = 200;

/** 只有这两种回合写摘要。`summary` 是收束、`user` 是城外来信，都不是「过日子」。 */
export const SUMMARY_KINDS = new Set(['slot', 'manual']);

const ITEM_NAMES = {
    rice: { name: '米', unit: '袋' },
    stamp: { name: '邮票', unit: '张' },
};

function timeOf(at) {
    const parsed = Date.parse(at ?? '');
    return Number.isFinite(parsed) ? parsed : undefined;
}

/** 回合的时间窗。没开或没关都算不出窗口，返回 undefined。 */
export function turnWindow(turn, now = Date.now()) {
    const from = timeOf(turn?.openedAt);
    if (from === undefined)
        return undefined;
    const closed = timeOf(turn?.closedAt);
    const to = closed ?? Math.max(from, Number.isFinite(now) ? now : Date.now());
    if (to < from)
        return undefined;
    return { from, to };
}

/**
 * 摘要文件名：`<day>-<HHMM>.md`（行动钟）/ `<day>-manual-N.md`（城主小钟）。
 *
 * **为什么不用 `slotIndex`**：2026-12-06 真机测试时，先跑了一拍 14:20（第 3 轮），
 * 又把节奏表改成 14:34 再跑一拍（也是第 3 轮）——两份摘要同名，前一份被覆盖。
 * 时段名（HHMM）唯一的依据是「哪一刻」，改表也不会撞。
 */
export function summaryName(turn) {
    const day = String(turn?.day ?? '');
    if (!day)
        return undefined;
    if (turn.kind === 'manual') {
        const key = String(turn.slotKey ?? '');
        const tail = key.includes('@') ? key.slice(key.indexOf('@') + 1) : '';
        return `${day}-${tail || 'manual'}.md`;
    }
    const clock = String(turn?.slot ?? '');
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(clock))
        return `${day}-${clock.replace(':', '')}.md`;
    const index = Number(turn?.slotIndex);
    const nn = Number.isFinite(index) && index > 0 ? index : 1;
    return `${day}-${String(nn).padStart(2, '0')}.md`;
}

/** 摘要的标题：`第 2 轮 12:30` / `城主小钟 12:30`。 */
export function summaryLabel(turn) {
    const clock = String(turn?.slot ?? '').slice(0, 5);
    if (turn?.kind === 'manual')
        return `城主小钟${clock ? ` ${clock}` : ''}`;
    const index = Number(turn?.slotIndex);
    const nn = Number.isFinite(index) && index > 0 ? index : 1;
    return `第 ${nn} 轮${clock ? ` ${clock}` : ''}`;
}

/**
 * 从数组里算出这一轮的事实。
 *
 * @param {object} input
 * @param {object} input.turn        回合文件（含 openedAt/closedAt/day/kind/slotKey）
 * @param {Array} [input.events]     当天的事件（调用方可以只给这一天，窗口会再过滤一次）
 * @param {Array} [input.ledger]     账本
 * @param {Array} [input.inbox]      这个人的收件箱（要看 readAt）
 * @param {object} [input.status]    status.json 快照（米/钱/邮票）
 */
export function buildTurnFacts({ turn, events = [], ledger = [], inbox = [], status = {}, now = Date.now(), placeName } = {}) {
    const agent = turn?.id;
    const win = turnWindow(turn, now);
    if (!agent || !win)
        return undefined;
    // 地点要显示成人名（`粮店` 而不是 `rice-shop`）；拿不到就原样。
    const where = (id) => {
        if (typeof placeName === 'function') {
            const named = placeName(id);
            if (typeof named === 'string' && named)
                return named;
        }
        return id;
    };
    const inWindow = (at) => {
        const parsed = timeOf(at);
        return parsed !== undefined && parsed >= win.from && parsed <= win.to;
    };

    const moves = [];
    const talks = [];
    const letters = [];
    for (const event of events) {
        if (!event || !inWindow(event.at))
            continue;
        if (event.kind === 'arrive' && event.agent === agent)
            moves.push({ place: where(event.place), at: event.at });
        else if (event.kind === 'talk' && event.from === agent)
            talks.push({ to: event.to, place: event.place ? where(event.place) : undefined, at: event.at });
        else if (event.kind === 'letter' && event.from === agent)
            letters.push({ to: event.to, at: event.at });
    }

    const received = [];
    for (const message of inbox) {
        if (message && message.read && inWindow(message.readAt))
            received.push({ from: message.from, kind: message.kind, at: message.readAt });
    }

    const buys = [];
    for (const entry of ledger) {
        if (entry && entry.kind === 'buy' && entry.agent === agent && inWindow(entry.at))
            buys.push({ item: entry.item, qty: Number(entry.qty) || 1, cost: Number(entry.cost) || 0 });
    }

    return {
        day: String(turn.day ?? ''),
        agent,
        kind: turn.kind,
        label: summaryLabel(turn),
        place: typeof turn.place === 'string' ? where(turn.place) : undefined,
        moves,
        talks,
        letters,
        received,
        buys,
        rice: Number(status.rice) || 0,
        money: Number(status.money) || 0,
        stamps: Number(status.stamps) || 0,
        ap: Number.isFinite(turn.ap) ? turn.ap : undefined,
    };
}

/** 这一轮她到底动没动。没动就只写「待着」，注入时跳过。 */
export function isIdleTurn(facts) {
    if (!facts)
        return true;
    return !facts.moves.length && !facts.talks.length && !facts.letters.length && !facts.buys.length;
}

function placesText(facts) {
    const names = facts.moves.map((move) => move.place).filter(Boolean);
    if (!names.length)
        return '';
    const unique = [...new Set(names)];
    return unique.length === 1 ? `你去了${unique[0]}` : `你走了${unique.join('、')}`;
}

function buysText(facts) {
    if (!facts.buys.length)
        return '';
    const parts = facts.buys.map((buy) => {
        const item = ITEM_NAMES[buy.item] ?? { name: buy.item, unit: '个' };
        return `${item.name} ${buy.qty} ${item.unit}（¥${buy.cost}）`;
    });
    return `买了 ${parts.join('、')}`;
}

function talksText(facts) {
    if (!facts.talks.length)
        return '';
    // 同一个人、同一个地方说了多次要合成一句。
    // 真机第一份摘要就撞上了：「在码头跟 probeagent 说了话；在码头跟 probeagent 说了话。」
    const groups = new Map();
    for (const talk of facts.talks) {
        const key = `${talk.to}|${talk.place ?? ''}`;
        const row = groups.get(key) ?? { to: talk.to, place: talk.place, count: 0 };
        row.count += 1;
        groups.set(key, row);
    }
    return [...groups.values()].map((row) => {
        const where = row.place ? `在${row.place}` : '';
        return row.count > 1 ? `${where}跟 ${row.to} 说了 ${row.count} 次话` : `${where}跟 ${row.to} 说了话`;
    }).join('；');
}

function lettersText(facts) {
    if (!facts.letters.length)
        return '';
    return `给 ${[...new Set(facts.letters.map((letter) => letter.to))].join('、')} 寄了信`;
}

/**
 * 落盘版：给**她自己**看的完整流水（她用 `read_file my:turns/…` 能翻到）。
 *
 * 比注入版多两行（读到几条留言、现在身上有多少），因为翻旧账时这两样最常被问到。
 */
export function renderTurnSummary(facts) {
    if (!facts)
        return '';
    const lines = [`# ${facts.label}`];
    const actions = [placesText(facts), buysText(facts), talksText(facts), lettersText(facts)].filter(Boolean);
    if (actions.length)
        lines.push(`${actions.join('；')}。`);
    else
        lines.push(`这一轮你没做什么${facts.place ? `，在${facts.place}待着` : ''}。`);
    if (facts.received.length)
        lines.push(`读到 ${facts.received.length} 条留言（${[...new Set(facts.received.map((item) => item.from))].join('、')}）。`);
    const purse = `现在米 ${facts.rice} 袋、钱 ¥${facts.money}、邮票 ${facts.stamps} 张`;
    lines.push(Number.isFinite(facts.ap) ? `这一轮还剩 ${facts.ap} 点行动值；${purse}。` : `现在是：${purse}。`);
    return lines.join('\n');
}

/**
 * 注入版：两行以内，只带「做了什么」。
 *
 * 不含留言与余额——它们要么下一轮会重新给（未读信、状态行），要么翻旧账才需要。
 * 空回合返回空串，调用方据此跳过注入（落盘那份仍然写了，账要完整）。
 */
export function renderSummaryForPrompt(facts) {
    if (!facts || isIdleTurn(facts))
        return '';
    const actions = [placesText(facts), buysText(facts), talksText(facts), lettersText(facts)].filter(Boolean);
    if (!actions.length)
        return '';
    return `【你上一轮】${facts.label}\n${actions.join('；')}。`;
}

/**
 * 从**落盘的那份**摘要里取出注入需要的两行。
 *
 * 只落一份文件（给人和给她翻旧账），注入时不重算——这样「她看到的历史」
 * 和「她翻开看到的历史」保证是同一句话（见下）：
 *
 *   # 第 2 轮 12:30                       ← 标题
 *   你去了粮店；买了 米 1 袋（¥5）。        ← 这一行要
 *   读到 1 条留言（…）。                   ← 翻旧账才有用
 *   这一轮还剩 3 点行动值；现在…            ← 同上
 */
export function readSummaryForPrompt(text) {
    const lines = String(text ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
    if (lines.length < 2)
        return '';
    const title = lines[0].replace(/^#\s*/, '');
    const body = lines[1];
    if (!title || !body)
        return '';
    // 空回合：落盘写了「这一轮你没做什么」，注入时跳过——它不提供任何信息
    if (body.startsWith('这一轮你没做什么'))
        return '';
    return `【你上一轮】${title}\n${body}`;
}

/**
 * 从候选摘要里挑能注入的：按字数封顶，从最新往回拿。
 *
 * @param {Array} items  `[{ name, text }]`，调用方已经按文件名排好序（旧的在前）
 * @param {number} [limit]
 * @returns {string} 拼好的提示词段落；一条都没有就是空串
 */
export function packForPrompt(items, limit = SUMMARY_INJECT_LIMIT) {
    const list = Array.isArray(items) ? items.filter((item) => item && item.text) : [];
    if (!list.length)
        return '';
    const picked = [];
    let used = 0;
    // 从最新往回拿：信息量最大的是「刚刚那一轮」，不是「今天最早那一轮」
    for (let i = list.length - 1; i >= 0; i -= 1) {
        const text = String(list[i].text).trim();
        if (!text)
            continue;
        const cost = text.length + (picked.length ? 1 : 0);
        if (picked.length && used + cost > limit)
            break;
        picked.unshift(text);
        used += cost;
    }
    return picked.join('\n');
}
