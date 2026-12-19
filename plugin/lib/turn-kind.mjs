/**
 * 回合类型标记（T06 / T70）：本轮是 `slot` / `summary` / `user` / `manual`。
 *
 * `agent` 包的工具 `when` 去读 `globalThis.__dshZawaluduoTurnKind` 这张 Map，
 * 按 `agent.id`（= sessionId）拿到本回合的类型，再交给 `allowsInTurn` 裁工具表。
 *
 * 以前有两个缺口：
 *   1. `runUserTurn` 调 `wakeAgent` 时没传 `kind` → `user` 回合的 `TURN_PROFILES.user` 从没生效；
 *   2. 标记写进去以后没人删 → 日结（`summary`）的窄工具表会留给下一轮其他唤醒。
 *
 * 这里把「按 id 写 / 读 / 清」收成可脱离 DSH 测的小函数；`index.js` 在真正发出
 * `followup` 前写，在 `turn/end` / `error` / `agent/disposed` 时清。
 */

export const TURN_KIND_KEY = '__dshZawaluduoTurnKind';

/** 取（或建）本进程的 Map。读不到/形状不对时返回 undefined，不抛。 */
export function turnKindMap(store = globalThis) {
    try {
        const current = store[TURN_KIND_KEY];
        if (current instanceof Map)
            return current;
        if (current === undefined) {
            const map = new Map();
            store[TURN_KIND_KEY] = map;
            return map;
        }
        // 旧版或测试夹具给了非 Map：不覆盖它，按无标记处理（放行全部工具）。
        if (current && typeof current.get === 'function' && typeof current.set === 'function' && typeof current.delete === 'function')
            return current;
        return undefined;
    }
    catch {
        return undefined;
    }
}

/**
 * 在发出 followup 之前把本回合的类型写给 sessionId / agent.id 两个键。
 * @returns {boolean} 是否至少写入了一个 id
 */
export function bindTurnKind(kind, ids = [], store = globalThis) {
    if (typeof kind !== 'string' || !kind)
        return false;
    const map = turnKindMap(store);
    if (!map)
        return false;
    let bound = false;
    for (const id of ids) {
        if (typeof id !== 'string' || !id)
            continue;
        try {
            map.set(id, kind);
            bound = true;
        }
        catch { /* 单个写不进不影响另一个 */ }
    }
    return bound;
}

/** 这一轮结束了（或唤醒没发出去）：删掉标记，绝不能留给下一轮。 */
export function clearTurnKind(ids = [], store = globalThis) {
    let map;
    try {
        map = store[TURN_KIND_KEY];
    }
    catch {
        return false;
    }
    if (!map || typeof map.delete !== 'function')
        return false;
    let cleared = false;
    for (const id of ids) {
        if (typeof id !== 'string' || !id)
            continue;
        try {
            if (map.delete(id))
                cleared = true;
        }
        catch { /* 忽略 */ }
    }
    return cleared;
}

/** 读当前标记；只有非空字符串才算（其余交给 `allowsInTurn` 的「不认识就放行」）。 */
export function currentTurnKind(id, store = globalThis) {
    if (typeof id !== 'string' || !id)
        return undefined;
    const map = turnKindMap(store);
    if (!map || typeof map.get !== 'function')
        return undefined;
    try {
        const kind = map.get(id);
        return typeof kind === 'string' && kind ? kind : undefined;
    }
    catch {
        return undefined;
    }
}
