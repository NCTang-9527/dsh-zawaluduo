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
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// T11.5：路径从 layout 拿，不在这里拼（data/roster、data/deadletter 这些曾散在各处）
import {
    dataDir, deadLetterFile as layoutDeadLetterFile, legacySlotsFile as layoutLegacySlotsFile,
    rosterArchiveFile as layoutRosterArchiveFile, rosterDir as layoutRosterDir, rosterFile as layoutRosterFile,
} from './layout.mjs';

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
    return layoutRosterFile(root, world, day);
}

function emptyRoster(day) {
    return { schemaVersion: 1, day, beats: {} };
}

/**
 * 读一天的名册；没有就返回一张空名册（不落盘）。
 *
 * **归档对读的人是透明的**：热文件不在就去看归档里那份。所以归档之后
 * 控制台翻 40 天前的名册照样翻得到，只是它不再占着热目录。
 * 这样「归档」才敢做成自动的——如果归档会让历史读不到，那就不是归档是删除。
 */
export function loadRoster(root, world, day) {
    const raw = readJson(rosterFile(root, world, day)) ?? readJson(rosterArchiveFile(root, world, day));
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
    const raw = readJson(layoutLegacySlotsFile(root));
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
        // lint-layout-ignore: 下面是记录里的**出处**标记，不是路径
    entries[agent] = { status: 'ran', attempts: 1, migratedFrom: 'slots.json' };
    // lint-layout-ignore: 同上，出处标记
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

/**
 * 其中「行动钟」跑过几拍（slot / manual，**不含日结**）。
 *
 * 为什么要和 `countRanBeats` 分开：日结钟也进名册（T2.2 要求每钟留痕），
 * 但房租买的是「今天白天在不在」，多写一次日记不该多收钱。
 * 引擎那边（`gateway/world.mjs` 的 `countRanBeatsOf`）按同一个口径算房租。
 *
 * 视图里两个数都给，控制台就能显示「今天跑了 2 拍（其中行动 1 拍）」，
 * 不会出现「名册说 2、房租按 1 收」这种看不懂的账。
 */
export function countActionBeats(beats) {
    const list = Array.isArray(beats)
        ? beats
        : Object.values((beats && beats.beats) ?? {});
    let ran = 0;
    for (const beat of list) {
        if (!beat || (beat.kind !== 'slot' && beat.kind !== 'manual'))
            continue;
        if (Object.values(beat.entries ?? {}).some((entry) => entry && entry.status === 'ran'))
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
    const dir = layoutRosterDir(root, world);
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

// ---------- 死信 ----------

/**
 * 死信：补跑用尽还是没跑成的，单独记一份。
 *
 * 为什么不能只留在名册里：名册是**按天**的，删旧日子、或者每天收一次，
 * 死信就跟着没了；而「这个人这一拍到底为什么没跑成」往往要隔几天才查。
 * 死信按世界一份 JSONL 追加，不轮转、不压缩——量很小（一天最多几次），
 * 但每一条都值得留着。
 */
export function deadLetterFile(root, world) {
    return layoutDeadLetterFile(root, world);
}

export function fileDeadLetter(root, world, record) {
    const file = deadLetterFile(root, world);
    mkdirSync(dirname(file), { recursive: true });
    const line = `${JSON.stringify({ at: new Date().toISOString(), ...record })}\n`;
    // 追加是原子的（单次 write 小于 4KB 不会撕裂），但末行可能没换行——先补
    let prefix = '';
    try {
        const existing = readFileSync(file, 'utf8');
        if (existing && !existing.endsWith('\n'))
            prefix = '\n';
    }
    catch { /* 文件还不存在 */ }
    appendFileSync(file, prefix + line, 'utf8');
    return record;
}

export function loadDeadLetters(root, world) {
    const file = deadLetterFile(root, world);
    try {
        const text = stripBom(readFileSync(file, 'utf8'));
        const out = [];
        for (const line of text.split('\n')) {
            const raw = line.trim();
            if (!raw)
                continue;
            try {
                out.push(JSON.parse(raw));
            }
            catch { /* 坏行忽略 */ }
        }
        return out;
    }
    catch {
        return [];
    }
}

// ---------- 归档 ----------

/**
 * 名册留多少天「热的」。
 *
 * 30 天是照着所有读名册的人的口径定的，都比这个大：
 *   - 房租/基线只数当天（`countRanBeatsOf`）；
 *   - 控制台的「最近」列表 14 天；
 *   - T3 的「上一次醒着」兜底 14 天。
 * 所以 30 天之内一定没有被归档的文件还在被人读。
 */
export const DEFAULT_ROSTER_KEEP_DAYS = 30;

/** `YYYY-MM-DD` → 规范化的同一天；不是真日期就空串。 */
function toIsoDay(day) {
    const at = Date.parse(`${day}T00:00:00Z`);
    if (!Number.isFinite(at))
        return '';
    return new Date(at).toISOString().slice(0, 10);
}

function dayDistance(from, to) {
    const a = Date.parse(`${from}T00:00:00Z`);
    const b = Date.parse(`${to}T00:00:00Z`);
    if (!Number.isFinite(a) || !Number.isFinite(b))
        return undefined;
    return Math.floor((b - a) / 86400000);
}

/**
 * 哪些名册该归档（纯函数，好测）。
 *
 * 规矩三条：
 *   1. 只看合法的 `YYYY-MM-DD`，别的名字不碰（可能有人往里放东西）；
 *   2. 未来日期不归档——时钟被调过错的时候，别把「今天」挪走；
 *   3. 超过 keepDays 才归档，正好第 keepDays 天的留着。
 *
 * @returns {{ keep: string[], archive: string[] }}
 */
export function rosterArchivePlan({ days, today, keepDays = DEFAULT_ROSTER_KEEP_DAYS } = {}) {
    const keep = [];
    const archive = [];
    const limit = Number.isFinite(keepDays) && keepDays >= 0 ? keepDays : DEFAULT_ROSTER_KEEP_DAYS;
    for (const day of Array.isArray(days) ? days : []) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day ?? '')))
            continue;
        // 光看格式不够：`2026-13-99` 也合正则，但 Date.parse 出来是 NaN。
        // 要求「回写一遍还是它自己」，才算真日期。
        if (toIsoDay(day) !== day)
            continue;
        const distance = dayDistance(day, today);
        if (distance === undefined || distance <= limit)
            keep.push(day);
        else
            archive.push(day);
    }
    keep.sort();
    archive.sort();
    return { keep, archive };
}

