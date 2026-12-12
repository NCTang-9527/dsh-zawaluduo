/**
 * 抄本（T28 / D-58）：`homes/<id>/transcript/<day>.jsonl`。
 *
 * 为什么要有它：会话每天轮换（T3.6），轮换之后她对新会话只剩人设和几行事实摘要——
 * 「昨天你跟我说过什么」这件事在系统里**根本不存在**。记忆块（T29）、检索（T30）、
 * 编年史（T33）三样东西都从这一份原料长出来，所以它必须先在。
 *
 * 四条口径，都是为了「可回读、可复算」：
 *   1. **只收 text 块**：`reasoning`、工具参数、subagent 输出一律不收（那是过程，不是话）；
 *   2. **只收居民家会话**：`cwd` 必须 realpath 在 `homes/<id>/` 下（用现成的 `layout.isHomePath`）；
 *   3. **去重键唯一**：助手侧 `session:seq`，用户侧 `session:role:hash8(text)`；
 *   4. **单条 32 KB 封顶**：超了截断并标 `truncated`，坏行跳过。
 *
 * 不做的事：不调 `workspaceRegistry.archiveSession`（那是会话卫生，D-20/D-46）、
 * 不压缩、不改写历史行。
 */
import { createHash } from 'node:crypto';

/** 单条正文上限（字节）。超过就截断并标 `truncated`。 */
export const MAX_TEXT_BYTES = 32 * 1024;

/** 内存里的去重索引：`file → Set<key>`。启动只扫当天文件（T28 口径）。 */
const seenByFile = new Map();

function hash8(text) {
    return createHash('sha1').update(String(text)).digest('hex').slice(0, 8);
}

/**
 * 从消息的 `content` 里只取文字。
 *
 * `content` 可能是字符串，也可能是块数组（`{type:'text', text}` / `{type:'reasoning'}` /
 * 工具调用块）。这里只认文字块，其余跳过——**收进来就再也删不掉了**，宁可少收。
 */
export function textOfContent(content) {
    if (typeof content === 'string')
        return content;
    if (!Array.isArray(content))
        return '';
    const parts = [];
    for (const block of content) {
        if (!block)
            continue;
        if (typeof block === 'string') {
            parts.push(block);
            continue;
        }
        if (block.type === 'text' && typeof block.text === 'string')
            parts.push(block.text);
    }
    return parts.join('\n').trim();
}

/** 字节数（UTF-8）。截断按字节算，别按字符——中文一个字三字节，按字符算会超。 */
function byteLength(text) {
    return Buffer.byteLength(String(text), 'utf8');
}

/** 按字节截断，且不切断多字节字符。 */
export function truncateBytes(text, max = MAX_TEXT_BYTES) {
    const value = String(text ?? '');
    if (byteLength(value) <= max)
        return { text: value, truncated: false };
    const buffer = Buffer.from(value, 'utf8').subarray(0, max);
    // 去掉尾部可能被切断的半个字符
    let cut = buffer.toString('utf8');
    if (cut.includes('\uFFFD'))
        cut = cut.slice(0, cut.indexOf('\uFFFD'));
    return { text: cut, truncated: true };
}

/** 一条记录的去重键。 */
export function recordKey(record) {
    if (!record)
        return '';
    if (record.role === 'assistant' && record.seq !== undefined && record.seq !== null)
        return `${record.session}:${record.seq}`;
    return `${record.session}:${record.role}:${hash8(record.text ?? '')}`;
}

/**
 * 造一条记录。
 *
 * @param {{role: 'user'|'assistant', text: string, session?: string, seq?: number, turn?: number, via?: string, at?: string}} input
 */
export function makeRecord(input) {
    const raw = String(input.text ?? '').trim();
    if (!raw)
        return undefined;
    const { text, truncated } = truncateBytes(raw);
    return {
        at: input.at ?? new Date().toISOString(),
        seq: input.seq,
        role: input.role,
        text,
        /**
         * **完整 session id，不截断。**
         *
         * 第一版写成 `slice(0, 8)`，而 DSH 的 session id 形如 `session-<uuid>`——
         * 前 8 位恒等于 `session-`，于是所有会话在抄本里长得一模一样：
         * 去重键 `session:seq` 会跨会话撞车（两条不同的消息被当成重复丢掉），
         * ref 也会指错人。2026-12-13 在 VM 上抓到（`"session":"session-"`）。
         */
        session: String(input.session ?? ''),
        turn: input.turn,
        via: input.via ?? 'unknown',
        truncated,
    };
}

