/**
 * 编年史（T33 / D-63）的纯逻辑。
 *
 * 为什么把这一半拆出来：编年史里唯一「算错了看不出来」的部分全在这里——
 * 增量窗口（哪几天该写）、输入拼装（给模型看的摘要）、锚点与条目切分（升格要用）。
 * 叙事由模型写，但那三件事必须由代码决定并且可测。
 *
 * 一条纪律写在最前面：**没有证据的条目不许进编年史。**
 * 每条都要带 `- 证据：m1.…`，写完抽三条回读，对不上就整条丢弃并记 fault。
 * 宁可那天的编年史少一段，也不要一段「听起来很像」的编造。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { chronicleFile, chronicleStateFile } from './layout.mjs';
import { shiftDay } from './memory-search.mjs';

/** 一次最多看几天（首次生成时的回溯窗口）。 */
export const LOOKBACK_DAYS = 7;
/** 输入上限：轮数与字符数。超了截断——这是喂给模型的，不是存档。 */
export const MAX_TURNS = 200;
export const MAX_INPUT_CHARS = 40000;
/** 每轮每人最多几条事件。 */
export const MAX_EVENTS_PER_PERSON = 30;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const isValidDay = (day) => typeof day === 'string' && DAY_RE.test(day);

/**
 * 这次该写哪一段。
 *
 * 三条口径：
 *   1. **只写昨天及以前**：今天还没过完，写出来必错；
 *   2. 有 `lastDay` 就从它的下一天开始（增量，不重写历史）；
 *   3. 没有 `lastDay`（第一次跑）就从「最近 7 天里有活动的第一天」开始，
 *      避免一上来把一整年的账都读一遍。
 *
 * @returns {{from: string, to: string}|undefined} undefined = 没有新东西可写
 */
export function nextWindow({ lastDay, today, activityDays = [], lookback = LOOKBACK_DAYS } = {}) {
    if (!isValidDay(today))
        return undefined;
    const yesterday = shiftDay(today, -1);
    if (!isValidDay(yesterday))
        return undefined;
    // 已经写到昨天或更晚：没有新的完整日子
    if (isValidDay(lastDay) && lastDay >= yesterday)
        return undefined;
    let from;
    if (isValidDay(lastDay)) {
        from = shiftDay(lastDay, 1);
    }
    else {
        const recent = activityDays.filter(isValidDay).filter((day) => day <= yesterday).sort();
        from = recent.length ? recent[0] : shiftDay(yesterday, -(lookback - 1));
    }
    if (!isValidDay(from) || from > yesterday)
        return undefined;
    return { from, to: yesterday };
}

/** 窗口里的每一天（含端点）。 */
export function daysInWindow(window, max = 60) {
    if (!window || !isValidDay(window.from) || !isValidDay(window.to))
        return [];
    const out = [];
    let day = window.from;
    while (day <= window.to && out.length < max) {
        out.push(day);
        day = shiftDay(day, 1);
    }
    return out;
}

/** 隐藏锚点：升格与 ref 跳转都靠它定位。 */
export function anchorOf(day, seq) {
    return `<!-- c:${day}-${seq} -->`;
}

/** 这一天已经写了几条（数 `## ` 标题）。 */
export function countEntries(markdown) {
    return String(markdown ?? '').split('\n').filter((line) => line.startsWith('## ')).length;
}

/**
 * 拆出所有条目：`{anchor, heading, summary, text}`。
 *
 * `summary` 取标题那一行去掉 `## `，是给列表页用的；`text` 是整段（含标题），
 * 升格时原样搬进 `lore/`。
 */
export function parseEntries(markdown) {
    const lines = String(markdown ?? '').split('\n');
    const entries = [];
    let current;
    for (const line of lines) {
        if (line.startsWith('## ')) {
            if (current)
                entries.push(current);
            current = { heading: line.slice(3).trim(), lines: [line], anchor: undefined };
            continue;
        }
        if (!current)
            continue;
        current.lines.push(line);
        const match = /<!--\s*c:(\d{4}-\d{2}-\d{2})-(\d+)\s*-->/.exec(line);
        if (match)
            current.anchor = match[0];
    }
    if (current)
        entries.push(current);
    return entries.map((entry) => ({
        anchor: entry.anchor,
        heading: entry.heading,
        summary: entry.heading,
        text: entry.lines.join('\n').trim(),
    }));
}

/** 「雾 · 世界」是 logFogOnce 自动写的，不是观察者写的编年史。 */
export const FOG_HEADING = '雾 · 世界';