/** 归档后的位置：按年月分桶，方便一眼看出是哪个月的。 */
export function rosterArchiveFile(root, world, day) {
    return layoutRosterArchiveFile(root, world, day);
}

/**
 * 把过期的名册挪到 `data/roster-archive/<world>/<YYYY-MM>/<day>.json`。
 *
 * 为什么是「挪」不是「删」：名册回答的是「那天为什么她没吃上饭」，
 * 这个问题可以隔一个月才问。删了就永远答不出来，挪走只是不再让它出现在热路径上。
 *
 * 幂等：跑第二次没有可挪的文件，返回空数组。目标已存在时先删再挪，
 * 因为 Windows 上 rename 到已存在的文件不一定成功。
 *
 * @returns {{ moved: Array<{world: string, day: string, to: string}>, errors: string[] }}
 */
export function archiveOldRosters({ root, keepDays = DEFAULT_ROSTER_KEEP_DAYS, now = new Date() } = {}) {
    const moved = [];
    const errors = [];
    if (!root)
        return { moved, errors };
    let worlds = [];
    const base = dataDir(root);
    try {
        // lint-layout-ignore: 这里是在枚举 `data/` 下**已存在**的世界子目录，先 readdir 再逐个走 layoutRosterDir
        worlds = readdirSync(join(base, 'roster'), { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name);
    }
    catch {
        return { moved, errors };
    }
    // 今天按 UTC 算：名册文件名本来就来自 localDay()，两边时区不一致最多差一天，
    // 而 keepDays 是 30，差一天不影响结论。
    const today = now.toISOString().slice(0, 10);
    for (const world of worlds) {
        let names = [];
        try {
            names = readdirSync(layoutRosterDir(root, world));
        }
        catch {
            continue;
        }
        const days = names.filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name)).map((name) => name.slice(0, -5));
        const { archive } = rosterArchivePlan({ days, today, keepDays });
        for (const day of archive) {
            const from = layoutRosterFile(root, world, day);
            const to = rosterArchiveFile(root, world, day);
            try {
                mkdirSync(dirname(to), { recursive: true });
                if (existsSync(to))
                    rmSync(to);
                renameSync(from, to);
                moved.push({ world, day, to });
            }
            catch (error) {
                errors.push(`${world}/${day}: ${String(error && error.message || error)}`);
            }
        }
    }
    return { moved, errors };
}

