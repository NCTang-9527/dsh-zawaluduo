/**
 * 记忆检索（T30 / D-60）：`memory_find` / `memory_read` 的纯逻辑。
 *
 * 三条设计约束，都是为了「**绝不返回改过的正文**」：
 *
 *   1. `ref` 里带着正文的 hash（`m1.` + base64url(`kind:id:sha256(text)[:12]`)）。
 *      读的时候重算一遍，对不上就报 `sourceChanged` —— 日记可以改，抄本不该被改，
 *      但**只要它被改过，就必须让她知道**，否则她会把改过的内容当成当时的原话。
 *   2. 游标绑定最后一条的 `at`。翻页期间有新写入 → `cursorExpired`，
 *      而不是悄悄给出一个错位的第二页。
 *   3. 只搜**自己的**抄本/日记/说说（跨家由调用方拦，网关那边 `FORBIDDEN`）。
 *
 * 这里只放纯函数（除了几个小的读盘助手），单测直接调。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

import { diaryFile, homesDirOf, postsFile, transcriptFile } from './layout.mjs';

/** `ref` 前缀：以后换算法就换版本号，老 ref 自然失效（好过悄悄读错）。 */
export const REF_PREFIX = 'm1.';

/** 默认搜多少天。 */
export const DEFAULT_DAYS = 90;
/** `limit` 上下界。 */
export const MIN_LIMIT = 1;
export const MAX_LIMIT = 50;
/** 一条命中最多给多少字的片段。 */
const SNIPPET_CHARS = 160;

const KINDS = new Set(['chat', 'diary', 'space']);

function hash12(text) {
    return createHash('sha256').update(String(text)).digest('hex').slice(0, 12);
}

function base64url(text) {
    return Buffer.from(String(text), 'utf8').toString('base64url');
}

/**
 * 造一个 ref。
 *
 * @param {{kind: 'chat'|'diary'|'space', id: string, text: string}} input
 */
export function makeRef({ kind, id, text }) {
    return `${REF_PREFIX}${base64url(`${kind}:${id}:${hash12(text)}`)}`;
}

/**
 * 拆一个 ref。形状不对返回 `undefined`（调用方回 `BAD_REF`，不抛）。
 * @returns {{kind: string, id: string, hash: string}|undefined}
 */
export function parseRef(ref) {
    const value = String(ref ?? '');
    if (!value.startsWith(REF_PREFIX))
        return undefined;
    let decoded;
    try {
        decoded = Buffer.from(value.slice(REF_PREFIX.length), 'base64url').toString('utf8');
    }
    catch {
        return undefined;
    }
    const parts = decoded.split(':');
    if (parts.length < 3)
        return undefined;
    const hash = parts.pop();
    const kind = parts.shift();
    const id = parts.join(':');
    if (!KINDS.has(kind) || !id || !/^[0-9a-f]{12}$/.test(hash))
        return undefined;
    return { kind, id, hash };
}

/** 正文还是不是当时那一份。 */
export function verifyText(ref, text) {
    const parsed = parseRef(ref);
    if (!parsed)
        return false;
    return hash12(text) === parsed.hash;
}

/** 本地日加减（`YYYY-MM-DD`）。 */
export function shiftDay(day, offset) {
    const base = Date.parse(`${day}T00:00:00Z`);
    if (!Number.isFinite(base))
        return undefined;
    return new Date(base + offset * 86400000).toISOString().slice(0, 10);
}

/**
 * 把 `from`/`to` 规整成一段合法的日期区间。
 *
 * 默认最近 90 天；`from > to` → `BAD_RANGE`（不猜她想干什么）。
 * @returns {{ok: true, from: string, to: string} | {ok: false, error: string}}
 */
