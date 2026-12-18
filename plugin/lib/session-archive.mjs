/**
 * 会话卫生的**选择**部分（T08 / D-46）。
 *
 * 为什么单独一个文件：归档是「移出列表、可恢复、不删」，但选错了会归档掉
 * 正在用的会话（甚至主人正在聊的那条）。所以「哪些能归档」必须是纯函数，
 * 能用假会话列表把边界全测一遍；真正调用 `archiveSession` 的那一半留在插件里。
 */

export const DEFAULT_ARCHIVE_KEEP_DAYS = 30;
export const DEFAULT_ARCHIVE_LIMIT = 50;

/**
 * 挑出可以归档的会话。
 *
 * 四条硬规则：
 *   1. 只碰 `homes/<id>/workspace` 下的会话——宿主的普通聊天一条都不能动；
 *   2. 排除当前会话与 `previousSessionId`（留一个前身，方便「她昨天怎么还记得」）；
 *   3. 只归档「最后活动」超过 `keepDays` 天的；
 *   4. 每次最多 `limit` 条，最老的先走（存量几百条时分几天清完，不阻塞启动）。
 *
 * @param {object} input
 * @param {Array} input.sessions   `sessionController.list()` 的结果
 * @param {(cwd: string) => ({world: string, agent: string}|undefined)} input.homeOf
 * @param {number} [input.keepDays]
 * @param {number} [input.now]
 * @param {number} [input.limit]
 * @param {Set<string>} [input.exclude] 当前/上一个会话 id
 * @returns {Array<{id: string, world: string, agent: string, lastActivityAt: number}>}
 */
export function selectArchivable({ sessions, homeOf, keepDays = DEFAULT_ARCHIVE_KEEP_DAYS, now = Date.now(), limit = DEFAULT_ARCHIVE_LIMIT, exclude = new Set() } = {}) {
    const cutoff = now - keepDays * 86_400_000;
    const picked = [];
    for (const session of sessions ?? []) {
        if (!session)
            continue;
        const id = session.id ?? session.sessionId;
        // DSH 0.3.0 的 Session 摘要把 cwd 扁平化（session.cwd）；旧版在 session.header.cwd。
        const cwd = session.cwd ?? (session.header && session.header.cwd);
        if (!id || !cwd)
            continue;
        if (exclude.has(id))
            continue;
        const home = homeOf ? homeOf(cwd) : undefined;
        if (!home || !home.world || !home.agent)
            continue;
        // DSH 0.3.0 的 updatedAt 是 epoch 毫秒数字；旧版是 ISO 字符串。
        const rawAt = session.updatedAt ?? session.header?.updatedAt;
        const at = typeof rawAt === 'number' ? rawAt : Date.parse(rawAt ?? '');
        // 读不出最后活动时间的一律不动：宁可少归档，也不要归档正在用的
        if (!Number.isFinite(at) || at >= cutoff)
            continue;
        picked.push({ id, world: home.world, agent: home.agent, lastActivityAt: at });
    }
    picked.sort((a, b) => a.lastActivityAt - b.lastActivityAt);
    const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : DEFAULT_ARCHIVE_LIMIT;
    return picked.slice(0, cap);
}

/** 归档报告的文件名：按月一个，方便「上个月清了哪些」。 */
export function archiveReportName(now = Date.now()) {
    const date = new Date(now);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    return `${date.getFullYear()}-${month}.json`;
}
