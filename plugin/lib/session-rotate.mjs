/**
 * 会话轮换（T3.6）：日结之后给她换一个新会话。
 *
 * 为什么要有这个：现在她的上下文只靠 preset 里的 compaction 管——
 * 那是「快满了才压」，压完还是同一个会话，日子一长，几十天的聊天全在里面。
 * 轮换是另一条路：**每天日结之后换一个干净会话**，跨天记忆交给检查点和日记。
 *
 * 为什么必须在**日结跑成之后**才换：日结那一轮她要把日记写完。
 * 如果那一轮失败了（没写日记），换会话等于把她这一天最后的机会也抹掉——
 * 第二天早上她既不记得、也没有日记可读。所以 `summaryOk` 是硬条件。
 */

/**
 * 该不该换会话。
 *
 * @param {object} input
 * @param {boolean} [input.enabled]    世界设置 `rotateSession`（默认开）
 * @param {boolean} input.summaryOk    这次日结那一轮跑成了吗
 * @param {boolean} [input.activated]  她住进来了吗（没激活的居民没有会话要换）
 * @returns {boolean}
 */
export function shouldRotateSession({ enabled = true, summaryOk, activated = true } = {}) {
    if (!enabled)
        return false;
    if (!summaryOk)
        return false;
    if (!activated)
        return false;
    return true;
}

/**
 * 换会话之后 agent.json 应该长什么样。
 *
 * 几个刻意的处理：
 *   - `woke` 归 false、`wokeAt`/`wakeError` 清掉：新会话就是没醒过的，
 *     留着旧值会让控制台显示「已唤醒」而实际上没人叫过它；
 *   - 留 `previousSessionId` 和 `rotatedAt`：查「她昨天怎么还记得那件事」时，
 *     要能顺着旧会话 id 找回去；
 *   - 其它字段（名字、颜色、prefs…）原样不动。
 *
 * @returns {object} 新的 agent.json 内容
 */
export function rotatedMeta(meta, { sessionId, workspaceId, at, previousSessionId } = {}) {
    const base = meta && typeof meta === 'object' ? { ...meta } : {};
    const prev = previousSessionId ?? base.sessionId;
    if (prev)
        base.previousSessionId = prev;
    if (sessionId)
        base.sessionId = sessionId;
    if (workspaceId)
        base.workspaceId = workspaceId;
    base.woke = false;
    delete base.wokeAt;
    delete base.wakeError;
    base.rotatedAt = at ?? new Date().toISOString();
    return base;
}
