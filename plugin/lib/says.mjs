/**
 * 「城主来过」的记录。
 *
 * 为什么单独记：主人跟她说话（doc 29 的用户回合）**不开回合、不写 `turns/`**，
 * 所以名册、事件流、检查点里都没有这件事。可 T3.4 要求「日记里城主交互与自主醒来同记」——
 * 而日记是日结钟那一轮写的，那一轮只知道自己今天做了什么，不知道有人来找过她。
 *
 * 于是在她说话的那一刻记一笔，日结时把这一天的记录交给提示词，让她写进去。
 *
 * 为什么不写进 `events.jsonl`：那是引擎（gateway）的世界事件流，语义是「世界里发生了什么」。
 * 主人找她不是世界内事件（她自己都说了「这一轮不能出门」），混进去会污染所有按事件算的东西
 * （T4.2 的关系投影、T4.3 的信息差都会把它当成一次相遇）。
 *
 * 存 `<world>/says/<agent>/<day>.jsonl`，一行一次：
 *   {"at":"2026-12-06T10:12:33.000Z","text":"能买，但这一轮出不了门…"}
 *
 * 只记她听到的**那句话**，不记她的回复：回复在会话里，模型自己记得；
 * 这里要的是「有人来过」这个事实，写太满反而会变成剧本。
 */
import { appendFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

// T11.5：`says/<agent>/<day>.jsonl` 的形状归 layout 管
import { saysDir as layoutSaysDir, saysFile as layoutSaysFile } from './layout.mjs';

/** 每条只留这么多字。她要的是「说了什么」，不是逐字稿。 */
export const SAY_TEXT_LIMIT = 200;

function stripBom(text) {
    return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

/**
 * 这个模块只拿到了 `worldDir`（`<root>/worlds/<w>`），而 layout 以 `root` 为入口。
 * 世界目录永远是 `<root>/worlds/<w>`，退两层就是根；**反推不出**（单测常传一个
 * `<tmp>/worlds/default`，形状碰巧也对，真反推错了会写到别的树里）就按目录拼，
 * `says/` 这张表只在这一层出现一次。
 */
function saysLayout(worldDir) {
    const parent = dirname(worldDir);
    if (basename(parent) !== 'worlds')
        return undefined;
    const root = dirname(parent);
    return { root, world: basename(worldDir) };
}

export function saysDir(worldDir) {
    const found = saysLayout(worldDir);
    // lint-layout-ignore: `found` 为空说明 worldDir 不是布局形状（单测）
    return found ? layoutSaysDir(found.root, found.world) : join(worldDir, 'says');
}

export function saysFile(worldDir, agent, day) {
    const found = saysLayout(worldDir);
    return found ? layoutSaysFile(found.root, found.world, agent, day) : join(saysDir(worldDir), agent, `${day}.jsonl`);
}

/**
 * 记一次「主人来找她说话」。坏输入直接忽略，不许影响对话本身。
 *
 * `day` 要由调用方给**本地日历日**（`localDay()`），不要从 `at` 里切：
 * 半夜 00:30 本地时间在 UTC 还是前一天，切出来会落到前一个文件里，
 * 而日结那一轮读的是本地日 —— 于是那一句就永远没人看见。
 */
export function appendSay(worldDir, agent, text, { at = new Date().toISOString(), day } = {}) {
    const body = String(text ?? '').trim();
    if (!worldDir || !agent || !body)
        return false;
    const fileDay = /^\d{4}-\d{2}-\d{2}$/.test(String(day ?? '')) ? String(day) : String(at).slice(0, 10);
    const file = saysFile(worldDir, agent, fileDay);
    try {
        mkdirSync(dirname(file), { recursive: true });
        // 末行没有换行时先补一个，否则两条记录会粘成一条（和死信那边同一个坑）
        let prefix = '';
        try {
            const existing = readFileSync(file, 'utf8');
            if (existing && !existing.endsWith('\n'))
                prefix = '\n';
        }
        catch { /* 还没有这个文件 */ }
        appendFileSync(file, `${prefix}${JSON.stringify({ at, text: body.slice(0, SAY_TEXT_LIMIT) })}\n`, 'utf8');
        return true;
    }
    catch {
        return false;
    }
}

/** 读某一天的记录；文件不在就是空数组。 */
export function readSays(worldDir, agent, day) {
    if (!worldDir || !agent || !day)
        return [];
    try {
        const text = stripBom(readFileSync(saysFile(worldDir, agent, day), 'utf8'));
        const out = [];
        for (const line of text.split('\n')) {
            const raw = line.trim();
            if (!raw)
                continue;
            try {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed.at === 'string')
                    out.push({ at: parsed.at, text: String(parsed.text ?? '') });
            }
            catch { /* 坏行跳过 */ }
        }
        return out;
    }
    catch {
        return [];
    }
}

/**
 * 把这一天的记录写成提示词里的一段。
 *
 * 措辞上有一件事必须做到：**告诉她要把这部分写进日记**，而不是等她自己想起来。
 * 她自己那一轮只看见自己的行动，主人来找她这件事不在她的视野里。
 */
export function renderSaysForDiary(list, { timeOf } = {}) {
    const items = Array.isArray(list) ? list.filter((item) => item && typeof item.at === 'string') : [];
    if (!items.length)
        return '';
    const clock = (iso) => {
        if (typeof timeOf === 'function')
            return timeOf(iso);
        const day = String(iso).slice(0, 10);
        const hhmm = new Date(iso).toISOString().slice(11, 16);
        return `${day} ${hhmm}`;
    };
    const lines = [`今天有 ${items.length} 次主人来找你说过话：`];
    for (const item of items.slice(-8))
        lines.push(`- ${clock(item.at)}：「${item.text}」`);
    lines.push('这些和你自己做的事一样，都是今天的一部分——日记里一起记下来，别只写自己。');
    return lines.join('\n');
}

/** 世界层的事实摘要用：这一天每个居民被找过几次（扫目录，不需要先知道有哪些居民）。 */
export function countSaysByDay(worldDir, day) {
    const out = {};
    if (!worldDir || !day)
        return out;
    let names = [];
    try {
        names = readdirSync(saysDir(worldDir), { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name);
    }
    catch {
        return out;
    }
    for (const agent of names) {
        const count = readSays(worldDir, agent, day).length;
        if (count)
            out[agent] = count;
    }
    return out;
}
