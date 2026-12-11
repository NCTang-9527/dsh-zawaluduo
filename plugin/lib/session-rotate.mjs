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
 * 该不该把「换会话」排进队列（T07 / D-45）。
 *
 * 与 `shouldRotateSession` 的区别：这里不建会话，只决定**要不要排队**。
 * 真正建会话推迟到下一次自动唤醒前——日结刚跑完就换，会把主人正在聊的会话架空。
 *
 * @param {object} input
 * @param {boolean} [input.enabled]       世界设置 `rotateSession`（默认开）
 * @param {boolean} input.summaryOk       这次日结那一轮跑成了吗
 * @param {boolean} [input.activated]     她住进来了吗
 * @param {string}  [input.rotatedAt]     上一次真正轮换的时间
 * @param {number}  [input.rotateEveryDays] 每几天换一次（默认 1）
 * @param {number}  [input.now]
 * @returns {boolean}
 */
export function shouldQueueRotation({ enabled = true, summaryOk, activated = true, rotatedAt, rotateEveryDays = 1, now = Date.now() } = {}) {
    if (!enabled || !summaryOk || !activated)
        return false;
    const days = Number.isFinite(rotateEveryDays) && rotateEveryDays > 0 ? rotateEveryDays : 1;
    const last = Date.parse(rotatedAt ?? '');
    if (!Number.isFinite(last))
        return true;
    return now - last >= days * 86_400_000;
}

/** 会话安静多久才算「没人在聊」。 */
export const ROTATION_IDLE_MS = 30 * 60_000;

/**
 * 排着的轮换现在该不该执行（T07）。
 *
 * @param {object} input
 * @param {object} [input.pending]        `agent.json.pendingRotation`
 * @param {number} [input.lastActivityAt] 该居民最近一次活动（毫秒时间戳，0 = 不知道）
 * @param {number} [input.now]
 * @param {number} [input.idleMs]         活动守卫阈值，默认 30 分钟
 * @param {boolean} [input.allowSameDay]  false = 当天排的今天不执行（日结后的兜底路径用）
 * @param {string} [input.today]          世界本地日
 * @returns {{due: boolean, reason?: string}}
 */
export function rotationDue({ pending, lastActivityAt = 0, now = Date.now(), idleMs = ROTATION_IDLE_MS, allowSameDay = true, today } = {}) {
    if (!pending)
        return { due: false, reason: 'no-pending' };
    if (!allowSameDay && today && pending.day === today)
        return { due: false, reason: 'queued-today' };
    if (lastActivityAt && now - lastActivityAt < idleMs)
        return { due: false, reason: 'recent-activity' };
    return { due: true };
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

/**
 * 日结后要不要主动压一次（T09b / D-47）。
 *
 * 轮换开着时**不压**：每天本来就是新会话，压了也是白压。
 * 轮换关掉时才看压力：超过阈值就在日结后（谷时、空闲）压一次，
 * 把本来会在白天撞阈值的那次压缩挪到夜里，总量不增。
 *
 * @param {object} input
 * @param {boolean} [input.rotateSession] 轮换开关（默认开）
 * @param {boolean} [input.enabled]       `compactAfterSummary`（默认开）
 * @param {number} [input.lastInput]      最近一步的输入 token 数
 * @param {number} [input.threshold]      触发阈值，默认 60000
 * @returns {{compact: boolean, reason?: string}}
 */
export function shouldCompactAfterSummary({ rotateSession = true, enabled = true, lastInput = 0, threshold = 60_000 } = {}) {
    if (!enabled)
        return { compact: false, reason: 'disabled' };
    if (rotateSession)
        return { compact: false, reason: 'rotation-on' };
    if (!Number.isFinite(lastInput) || lastInput <= 0)
        return { compact: false, reason: 'no-usage' };
    const limit = Number.isFinite(threshold) && threshold > 0 ? threshold : 60_000;
    if (lastInput < limit)
        return { compact: false, reason: 'below-threshold' };
    return { compact: true };
}