/**
 * 组装 `/roster` 的响应。
 *
 * 为什么抽出来：这段以前直接写在 `plugin/index.js` 的路由里，而那个文件只导出 `apply`，
 * 需要 DSH 的 `webServer` 才能跑——等于完全没有断言。P0 的教训是「HTTP 层漏传参数，
 * 单测全绿、对外形同虚设」，所以凡是能纯函数化的视图组装都放这儿。
 *
 * @param {object} input
 * @param {string} input.root        世界根
 * @param {string} input.day         YYYY-MM-DD
 * @param {string[]} input.worlds    要查的世界
 * @param {object} [input.legacy]    旧 slots.json 内容
 * @param {number} [input.plannedBeats] 计划钟数
 * @param {number} [input.recentLimit] 历史天数
 * @param {number} [input.now]         T51：算「最近 24h 死信」的毫秒时间戳（测试注入；默认 Date.now()）
 */
export function buildRosterView({ root, day, worlds, legacy, plannedBeats, recentLimit = 14, now = Date.now() }) {
    const legacyAll = legacy && typeof legacy === 'object' ? legacy : {};
    const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    const recentCutoff = nowMs - 24 * 60 * 60 * 1000;
    const out = {};
    for (const world of worlds ?? []) {
        const roster = loadRoster(root, world, day);
        const beats = listBeats(roster);
        const allDead = loadDeadLetters(root, world);
        out[world] = {
            day,
            // 当天有记录的拍；没有就是 null——「没跑过」和「跑了但没记」要能分开
            beats: beats.length ? beats : null,
            // 旧账里这一天的拍（名册没有的那部分），只作对照，不回写
            legacyBeats: Object.keys(legacyAll)
                .filter((key) => key.startsWith(`${day}@`) && !roster.beats[key])
                .sort()
                .map((key) => ({ slotKey: key, agents: Array.isArray(legacyAll[key]) ? legacyAll[key] : [] })),
            ranBeats: countRanBeats(roster),
            // 其中行动钟（房租按这个算，不含日结）
            actionBeats: countActionBeats(beats),
            plannedBeats: Number.isFinite(plannedBeats) ? plannedBeats : 0,
            recentDays: recentRosterDays(root, world, recentLimit),
            // 死信跨天存在，这里按 day 过滤出当天的
            deadLetters: allDead.filter((item) => item && item.day === day),
            // T51：控制台「运行」死信面板要看最近 24h 列表与累计条数；老的 deadLetters 保持「当天」口径不变。
            deadLettersRecent: allDead.filter((item) => {
                const at = Date.parse(item && item.at ? item.at : '');
                return Number.isFinite(at) && at >= recentCutoff && at <= nowMs;
            }),
            deadLettersTotal: allDead.length,
        };
    }
    return { day, worlds: out };
}
