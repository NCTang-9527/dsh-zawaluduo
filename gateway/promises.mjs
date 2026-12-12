/**
 * 承诺与失信（T4.4）。
 *
 * 为什么要有：现在除了钱和米，做什么都没有长期影响。「我明天去码头」说完就没了，
 * 对方记不记得、她自己去没去，世界上没有任何东西记录这件事。
 *
 * 为什么是工具不是正则：中文里「明天」「后天」「过两天」「等雾散了」太多，
 * 抽错一次就是一次**假失信**，而假失信会污染她对自己的记忆。宁可漏记，不可假记。
 *
 * 为什么是 JSON 不是 `commitments.md`：自由文本判不了到期——她写成日记，
 * 就再没有程序能回答「这条到期没有」。
 *
 * 边界（诚实写在这里）：**只覆盖她记得记的承诺**。她说了但没调工具，这条就不存在。
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// T11.5：承诺文件在家目录下的名字由 layout 定（`HOME_FILE.commitments`）
import { HOME_FILE } from '../plugin/lib/layout.mjs';

/** 一个居民最多同时欠多少条。太多了提示词会被占满，反而干扰判断。 */
export const MAX_OPEN_PROMISES = 8;

/** `what` 最多多少字。 */
export const MAX_WHAT_CHARS = 40;

/** 注入最多带几条。 */
export const PROMPT_PROMISE_LIMIT = 3;

/**
 * T27 / D-56：自留提醒（`to: 'me'`）的上限与取值。
 *
 * 形态不变——挂在 `promise` 上，不加第二个工具。理由和「一个工具三个动作」同源：
 * schema 每轮都要发，多一个工具就多一份钱；而「提醒自己」和「答应别人」在语义上
 * 本来就是同一种东西（一条待办 + 一个到期时间），只是收件人是自己。
 */
export const MAX_ME_REMINDERS = 3;

/** `remind` 的封闭取值：下一次唤醒 / 今天 / 明天。 */
export const REMIND_KINDS = Object.freeze(['next', 'today', 'tomorrow']);

/** `remind` 对应的「哪一天该响」；`next` 不限日。 */
export function resolveRemindDay(remind, today) {
    if (remind === 'today')
        return today;
    if (remind === 'tomorrow')
        return dayOffset(today, 1);
    return undefined;
}

const STATUS = { OPEN: 'open', DONE: 'done', BROKEN: 'broken' };

export function commitmentsFile(home) {
    return join(home, HOME_FILE.commitments);
}

function readJson(file) {
    try {
        return JSON.parse(stripBom(readFileSync(file, 'utf8')));
    }
    catch {
        return undefined;
    }
}