/**
 * 这一条算不算「观察者已经写过的编年史」？
 *
 * 只用来判断某天要不要再叫观察者：雾条目会在行动钟里顺手写进同一天的编年史，
 * 但不算观察者交过当天的稿。游标也只能由 runChronicle 的 advanceChronicleCursor 推进。
 */
export function isObserverEntry(entry) {
    return Boolean(entry?.anchor) && String(entry?.heading ?? '').trim() !== FOG_HEADING;
}

/** 按锚点取那一条（升格用）。找不到返回 undefined。 */
export function extractEntry(markdown, anchor) {
    const wanted = String(anchor ?? '').trim();
    if (!wanted)
        return undefined;
    return parseEntries(markdown).find((entry) => entry.anchor === wanted);
}

/**
 * 拼给模型看的那份输入。
 *
 * **结构化，不是原始日志**：每人当天的事件按人分组、对话按轮对齐，
 * 上限 200 轮 / 40k 字符。模型只做叙事，不做检索——检索是 `memory_find` 的事，
 * 而这里给的是「这一天发生了什么」的最小事实集。
 */
export function buildInput({ day, people = [], events = [], turns = [], limits = {} } = {}) {
    const maxTurns = limits.maxTurns ?? MAX_TURNS;
    const maxChars = limits.maxChars ?? MAX_INPUT_CHARS;
    const perPerson = limits.perPerson ?? MAX_EVENTS_PER_PERSON;
    const lines = [`# ${day}`, ''];

    const names = people.map((person) => (typeof person === 'string' ? person : person?.name || person?.id)).filter(Boolean);
    lines.push(`今天在世界里的：${names.length ? names.join('、') : '（没有人）'}`, '');

    const byPerson = new Map();
    for (const event of events) {
        const who = event?.agent ?? event?.a;
        if (!who)
            continue;
        if (!byPerson.has(who))
            byPerson.set(who, []);
        const list = byPerson.get(who);
        if (list.length < perPerson)
            list.push(event);
    }
    for (const [who, list] of byPerson) {
        lines.push(`## ${who} 做了什么`);
        for (const event of list) {
            const parts = [event.kind];
            if (event.to)
                parts.push(`→ ${event.to}`);
            if (event.place)
                parts.push(`@ ${event.place}`);
            if (event.item)
                parts.push(`${event.item}×${event.qty ?? 1}`);
            if (event.amount !== undefined)
                parts.push(`¥${event.amount}`);
            if (event.what)
                parts.push(String(event.what).slice(0, 40));
            lines.push(`- ${parts.join(' ')}`);
        }
        lines.push('');
    }

    const picked = turns.slice(-maxTurns);
    if (picked.length) {
        lines.push('## 说过的话');
        for (const turn of picked) {
            const who = turn?.who ? `${turn.who}：` : '';
            // **ref 由代码给出**，不是让模型自己编：观察者不走网关（D-14），
            // 它没有 `memory_find`；而「没有证据的条目不许进编年史」这条规矩
            // 只有在 ref 是可信的时候才立得住。所以这里把 ref 直接贴在每一句后面，
            // 模型只负责挑，不负责造。
            const ref = turn?.ref ? ` 〔${turn.ref}〕` : '';
            lines.push(`- ${who}${String(turn?.text ?? '').replace(/\s+/g, ' ').slice(0, 160)}${ref}`);
        }
        lines.push('');
    }

    const text = lines.join('\n');
    return text.length > maxChars ? `${text.slice(0, maxChars)}\n\n（后面截断了）` : text;
}

/**
 * 校验条目里的证据。
 *
 * 每条至少一个 `m1.` ref；`verify(ref)` 返回 false 的算坏证据。
 * 返回 `{ok, bad}`：`ok === false` 时**整条丢弃**，不做部分保留
 * （部分保留等于默许「有一半是编的」）。
 */
export function validateEntries(entries, verify) {
    const list = Array.isArray(entries) ? entries : [];
    const bad = [];
    for (const entry of list) {
        const refs = String(entry?.text ?? '').match(/m1\.[A-Za-z0-9_-]+/g) ?? [];
        if (!refs.length) {
            bad.push({ anchor: entry?.anchor, reason: 'no-ref' });
            continue;
        }
        for (const ref of refs) {
            let ok = false;
            try {
                ok = Boolean(verify(ref));
            }
            catch {
                ok = false;
            }
            if (!ok) {
                bad.push({ anchor: entry?.anchor, reason: 'bad-ref', ref });
                break;
            }
        }
    }
    return { ok: bad.length === 0, bad };
}

