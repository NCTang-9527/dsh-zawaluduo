/**
 * 会话健康：中断检测与自动续接的**判断**部分（T2.9）。
 *
 * 为什么单独一个文件：`sessionStatus()` 只能告诉我们「会话当前是不是好的」，
 * 但「要不要自动重连」「重连几次就放弃」是策略，而策略必须能被测试反复验证——
 * 自动续接是**会花钱**的动作（重连后可能立刻触发一个回合），判断错了就是白烧钱。
 *
 * 08 文档定下的规矩（别推翻）：
 *   - `attachSession` 失败**不自动重试**：会话是存在的，只是没挂进工作区，
 *     下次「唤醒」或「开始世界」时自然会重挂。为它单独跑重试循环是浪费。
 *   - 真正该自动处理的只有一种：**会话本身不可用了**（`resolveAgent` 拿不到）。
 *     那时候重连是有意义的。
 *
 * 零依赖、纯函数。
 */

/** 会话的几种健康状态。 */
export const HEALTH = {
    /** 好的：有 sessionId、能 resolve、工作区对得上。 */
    OK: 'ok',
    /** 没绑定会话：压根没建过，或 agent.json 被清过。 */
    MISSING: 'missing',
    /** 绑了但解析不出来：进程重启后内存里的 agent 没了，这是最常见的中断。 */
    UNRESOLVED: 'unresolved',
    /** 工作区对不上：多指向了别处，不能自动续，否则两个角色共用上下文。 */
    WORKSPACE_MISMATCH: 'workspace-mismatch',
};

/** 把 `sessionStatus()` 的结果归一成一个状态。 */
export function healthOf(status) {
    if (!status || typeof status !== 'object')
        return HEALTH.MISSING;
    if (!status.id)
        return HEALTH.MISSING;
    if (status.valid === true)
        return HEALTH.OK;
    const reason = String(status.reason ?? '');
    if (/mismatch|workspace/i.test(reason))
        return HEALTH.WORKSPACE_MISMATCH;
    return HEALTH.UNRESOLVED;
}

/**
 * 这个状态该不该自动续接。
 *
 * 只有 `UNRESOLVED` 值得动手：那是「进程重启后 agent 不在了」，
 * 重连一次就能活。其余三种都有更合适的处理方式（见上），自动重连只会制造新问题：
 *   - MISSING：没有会话可连，得先去建；
 *   - WORKSPACE_MISMATCH：连上了就是两个角色共用一份上下文，**绝不能自动做**；
 *   - OK：本来就好的。
 */
export function shouldAutoReconnect(health, { enabled = false } = {}) {
    if (!enabled)
        return { reconnect: false, reason: 'disabled' };
    if (health === HEALTH.UNRESOLVED)
        return { reconnect: true };
    if (health === HEALTH.OK)
        return { reconnect: false, reason: 'already-ok' };
    if (health === HEALTH.WORKSPACE_MISMATCH)
        return { reconnect: false, reason: 'workspace-mismatch-needs-human' };
    return { reconnect: false, reason: 'no-session-to-reconnect' };
}

/**
 * 自动续接的默认值：**关**。
 *
 * 意外花钱比中断更难受：中断只是「今天少一轮」，自动续接如果判断失误，
 * 可能半夜连开好几轮、烧掉一整天的额度。所以让用户显式打开。
 */
export const DEFAULT_AUTO_RECONNECT = false;

/** 每天最多自动续接几次（防止「连不上→重试→再连不上」的死循环烧钱）。 */
export const DEFAULT_RECONNECT_LIMIT = 2;

/**
 * 要不要再试一次。
 *
 * @param {number} attempts   今天已经自动续接过几次
 * @param {number} [limit]    上限，默认 2
 * @returns `{ retry: boolean, reason?: string }`
 */
export function reconnectBudget(attempts, limit = DEFAULT_RECONNECT_LIMIT) {
    const cap = Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : DEFAULT_RECONNECT_LIMIT;
    const used = Number.isFinite(attempts) && attempts > 0 ? Math.floor(attempts) : 0;
    if (cap === 0)
        return { retry: false, reason: 'disabled' };
    if (used >= cap)
        return { retry: false, reason: 'limit-reached' };
    return { retry: true, remaining: cap - used };
}

/**
 * 从名册里数今天自动续接过几次。
 *
 * 复用名册而不是另建一本账：续接本质上是「一次没能按时开工的补救」，
 * 记在当天那一拍里最自然，也顺带让人在名册上看得见「今天她掉线过一次」。
 */
export function countReconnects(entries) {
    return (entries ?? []).filter((entry) => entry && entry.reconnected).length;
}

/**
 * 给名册条目补上「这次是靠续接起来的」标记。
 *
 * 纯函数：给旧条目 + 是否续接，返回新条目。
 */
export function markReconnected(entry, reconnected) {
    const base = entry && typeof entry === 'object' ? { ...entry } : {};
    if (!reconnected)
        return base;
    return { ...base, reconnected: true, reconnects: (Number(base.reconnects) || 0) + 1 };
}

/**
 * 一段时间的「中断」有多大。
 *
 * 只是给人看的：日结时告诉她「中间隔了多久」，比给一个数字更有意义。
 * 三类间隔分开表述（T3.2 会正式用，这里先给个最小版）：
 *   - 正常：一个钟点到下一个，几小时；
 *   - 停摆：跨夜、或者宿主关过机；
 *   - 被跳过：这一拍根本没跑（没会话 / 超额度）。
 */
export function describeGap(previousAt, now) {
    const before = Date.parse(previousAt ?? '');
    const after = Date.parse(now instanceof Date ? now.toISOString() : (now ?? ''));
    if (!Number.isFinite(before) || !Number.isFinite(after) || after <= before)
        return { hours: 0, kind: 'normal' };
    const hours = (after - before) / 3_600_000;
    if (hours >= 6)
        return { hours: Math.round(hours * 10) / 10, kind: 'stalled' };
    return { hours: Math.round(hours * 10) / 10, kind: 'normal' };
}