function stripBom(text) {
    return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

function writeJsonAtomic(file, value) {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    renameSync(tmp, file);
}

/** 读出来；坏文件当成空的，不崩。 */
export function readPromises(home) {
    const raw = readJson(commitmentsFile(home));
    if (!raw || typeof raw !== 'object')
        return { schemaVersion: 1, items: [] };
    if (!Array.isArray(raw.items))
        raw.items = [];
    if (!Number.isFinite(raw.schemaVersion))
        raw.schemaVersion = 1;
    return raw;
}

function save(home, record) {
    writeJsonAtomic(commitmentsFile(home), record);
    return record;
}

function dayOffset(day, offset) {
    const base = Date.parse(`${day}T00:00:00Z`);
    if (!Number.isFinite(base))
        return undefined;
    return new Date(base + offset * 86400000).toISOString().slice(0, 10);
}

/**
 * `due` 只收三个形状，其余一律拒绝——相对日期由服务端换算，
 * 不让她自己算（她算错一次就是一次假失信）。
 *
 * @returns {string|undefined} 本地日；空串/undefined 表示「不过期」
 */
export function resolveDue(due, today) {
    const raw = String(due ?? '').trim();
    if (!raw)
        return undefined;
    if (raw === 'today')
        return today;
    if (raw === 'tomorrow')
        return dayOffset(today, 1);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw))
        return undefined;
    // 形状对不等于日期对：`2026-13-99` 也合正则
    const parsed = new Date(`${raw}T00:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw)
        return undefined;
    return raw;
}

function openItems(items) {
    return items.filter((item) => item && item.status === STATUS.OPEN);
}

/**
 * 记一条承诺。
 *
 * @returns {{ok: true, item: object, duplicate?: boolean} | {ok: false, error: string}}
 */
export function addPromise(home, { to, what, due, today, remind, now = new Date().toISOString() } = {}) {
    const target = String(to ?? '').trim();
    if (!target)
        return { ok: false, error: 'NO_TARGET' };
    const text = String(what ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_WHAT_CHARS);
    if (!text)
        return { ok: false, error: 'NO_WHAT' };
    // 空 due 合法（不过期）；给了但不认识的 due 不合法
    const wantsDue = String(due ?? '').trim() !== '';
    const day = resolveDue(due, today);
    if (wantsDue && !day)
        return { ok: false, error: 'BAD_DUE' };

    // T27：自留提醒必须说清楚「什么时候响」。没有 remind 的便条永远不会被看见，
    // 存下来只是给 `promise list` 多一行噪声。
    const isSelf = target === 'me';
    const remindKind = String(remind ?? '').trim();
    if (isSelf) {
        if (!REMIND_KINDS.includes(remindKind))
            return { ok: false, error: 'BAD_REMIND' };
    }
    else if (remindKind) {
        return { ok: false, error: 'BAD_REMIND' };
    }

    const record = readPromises(home);
    const existing = openItems(record.items)
        .find((item) => item.to === target && item.what === text && (item.due ?? null) === (day ?? null));
    if (existing)
        return { ok: true, item: existing, duplicate: true };
    if (isSelf) {
        // 便条是「接下来这一会儿要记住的事」，不是账本；超过 3 条提示词就被占满了
        const mine = openItems(record.items).filter((item) => item.to === 'me').length;
        if (mine >= MAX_ME_REMINDERS)
            return { ok: false, error: 'TOO_MANY' };
    }
    if (openItems(record.items).length >= MAX_OPEN_PROMISES)
        return { ok: false, error: 'TOO_MANY' };

    const nextNumber = record.items.reduce((max, item) => {
        const n = Number(String((item && item.id) ?? '').replace(/^p/, ''));
        return Number.isFinite(n) ? Math.max(max, n) : max;
    }, 0) + 1;
    const item = {
        id: `p${nextNumber}`,
        to: target,
        what: text,
        ...(day ? { due: day } : {}),
        ...(isSelf ? { remind: remindKind, ...(resolveRemindDay(remindKind, today) ? { remindDay: resolveRemindDay(remindKind, today) } : {}) } : {}),
        status: STATUS.OPEN,
        createdAt: now,
    };
    record.items.push(item);
    save(home, record);
    return { ok: true, item };
}

/** 标完成。已经了结的不改，返回现状。 */
export function closePromise(home, { id, now = new Date().toISOString() } = {}) {
    const wanted = String(id ?? '').trim();
    if (!wanted)
        return { ok: false, error: 'NO_ID' };
    const record = readPromises(home);
    const item = record.items.find((entry) => entry && entry.id === wanted);
    if (!item)
        return { ok: false, error: 'NO_SUCH_PROMISE' };
    if (item.status === STATUS.OPEN) {
        item.status = STATUS.DONE;
        item.doneAt = now;
        save(home, record);
    }
    return { ok: true, item };
}

/** 还没了结的（给工具和提示词看）。 */
export function openPromises(home) {
    return openItems(readPromises(home).items)
        .slice()
        .sort((a, b) => String(a.due ?? '9999').localeCompare(String(b.due ?? '9999')));
}

/**
 * 到期检查：`due < 今天` 且还 open → 标 broken。
 *
 * **当天不算过期**（她说「今天去」，今天还没过完）。
 * **只记一次**：broken 之后不再进这个循环，所以不会每天记一条。
 *
 * @returns {Array<object>} 这次刚变成失信的条目（调用方拿去写事件）
 */
export function sweepPromises(home, { today, now = new Date().toISOString() } = {}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(today ?? '')))
        return [];
    const record = readPromises(home);
    const broken = [];
    for (const item of record.items) {
        if (!item || item.status !== STATUS.OPEN || !item.due)
            continue;
        // T27：`to:'me'` 是她留给自己的便条，**不判失信**。
        // 忘掉一张便条不是欠别人东西，记成 broken 等于每天替她责怪自己一次。
        if (item.to === 'me')
            continue;
        if (String(item.due) >= today)
            continue; // 当天和未来都还不算
        item.status = STATUS.BROKEN;
        item.brokenAt = now;
        broken.push(item);
    }
    if (broken.length)
        save(home, record);
    return broken;
}

/**
 * T27：这一拍该响的便条（`to: 'me'`）。
 *
 * 只在**行动回合**响：`summary`（日结写日记）和 `user`（跟主人说话）都不加压力。
 * 判定只看「到没到日子 + 响过没有」，不看内容——内容是她自己写的。
 *
 * 一次性：响过就写 `firedAt`，之后再也不会出现。这是 D-56 的「一次性消费」。
 */
export function dueReminders(home, { today, kind } = {}) {
    if (kind === 'summary' || kind === 'user')
        return [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(today ?? '')))
        return [];
    const record = readPromises(home);
    return record.items
        .filter((item) => item
            && item.status === STATUS.OPEN
            && item.to === 'me'
            && item.remind
            && !item.firedAt
            // `next` 不限日；`today`/`tomorrow` 到日子或已过（过了也要响一次，别静默吞掉）
            && (item.remind === 'next' || !item.remindDay || String(item.remindDay) <= today))
        .slice(0, MAX_ME_REMINDERS);
}

/** 便条那一段提示词。最多 3 行、每行 ≤30 字（提示词是花在上下文里的）。 */
export function renderReminders(items) {
    const list = Array.isArray(items) ? items.filter((item) => item && item.what) : [];
    if (!list.length)
        return '';
    const lines = list.slice(0, MAX_ME_REMINDERS).map((item) => `- ${String(item.what).slice(0, 30)}`);
    return `【你留给自己的提醒】\n${lines.join('\n')}`;
}

/**
 * 标记「响过了」。
 *
 * **必须在唤醒成功之后调用**（D-56 与 D-32 同法）：如果在拼提示词时就消费，
 * 控制台的 `GET /prompt/turn` 预览会把提醒吃掉，她本人一次都没看见。
 *
 * @returns {number} 真写了几条
 */
export function markRemindersFired(home, ids, { now = new Date().toISOString() } = {}) {
    const wanted = new Set((Array.isArray(ids) ? ids : []).map((id) => String(id)));
    if (!wanted.size)
        return 0;
    const record = readPromises(home);
    let fired = 0;
    for (const item of record.items) {
        if (!item || !wanted.has(String(item.id)) || item.firedAt)
            continue;
        item.firedAt = now;
        fired += 1;
    }
    if (fired)
        save(home, record);
    return fired;
}

/** 注入用：最多三条，逾期未了结的排前面（那是她最该处理的）。 */
export function renderPromisesForPrompt(items, { today } = {}) {
    const list = Array.isArray(items) ? items.filter((item) => item && item.what) : [];
    if (!list.length)
        return '';
    const label = (item) => {
        if (!item.due)
            return '';
        if (item.due === today)
            return '（今天到期）';
        const tomorrow = dayOffset(today, 1);
        if (item.due === tomorrow)
            return '（明天到期）';
        return item.due < today ? '（已经过了）' : `（${item.due} 到期）`;
    };
    const picked = list.slice(0, PROMPT_PROMISE_LIMIT);
    const lines = picked.map((item) => `- 你答应过 ${item.to}：${item.what}${label(item)}`);
    const rest = list.length - picked.length;
    if (rest > 0)
        lines.push(`- 另外还有 ${rest} 件没了的承诺`);
    return `【你答应了什么】\n${lines.join('\n')}`;
}

/**
 * T4.4b：还欠着别人几件。
 *
 * 口径与 `sweepPromises()` 对齐：已经过期（`due < 今天`）但还没被扫成 broken 的，
 * **不再算「没做完」**——她下一拍查的时候它已经是失信，再报一次就是重复责怪。
 *
 * 也不把 `to: 'me'` 算进来：那是她自己的便条，不是欠别人的债（T4.7）。
 */
export function openPromiseCount(items, { today } = {}) {
    const list = Array.isArray(items) ? items : [];
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(today ?? '')) ? String(today) : '';
    return list.filter((item) => item
        && item.status === STATUS.OPEN
        && item.to !== 'me'
        && (!day || !item.due || String(item.due) >= day)).length;
}

/**
 * T4.4b：每天第一行提示。计数为 0 就整行不输出——「0 件」是噪声。
 *
 * 一天只响一次，其余回合什么都不加；她要看是哪几件，自己 `promise list`。
 */
export function renderDailyPromiseHint(items, { today } = {}) {
    const count = openPromiseCount(items, { today });
    if (!count)
        return '';
    return `你还有 ${count} 件答应过别人的事没做完（用 promise list 看是哪几件）。`;
}

/** 今天是不是已经提示过（`commitments.json` 的 `hintDay`）。 */
export function hintShownOn(home, day) {
    return readPromises(home).hintDay === day;
}

/**
 * 记下「今天已经提示过」。只动 `hintDay`，不碰 `items`。
 *
 * 为什么写在 `commitments.json` 而不是另开一个文件：提示是承诺的派生状态，
 * 放一起就不会出现「清单清空了、提示还记着」的错位。写入前重读一遍，尽量不盖掉
 * 同一时刻网关刚 add/done 的那一条（窗口很小，且提示不是世界事实，坏一次无伤大雅）。
 *
 * @returns {boolean} 真的写了才 true（同一天重复调用是 false）
 */
export function markHintShown(home, { day, now = new Date().toISOString() } = {}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day ?? '')))
        return false;
    const record = readPromises(home);
    if (record.hintDay === day)
        return false;
    record.hintDay = day;
    record.hintAt = now;
    save(home, record);
    return true;
}
