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
 *   - `broken-promise` `{agent, to}`      T44：答应了这个人却没做到——只进失信者自己的关系行
 *
 * T4.5a：`arrive` 顺手按地点计数（`places`），只用于多说半句「你见到他时大多在码头」。
 * 只算她**目击到**的那几次（她到场时他在，或他到场时她在），不从世界级 `moves` 里取——
 * 那是 T4.3 的纪律：她没经历过的，不能进她的关系行。
 */

/** 只看最近这么多天。再久的关系对「今天怎么说话」没帮助，只是噪声。 */
export const RELATION_WINDOW_DAYS = 14;

/** 「大多在」的门槛：同一地点至少这么多次，而且占见到这个人的一半以上。 */
export const PLACE_HABIT_MIN = 2;

function timeOf(at) {
    const parsed = Date.parse(at ?? '');
    return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * @param {object} input
 * @param {Array} input.events     事件（调用方已按时间窗过滤也行，这里会再过滤一次）
 * @param {string} input.agent     看谁的视角
 * @param {number} [input.since]   只看这个时刻之后的（毫秒）
 * @returns {Array<{agent: string, met: number, talked: number, letters: number, brokenPromises: number, places: Record<string, number>, lastAt?: string, lastPlace?: string}>}
 */
export function buildRelations({ events = [], agent, since } = {}) {
    if (!agent)
        return [];
    const table = new Map();
    const touch = (other, { met = 0, talked = 0, letters = 0, at, place } = {}) => {
        if (!other || other === agent)
            return undefined;
        const row = table.get(other) ?? { agent: other, met: 0, talked: 0, letters: 0, brokenPromises: 0, places: {} };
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
    // 只数她目击到的「见过」，所以 place 的分布和 met 同源；没有 place 的旧事件只加 met。
    const bumpPlace = (row, place) => {
        if (!row || !place)
            return;
        row.places[place] = (row.places[place] ?? 0) + 1;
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
                for (const other of Array.isArray(event.witnesses) ? event.witnesses : []) {
                    const row = touch(other, { met: 1, at: event.at, place: event.place });
                    bumpPlace(row, event.place);
                }
            }
            else if (Array.isArray(event.witnesses) && event.witnesses.includes(agent)) {
                const row = touch(event.agent, { met: 1, at: event.at, place: event.place });
                bumpPlace(row, event.place);
            }
        }
        else if (event.kind === 'broken-promise') {
            // T44：只进失信者自己的关系行。被失信的一方不凭这条世界事件得知；
            // to:'me' 是自留便条，sweepPromises 已跳过，这里再防一手脏数据。
            if (event.agent === agent && event.to && event.to !== agent && event.to !== 'me') {
                const row = touch(event.to, {});
                if (row)
                    row.brokenPromises += 1;
            }
        }
        // T4.5c：`encounter` 是「先在场者次日才知道」的告知载体，**不参与关系投影**——
        // 同一次到达已经在 `arrive` 里算过一次「见过」，再算就双计。
    }

    return [...table.values()].sort((a, b) => {
        const score = (row) => row.talked * 2 + row.letters * 2 + row.met + (row.brokenPromises ? 1 : 0);
        const diff = score(b) - score(a);
        if (diff)
            return diff;
        return String(a.agent).localeCompare(String(b.agent));
    });
}

/**
 * 一个人跟她的关系，一句话说完。没有来往就什么都不说。
 *
 * T4.5a：如果她见到这个人的地点有明显偏向，多收半句「你见到他的时候大多在码头」。
 * 四条硬规矩（见 15/方案/T4-末尾 §2.3）：
 *   1. 只用地点的**分布**（来自她目击的 `arrive`），不说「4 次里有 3 次」这种数字；
 *   2. 不写判断——「他喜欢码头」是模型读到这句话之后自己的话；
 *   3. 同一地点 ≥2 次且占见过的一半以上才说；
 *   4. 只在一个地方见过就不说「大多」（那听着像跟踪）。
 */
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
    const broken = Number(row.brokenPromises) > 0;
    if (!parts.length && !broken)
        return '';
    // 「大多在哪儿」：只说地名，不给比例；门槛见 PLACE_HABIT_MIN 与函数注释。
    const habit = habitPlace(row, where);
    // 「最近一次」只在真有过往来的时候才有意义；时间/地点拿不到就省掉那一半。
    // 时间和地点之间要有逗号——真机第一版拼出来是「最近一次是今天 14:20在码头」。
    let last = '';
    if (habit)
        last += `，你见到他的时候大多在${habit}`;
    if (row.lastAt || row.lastPlace) {
        const when = row.lastAt && typeof moment === 'function' ? moment(row.lastAt) : '';
        const place = row.lastPlace ? where(row.lastPlace) : '';
        if (when && place)
            last += `，最近一次是${when}，在${place}`;
        else if (when)
            last += `，最近一次是${when}`;
        else if (place)
            last += `，最近一次在${place}`;
    }
    if (!parts.length)
        return `你和 ${row.agent}：你答应过他的事没做。`;
    return `你和 ${row.agent} ${parts.join('、')}${last}${broken ? '，你答应过他的事没做' : ''}。`;
}

/**
 * 她见这个人最常出现在哪儿；不够「大多」就返回空串。
 *
 * @param {object} row   `buildRelations()` 的一行
 * @param {(id: string) => string} where 地点 id → 名字
 */
function habitPlace(row, where) {
    const places = row && row.places && typeof row.places === 'object' ? row.places : undefined;
    if (!places)
        return '';
    const entries = Object.entries(places).filter(([id, count]) => id && Number(count) > 0);
    // 只在一个地方见过：说「大多」等于「你每次都在码头见他」，像跟踪。
    if (entries.length < 2)
        return '';
    entries.sort((a, b) => Number(b[1]) - Number(a[1]));
    const [id, count] = entries[0];
    const met = Number(row.met) || 0;
    if (Number(count) < PLACE_HABIT_MIN)
        return '';
    // 必须**超过**一半：正好一半（2/4）说「大多」是在编。
    if (Number(count) * 2 <= met)
        return '';
    return where(id);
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
