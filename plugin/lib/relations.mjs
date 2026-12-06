/**
 * 关系投影（T4.2）：从事件流**推**出「她跟谁有过什么」，不存关系表。
 *
 * 为什么是投影不是存储：给每个 agent 一份 `relationships.json` 让模型去改，
 * 它一定会被写坏（也一定会被当成目标去刷）。投影的好处是——
 * **模型只能通过行动改变它**：想「关系好」就得真的去见、真的去说。
 *
 * 一句话进提示词，不给数字面板。数字一旦摆在她面前，她就会开始优化数字。
 *
 * 数据来自 `events.jsonl`：
 *   - `talk`   `{from, to, place}`       说过话
 *   - `letter` `{from, to}`              寄过信
 *   - `arrive` `{agent, place, witnesses}` 到了某地，当时谁在——**这就是「见过」**
 */

/** 只看最近这么多天。再久的关系对「今天怎么说话」没帮助，只是噪声。 */
export const RELATION_WINDOW_DAYS = 14;

function timeOf(at) {
    const parsed = Date.parse(at ?? '');
    return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * @param {object} input
 * @param {Array} input.events     事件（调用方已按时间窗过滤也行，这里会再过滤一次）
 * @param {string} input.agent     看谁的视角
 * @param {number} [input.since]   只看这个时刻之后的（毫秒）
 * @returns {Array<{agent: string, met: number, talked: number, letters: number, lastAt?: string, lastPlace?: string}>}
 */
export function buildRelations({ events = [], agent, since } = {}) {
    if (!agent)
        return [];
    const table = new Map();
    const touch = (other, { met = 0, talked = 0, letters = 0, at, place } = {}) => {
        if (!other || other === agent)
            return undefined;
        const row = table.get(other) ?? { agent: other, met: 0, talked: 0, letters: 0 };
        row.met += met;
        row.talked += talked;
        row.letters += letters;
        if (at && (!row.lastAt || Date.parse(at) > Date.parse(row.lastAt))) {
            row.lastAt = at;
            if (place)
                row.lastPlace = place;
        }
        table.set(other, row);
        return row;
    };

    for (const event of events) {
        if (!event || typeof event !== 'object')
            continue;
        const at = timeOf(event.at);
        if (at === undefined)
            continue;
        if (Number.isFinite(since) && at < since)
            continue;
        if (event.kind === 'talk') {
            if (event.from === agent)
                touch(event.to, { talked: 1, at: event.at, place: event.place });
            else if (event.to === agent)
                touch(event.from, { talked: 1, at: event.at, place: event.place });
        }
        else if (event.kind === 'letter') {
            if (event.from === agent)
                touch(event.to, { letters: 1, at: event.at });
            else if (event.to === agent)
                touch(event.from, { letters: 1, at: event.at });
        }
        else if (event.kind === 'arrive') {
            // 她到场，别人已经在那儿 → 见过；别人到场，她在 → 也见过
            if (event.agent === agent) {
                for (const other of Array.isArray(event.witnesses) ? event.witnesses : [])
                    touch(other, { met: 1, at: event.at, place: event.place });
            }
            else if (Array.isArray(event.witnesses) && event.witnesses.includes(agent)) {
                touch(event.agent, { met: 1, at: event.at, place: event.place });
            }
        }
    }

    return [...table.values()].sort((a, b) => {
        const score = (row) => row.talked * 2 + row.letters * 2 + row.met;
        const diff = score(b) - score(a);
        if (diff)
            return diff;
        return String(a.agent).localeCompare(String(b.agent));
    });
}

/** 一个人跟她的关系，一句话说完。没有来往就什么都不说。 */
export function describeRelation(row, { placeName, moment } = {}) {
    if (!row || !row.agent)
        return '';
    const where = (id) => {
        if (!id)
            return '';
        if (typeof placeName === 'function') {
            const named = placeName(id);
            if (typeof named === 'string' && named)
                return named;
        }
        return id;
    };
    const parts = [];
    if (row.talked)
        parts.push(`说过 ${row.talked} 次话`);
    if (row.met)
        parts.push(`见过 ${row.met} 次`);
    if (row.letters)
        parts.push(row.letters === 1 ? '通过一封信' : `通过 ${row.letters} 封信`);
    if (!parts.length)
        return '';
    // 「最近一次」只在真有过往来的时候才有意义；时间/地点拿不到就省掉那一半。
    // 时间和地点之间要有逗号——真机第一版拼出来是「最近一次是今天 14:20在码头」。
    let last = '';
    if (row.lastAt || row.lastPlace) {
        const when = row.lastAt && typeof moment === 'function' ? moment(row.lastAt) : '';
        const place = row.lastPlace ? where(row.lastPlace) : '';
        if (when && place)
            last = `，最近一次是${when}，在${place}`;
        else if (when)
            last = `，最近一次是${when}`;
        else if (place)
            last = `，最近一次在${place}`;
    }
    return `你和 ${row.agent} ${parts.join('、')}${last}。`;
}

/**
 * 一条注入用的关系行。最多带几个人——关系越多，每个人分到的句子越短，最后全是噪声。
 *
 * @param {Array} rows   `buildRelations()` 的结果（已排序）
 * @returns {string}     空串 = 这一轮不带
 */
export function renderRelations(rows, { limit = 3, placeName, moment } = {}) {
    const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
    if (!list.length)
        return '';
    const picked = list.slice(0, Math.max(1, limit))
        .map((row) => describeRelation(row, { placeName, moment }))
        .filter(Boolean);
    if (!picked.length)
        return '';
    return `【镇上的人】${picked.join('')}`;
}