/** 读当天文件里的去重键（只读一次，之后靠内存）。 */
function keysOfFile(file, existing) {
    const known = seenByFile.get(file);
    if (known)
        return known;
    const set = new Set();
    for (const record of existing ?? []) {
        const key = recordKey(record);
        if (key)
            set.add(key);
    }
    seenByFile.set(file, set);
    return set;
}

/** 测试用：清掉内存去重索引（模拟「进程重启」）。 */
export function resetTranscriptCache() {
    seenByFile.clear();
}

/**
 * 追加一批记录（调用方负责读旧文件）。
 *
 * @param {string} file  `<home>/transcript/<day>.jsonl`
 * @param {Array<object>} records  已经 `makeRecord` 过的
 * @param {Array<object>} existing 盘上已有的记录
 * @param {(file: string, records: Array<object>) => void} write 实际写盘（注入，便于单测）
 * @returns {{written: number, skipped: number, records: Array<object>}}
 */
export function appendTranscript(file, records, existing, write) {
    const seen = keysOfFile(file, existing);
    const fresh = [];
    let skipped = 0;
    for (const record of records ?? []) {
        if (!record)
            continue;
        const key = recordKey(record);
        if (!key || seen.has(key)) {
            skipped += 1;
            continue;
        }
        seen.add(key);
        fresh.push(record);
    }
    if (fresh.length && typeof write === 'function')
        write(file, fresh);
    return { written: fresh.length, skipped, records: fresh };
}

/**
 * 把抄本按「轮」分组（T29 用）。
 *
 * 一轮 = **一个用户发言 + 其后到下一个用户发言的全部助手发言**（D-21）。
 * 没有用户发言开头的助手行（比如日结写的日记）不算一轮，直接丢——
 * 记忆块要的是「我们之间说过的话」，不是「她自言自语过什么」。
 */
export function groupTurns(records) {
    const turns = [];
    let current;
    for (const record of records ?? []) {
        if (!record)
            continue;
        if (record.role === 'user') {
            current = { at: record.at, messages: [record] };
            turns.push(current);
            continue;
        }
        if (!current)
            continue;
        current.messages.push(record);
    }
    return turns;
}

/** 一轮里说了什么（拼成一行给人看，`你：… / 她：…`）。 */
export function renderTurn(turn) {
    const lines = [];
    for (const message of turn?.messages ?? []) {
        const who = message.role === 'user' ? '你' : '她';
        lines.push(`${who}：${String(message.text ?? '').replace(/\s+/g, ' ').slice(0, 200)}`);
    }
    return lines.join('\n');
}

/**
 * 该删哪几天的抄本（T31：`keepDays` 到期清理）。
 *
 * **只回答「删哪些」，不删文件**：这样清理逻辑可以单测，而真正 `rm` 的地方只有一处。
 * 边界：`keepDays` 当天的文件不删（`day < 今天 - keepDays`），坏日期名一律跳过
 * （宁可留着，也不要因为一个奇怪的文件名删错东西）。
 *
 * @param {string[]} days      目录里已有的 `<day>.jsonl`
 * @param {{today: string, keepDays: number}} options
 * @returns {string[]} 要删的日子（升序）
 */
export function expiredDays(days, { today, keepDays } = {}) {
    const dayRe = /^\d{4}-\d{2}-\d{2}$/;
    if (!dayRe.test(String(today ?? '')))
        return [];
    const keep = Math.max(1, Math.round(Number(keepDays) || 180));
    const base = Date.parse(`${today}T00:00:00Z`);
    if (!Number.isFinite(base))
        return [];
    const cutoff = new Date(base - keep * 86400000).toISOString().slice(0, 10);
    return (Array.isArray(days) ? days : [])
        .filter((day) => dayRe.test(String(day)) && String(day) < cutoff)
        .sort();
}