/** `lore/<topic>.md` 的 topic 形状（D-64）：小写字母、数字、连字符，1–32 位。 */
export function isValidTopic(topic) {
    return typeof topic === 'string' && /^[a-z0-9-]{1,32}$/.test(topic);
}

/** 升格后的落点（相对世界根）：`lore/<topic>.md`。 */
export function lorePath(topic) {
    return isValidTopic(topic) ? `lore/${topic}.md` : undefined;
}

/**
 * 升格用的追加块：带日期与锚点，方便回查。
 *
 * 同 `day+anchor+topic` 幂等——已经有了就不再追加（`already`）。
 */
export function promotionBlock({ day, anchor, topic, entry }) {
    if (!isValidDay(day) || !isValidTopic(topic) || !entry)
        return undefined;
    /**
     * 锚点要**洗一遍**再进标记：原始锚点是 `<!-- c:2026-12-12-2 -->`，
     * 直接拼进另一个 HTML 注释会变成 `<!-- promoted:…<!-- c:… -->-… -->`——
     * 嵌套注释在第一个 `-->` 就断了，后面的 `-->` 变成正文，标记也就再也匹配不上。
     * 只留字母数字与 `:-`，得到 `c:2026-12-12-2`，既唯一又不会破坏注释。
     */
    const raw = String(anchor);
    // 先按锚点形状精确取 id（`c:<day>-<seq>`），取不到才退化成「洗掉非法字符」。
    // 只用后者不行：`<!-- c:… -->` 里的 `--` 是合法字符，洗出来会变成 `--c:…--`。
    const idMatch = /c:\d{4}-\d{2}-\d{2}-\d+/.exec(raw);
    const clean = idMatch ? idMatch[0] : raw.replace(/[^A-Za-z0-9:-]/g, '');
    const marker = `<!-- promoted:${day}-${clean}-${topic} -->`;
    return {
        marker,
        text: [
            '',
            `## ${day} · ${entry.heading}`,
            '',
            entry.text.split('\n').filter((line) => !line.startsWith('## ')).join('\n').trim(),
            '',
            marker,
            '',
        ].join('\n'),
    };
}

/** 这段 lore 里是不是已经升格过这一条。 */
export function alreadyPromoted(loreText, marker) {
    return Boolean(marker) && String(loreText ?? '').includes(marker);
}

/**
 * 追加一条到 `<world>/chronicle/<day>.md`（**唯一的写入口**，D-63）。
 *
 * 锚点由代码生成（`<!-- c:<day>-<seq> -->`），不交给模型：模型写锚点会漏、会重、
 * 会写成别的格式，而升格和 ref 跳转全靠它定位。
 *
 * @returns {{file: string, anchor: string, seq: number}}
 */
export function appendEntry({ root, world, entry }) {
    const day = entry?.day;
    if (!isValidDay(day))
        throw new Error(`BAD_DAY: ${JSON.stringify(day)}`);
    const file = chronicleFile(root, world, day);
    const head = existsSync(file) ? readFileSync(file, 'utf8') : `# ${day}\n`;
    const seq = countEntries(head) + 1;
    const anchor = anchorOf(day, seq);
    const lines = [`\n## ${entry.period ? `${entry.period} · ` : ''}${entry.who ?? '这一天的世界'}`, ''];
    for (const [label, value] of [['起因', entry.cause], ['经过', entry.middle], ['结果', entry.result]]) {
        if (value)
            lines.push(`- ${label}：${String(value).replace(/\s+/g, ' ').trim()}`);
    }
    if (entry.refs)
        lines.push(`- 证据：${entry.refs}`);
    lines.push('', anchor, '');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, head + lines.join('\n'), 'utf8');
    // 游标只由 runChronicle 的 advanceChronicleCursor 推进。
    // 这里以前顺手写 lastDay=day，连「雾 · 世界」的自动条目也推游标——
    // 于是 00:10 的 nextWindow 直接 NO_WINDOW，观察者永远补不上这一天的编年史。
    return { file, anchor, seq };
}

/** 读游标（`.state.json`）。 */
export function readState(root, world) {
    try {
        const raw = JSON.parse(readFileSync(chronicleStateFile(root, world), 'utf8'));
        return raw && typeof raw === 'object' ? raw : {};
    }
    catch {
        return {};
    }
}
