/**
 * 回收站（`<root>/trash/`）保留策略（T68，D-89）。
 *
 * 删角色的家目录会先移进 trash 而不是硬删，方便人工找回。但 trash 只进不出
 * 会一直涨（2026-12-18 VM 上已经 22 条），所以这里按两条规则收：
 *   - 超期：修改时间早于 `keepDays` 天前 → 删；
 *   - 超量：按修改时间从新到旧排，只留最近 `keepCount` 条，其余 → 删。
 *
 * 纯函数，不碰文件系统：index.js 读目录、拿 mtime、执行 rmSync。
 * 0 表示关掉这一维（keepDays:0 不按天删；keepCount:0 不按条数删）。
 */

export const DEFAULT_TRASH_KEEP_DAYS = 30;
export const DEFAULT_TRASH_KEEP_COUNT = 50;

/** 把配置值归一成非负整数；非法值（负数/NaN/字符串）回落到默认值。 */
export function trashRetentionValue(value, fallback) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
        return fallback;
    return Math.floor(value);
}

/** 从 settings（loadSettings 的结果）里取归一后的保留策略。 */
export function trashRetention(settings = {}) {
    return {
        keepDays: trashRetentionValue(settings?.trashKeepDays, DEFAULT_TRASH_KEEP_DAYS),
        keepCount: trashRetentionValue(settings?.trashKeepCount, DEFAULT_TRASH_KEEP_COUNT),
    };
}

/**
 * 算出这次要删哪些回收站条目。
 *
 * @param {Array<{name:string, mtimeMs:number}>} entries 回收站下的直接子项
 * @param {{keepDays?:number, keepCount?:number, now?:number}} options
 * @returns {{remove:string[], keep:string[], expired:string[], excess:string[]}}
 *   remove 按「先超期、再超量」排列；同名条目不重复。
 */
export function planTrashPrune(entries, { keepDays = DEFAULT_TRASH_KEEP_DAYS, keepCount = DEFAULT_TRASH_KEEP_COUNT, now = Date.now() } = {}) {
    const days = trashRetentionValue(keepDays, DEFAULT_TRASH_KEEP_DAYS);
    const count = trashRetentionValue(keepCount, DEFAULT_TRASH_KEEP_COUNT);
    const list = (Array.isArray(entries) ? entries : [])
        .filter((entry) => entry && typeof entry.name === 'string' && entry.name && entry.name !== '.' && entry.name !== '..');
    const cutoff = now - days * 86_400_000;
    const expired = [];
    const rest = [];
    for (const entry of list) {
        const at = typeof entry.mtimeMs === 'number' && Number.isFinite(entry.mtimeMs) ? entry.mtimeMs : undefined;
        // 读不出时间的条目不当超期处理，只在超量排序里当作最新（最不容易误删）。
        if (days > 0 && at !== undefined && at < cutoff)
            expired.push(entry);
        else
            rest.push({ ...entry, mtimeMs: at ?? now });
    }
    expired.sort((a, b) => (a.mtimeMs ?? now) - (b.mtimeMs ?? now) || String(a.name).localeCompare(String(b.name)));
    rest.sort((a, b) => b.mtimeMs - a.mtimeMs || String(a.name).localeCompare(String(b.name)));
    const kept = count > 0 ? rest.slice(0, count) : rest;
    const excess = count > 0 ? rest.slice(count) : [];
    const expiredNames = expired.map((entry) => entry.name);
    const excessNames = excess.map((entry) => entry.name);
    return {
        remove: [...expiredNames, ...excessNames],
        keep: kept.map((entry) => entry.name),
        expired: expiredNames,
        excess: excessNames,
    };
}