export function normalizeRange({ from, to, today, days = DEFAULT_DAYS } = {}) {
    const end = /^\d{4}-\d{2}-\d{2}$/.test(String(to ?? '')) ? String(to) : today;
    const start = /^\d{4}-\d{2}-\d{2}$/.test(String(from ?? '')) ? String(from) : shiftDay(end, -(days - 1));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(end ?? '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(start ?? '')))
        return { ok: false, error: 'BAD_RANGE' };
    if (start > end)
        return { ok: false, error: 'BAD_RANGE' };
    return { ok: true, from: start, to: end };
}

/** 区间里每一天（含端点），最多 `max` 天，防止有人传 1970 把磁盘读穿。 */
export function daysBetween(from, to, max = 400) {
    const out = [];
    let day = from;
    while (day <= to && out.length < max) {
        out.push(day);
        day = shiftDay(day, 1);
    }
    return out;
}

function readJsonlSafe(file) {
    if (!existsSync(file))
        return [];
    const out = [];
    for (const line of readFileSync(file, 'utf8').split('\n')) {
        const raw = line.trim();
        if (!raw)
            continue;
        try {
            out.push(JSON.parse(raw));
        }
        catch { /* 坏行跳过 */ }
    }
    return out;
}

function readTextSafe(file) {
    try {
        return readFileSync(file, 'utf8');
    }
    catch {
        return undefined;
    }
}

/** 大小写无关的命中判断；空 query 表示「按时间列最近」。 */
function matches(text, query) {
    if (!query)
        return true;
    return String(text ?? '').toLowerCase().includes(query.toLowerCase());
}

/** 截一段围绕关键词的片段，别把整篇日记灌进上下文。 */
export function snippet(text, query, size = SNIPPET_CHARS) {
    const value = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (value.length <= size)
        return value;
    if (!query)
        return value.slice(0, size);
    const at = value.toLowerCase().indexOf(String(query).toLowerCase());
    if (at < 0)
        return value.slice(0, size);
    const start = Math.max(0, at - Math.floor(size / 3));
    return `${start > 0 ? '…' : ''}${value.slice(start, start + size)}…`;
}

/**
 * 一条抄本记录的稳定 id（ref 的一半）。
 *
 * **必须是唯一实现**：`searchTranscript`、`readByRef`、编年史取 ref 三处都要用它，
 * 三处各写一遍必然有一处对不上（对不上的表现是「ref 读不回来」，而那时候
 * 编年史整条会被丢弃——看起来像模型编的，其实是代码不一致）。
 */
export function chatIdOf(record) {
    const text = String(record?.text ?? '');
    const session = String(record?.session ?? '');
    return record?.seq !== undefined && record?.seq !== null
        ? `${session}:${record.seq}`
        : `${session}:${hash12(text).slice(0, 8)}`;
}

/**
 * 在抄本里找（`kind: 'chat'`）。
 *
 * 每条记录一条命中：`id` 用 `session:seq`（和 T28 的去重键同一套），
 * 没有 seq 的（用户侧）用 `session:hash8`，保证 ref 稳定。
 */
export function searchTranscript({ root, world, agent, from, to, query, limit = 10 }) {
    const hits = [];
    for (const day of daysBetween(from, to)) {
        const file = transcriptFile(root, world, agent, day);
        for (const record of readJsonlSafe(file)) {
            const text = String(record?.text ?? '');
            if (!text || !matches(text, query))
                continue;
            hits.push({
                ref: makeRef({ kind: 'chat', id: chatIdOf(record), text }),
                kind: 'chat',
                at: record.at,
                day,
                who: record.role === 'user' ? '你' : '她',
                snippet: snippet(text, query),
            });
        }
    }
    return hits.slice(-limit).reverse();
}

/** 在日记里找（`kind: 'diary'`）：一天一条命中，`id` 就是那天。 */
export function searchDiary({ root, world, agent, from, to, query, limit = 10 }) {
    const hits = [];
    for (const day of daysBetween(from, to)) {
        const file = diaryFile(root, world, agent, day);
        const text = readTextSafe(file);
        if (!text || !matches(text, query))
            continue;
        hits.push({
            ref: makeRef({ kind: 'diary', id: day, text }),
            kind: 'diary',
            at: `${day}T23:59:00.000Z`,
            day,
            who: '日记',
            snippet: snippet(text, query),
        });
    }
    return hits.slice(-limit).reverse();
}

/** 在说说里找（`kind: 'space'`）：一条说说一个命中。 */
export function searchSpace({ root, world, agent, from, to, query, limit = 10 }) {
    const posts = readJsonlSafe(postsFile(root, world, agent));
    const hits = [];
    for (const post of posts) {
        const text = String(post?.text ?? '');
        if (!text || !matches(text, query))
            continue;
        const at = String(post.createdAt ?? post.at ?? '');
        const day = at.slice(0, 10);
        if (day && (day < from || day > to))
            continue;
        const id = String(post.id ?? hash12(text).slice(0, 8));
        hits.push({
            ref: makeRef({ kind: 'space', id, text }),
            kind: 'space',
            at,
            day,
            who: '说说',
            snippet: snippet(text, query),
        });
    }
    return hits.slice(-limit).reverse();
}

/** 按 kind 分派。 */
export function search({ kind = 'chat', ...rest }) {
    const target = KINDS.has(kind) ? kind : 'chat';
    if (target === 'diary')
        return searchDiary(rest);
    if (target === 'space')
        return searchSpace(rest);
    return searchTranscript(rest);
}

/**
 * 按 ref 回读原文。
 *
 * @returns {{ok: true, kind, id, text, at?} | {ok: false, error: 'BAD_REF'|'NOT_FOUND'|'sourceChanged'}}
 */
export function readByRef({ root, world, agent, ref }) {
    const parsed = parseRef(ref);
    if (!parsed)
        return { ok: false, error: 'BAD_REF' };
    if (parsed.kind === 'diary') {
        // 日记是「某个人的日记」：给了 agent 就只读那个人，没给就全世界找
        for (const id of agent ? [agent] : listAgentsOf(root, world)) {
            const text = readTextSafe(diaryFile(root, world, id, parsed.id));
            if (text === undefined)
                continue;
            if (!verifyText(ref, text))
                return { ok: false, error: 'sourceChanged' };
            return { ok: true, kind: 'diary', id: parsed.id, agent: id, text, at: `${parsed.id}T23:59:00.000Z` };
        }
        return { ok: false, error: 'NOT_FOUND' };
    }
    if (parsed.kind === 'space') {
        for (const id of agent ? [agent] : listAgentsOf(root, world)) {
            const post = readJsonlSafe(postsFile(root, world, id))
                .find((item) => String(item?.id ?? hash12(String(item?.text ?? '')).slice(0, 8)) === parsed.id);
            if (!post)
                continue;
            const text = String(post.text ?? '');
            if (!verifyText(ref, text))
                return { ok: false, error: 'sourceChanged' };
            return { ok: true, kind: 'space', id: parsed.id, agent: id, text, at: post.createdAt ?? post.at };
        }
        return { ok: false, error: 'NOT_FOUND' };
    }
    /**
     * chat：`session:seq` 或 `session:hash8`，按天扫。
     *
     * **没给 agent 就扫所有居民**：编年史的证据跨角色（一条「鲸鲸 ↔ probeagent」的
     * 条目会同时引用两个人的话），而 ref 里只有 session 前缀、没有 agent。
     * session 是唯一的，所以扫全部也不会串。
     */
    for (const id of agent ? [agent] : listAgentsOf(root, world)) {
        for (let back = 0; back < 400; back += 1) {
            const current = shiftDay(new Date().toISOString().slice(0, 10), -back);
            for (const record of readJsonlSafe(transcriptFile(root, world, id, current))) {
                if (chatIdOf(record) !== parsed.id)
                    continue;
                const text = String(record?.text ?? '');
                if (!verifyText(ref, text))
                    return { ok: false, error: 'sourceChanged' };
                return { ok: true, kind: 'chat', id: parsed.id, agent: id, text, at: record.at };
            }
        }
    }
    return { ok: false, error: 'NOT_FOUND' };
}

/** 这个世界里所有居民家目录名（给「全世界找」用）。 */
function listAgentsOf(root, world) {
    try {
        return readdirSync(homesDirOf(root, world), { withFileTypes: true })
            .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
            .map((entry) => entry.name)
            .filter((name) => /^[\w.-]+$/.test(name))
            .sort();
    }
    catch {
        return [];
    }
}
