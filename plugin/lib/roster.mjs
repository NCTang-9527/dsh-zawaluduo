/**
 * 名册：一天里每一拍谁上了、谁没上、为什么。
 *
 * 现实里的名册是用来点名的；这里的名册是用来**解释世界**的：为什么她今天没吃上饭、
 * 为什么这一拍只跑了两个人、为什么这个居民进了死信。以前这些只写在 `slots.json` 里
 * （`{"2026-12-02@08:00": ["jingjing"]}`），只能回答「跑过没有」，回答不了「为什么没跑」。
 *
 * 形状：
 *   data/roster/<world>/<day>.json
 *   {
 *     "schemaVersion": 1,
 *     "day": "2026-12-05",
 *     "beats": {
 *       "2026-12-05@08:00": {
 *         "slot": "08:00", "slotKey": "2026-12-05@08:00", "kind": "slot",
 *         "order": ["jingjing", "probeagent"],
 *         "startedAt": "…", "endedAt": "…", "closeReason": "done",
 *         "entries": {
 *           "jingjing": { "status": "ran", "attempts": 1, "ap": 7, "closeReason": "model" },
 *           "probeagent": { "status": "skipped", "reason": "not-activated" }
 *         }
 *       }
 *     }
 *   }
 *
 * 为什么按世界分目录：`runSlot` 会遍历**所有**世界，同一天同一钟点在两个世界里各有一拍，
 * 平铺成 `roster/<day>.json` 会互相覆盖。31 里写的 `roster/<day>.json` 只考虑了单世界。
 *
 * 旧数据兼容：读的时候先看名册，没有就回退到 `data/slots.json` 的扁平数组，
 * 只当作「跑过了」——不迁移、不改写，老世界的账继续能对上。
 */
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 去掉 UTF-8 BOM：PowerShell 5.1 的 Set-Content -Encoding UTF8 会写。 */
function stripBom(text) {
    return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

function readJson(file) {
    try {
        return JSON.parse(stripBom(readFileSync(file, 'utf8')));
    }
    catch {
        return undefined;
    }
}

/** 原子写：临时文件 → rename。名册会被控制台和调度器同时碰，别让谁读到半截。 */
function writeJsonAtomic(file, value) {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    renameSync(tmp, file);
}

export function rosterFile(root, world, day) {
    return join(root, 'data', 'roster', world, `${day}.json`);
}

function emptyRoster(day) {
    return { schemaVersion: 1, day, beats: {} };
}

/** 读一天的名册；没有就返回一张空名册（不落盘）。 */
export function loadRoster(root, world, day) {
    const raw = readJson(rosterFile(root, world, day));
    if (!raw || typeof raw !== 'object' || raw.day !== day)
        return emptyRoster(day);
    if (!raw.beats || typeof raw.beats !== 'object')
        raw.beats = {};
    if (!Number.isFinite(raw.schemaVersion))
        raw.schemaVersion = 1;
    return raw;
}

export function saveRoster(root, world, roster) {
    writeJsonAtomic(rosterFile(root, world, roster.day), roster);
}

/**
 * 读旧格式 `data/slots.json`，返回 `{ "<day>@<slot>": ["agent", …] }`。
 *
 * 只用于**回退读取**：名册里没有这一拍的记录时，才去看旧账。
 * 旧账只有「谁跑过」，所以回退时一律当成 `ran`。
 */
export function loadLegacySlots(root) {
    const raw = readJson(join(root, 'data', 'slots.json'));
    return raw && typeof raw === 'object' ? raw : {};
}

/** 名册里这一拍有没有记录；没有就按旧账合成一条只含「跑过」的。 */
export function beatOf(roster, slotKey, legacySlots) {
    const existing = roster.beats[slotKey];
    if (existing)
        return existing;
    const ran = legacySlots && Array.isArray(legacySlots[slotKey]) ? legacySlots[slotKey] : [];
    if (!ran.length)
        return undefined;
    const entries = {};
    for (const agent of ran)
        entries[agent] = { status: 'ran', attempts: 1, migratedFrom: 'slots.json' };
    return { slotKey, order: [...ran], entries, migratedFrom: 'slots.json' };
}

/** 这一拍已经结束了吗（有名册记录且有 endedAt）。 */
export function beatClosed(roster, slotKey) {
    const beat = roster.beats[slotKey];
    return Boolean(beat && beat.endedAt);
}

/**
 * 开一拍：写进去顺序与计划，先落盘再跑。
 *
 * 先写后跑是有意的：进程如果在第一个居民身上就被杀了，名册里至少留下「这一拍开过、
 * 排了谁」，而不是什么都没有——那才是真正查不清的状态。
 */
export function openBeat(root, world, { slotKey, slot, kind, order, startedAt }) {
    const day = slotKey.slice(0, slotKey.indexOf('@')) || slotKey;
    const roster = loadRoster(root, world, day);
    const beat = roster.beats[slotKey] ?? {};
    roster.beats[slotKey] = {
        ...beat,
        slot: slot ?? beat.slot,
        slotKey,
        kind: kind ?? beat.kind ?? 'slot',
        order: Array.isArray(order) ? order : (beat.order ?? []),
        entries: beat.entries && typeof beat.entries === 'object' ? beat.entries : {},
        startedAt: startedAt ?? beat.startedAt ?? new Date().toISOString(),
    };
    delete roster.beats[slotKey].endedAt;
    saveRoster(root, world, roster);
    return roster.beats[slotKey];
}

/** 记一个居民这一拍的结局。边跑边落盘，崩了也知道跑到哪。 */
export function recordEntry(root, world, slotKey, agent, patch) {
    const day = slotKey.slice(0, slotKey.indexOf('@')) || slotKey;
    const roster = loadRoster(root, world, day);
    const beat = roster.beats[slotKey];
    if (!beat) {
        // 名册被外力删了：补一条最小记录，别让这次结局凭空消失
        roster.beats[slotKey] = { slotKey, order: [], entries: {}, startedAt: new Date().toISOString() };
    }
    const target = roster.beats[slotKey];
    if (!target.entries || typeof target.entries !== 'object')
        target.entries = {};
    const previous = target.entries[agent] ?? {};
    target.entries[agent] = { ...previous, ...patch, at: new Date().toISOString() };
    saveRoster(root, world, roster);
    return target.entries[agent];
}

/** 收一拍。 */
export function closeBeat(root, world, slotKey, { closeReason = 'done', endedAt } = {}) {
    const day = slotKey.slice(0, slotKey.indexOf('@')) || slotKey;
    const roster = loadRoster(root, world, day);
    const beat = roster.beats[slotKey];
    if (!beat)
        return undefined;
    beat.endedAt = endedAt ?? new Date().toISOString();
    beat.closeReason = closeReason;
    saveRoster(root, world, roster);
    return beat;
}

/**
 * 从名册里数出「今天真正跑过几拍」。
 *
 * 房租按「当日钟数 ÷ 计划钟数」折算（T2.4），所以这个数必须只算**真的开了回合**的拍：
 * 一拍里全员未激活、或者全员没会话，都不算跑过——那天本来就没人吃饭。
 */
export function countRanBeats(roster) {
    let ran = 0;
    for (const beat of Object.values(roster.beats ?? {})) {
        if (!beat || !beat.entries)
            continue;
        const anyRan = Object.values(beat.entries).some((entry) => entry && entry.status === 'ran');
        if (anyRan)
            ran += 1;
    }
    return ran;
}

/** 今天有哪几拍跑过（给控制台和房租用）。 */
export function ranBeatKeys(roster) {
    const keys = [];
    for (const [key, beat] of Object.entries(roster.beats ?? {})) {
        if (!beat || !beat.entries)
            continue;
        if (Object.values(beat.entries).some((entry) => entry && entry.status === 'ran'))
            keys.push(key);
    }
    return keys.sort();
}

/** 列出某天有记录的拍，供控制台显示。 */
export function listBeats(roster) {
    return Object.values(roster.beats ?? {})
        .filter(Boolean)
        .sort((a, b) => String(a.slotKey ?? '').localeCompare(String(b.slotKey ?? '')));
}

/** 最近 N 天的名册文件名（给「运行」分区做历史列表）。 */
export function recentRosterDays(root, world, limit = 14) {
    const dir = join(root, 'data', 'roster', world);
    try {
        return readdirSync(dir)
            .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
            .map((name) => name.slice(0, -5))
            .sort()
            .reverse()
            .slice(0, limit);
    }
    catch {
        return [];
    }
}
