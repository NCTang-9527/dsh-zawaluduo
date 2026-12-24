/**
 * 工具隔离（T03 / D-41）：宿主工具不该让居民看见/执行，自家工具必须可见。
 *
 * DSH 0.2.2-rc.5 实测：preset 插件里 `restrict({ allow: [] })` 会把同一作用域
 * 注册的自家工具也一起藏掉，模型只能得到 unknown tool。因此这里改成：
 *   1. 先列出全局（宿主）工具，排除 OWN_TOOLS，得到本次要隐藏的宿主工具名；
 *   2. `restrict({ deny: 宿主工具名 })`——只拒绝宿主，不碰自家注册；
 *   3. 同时装 `guard`：执行期硬拒任何不在 OWN_TOOLS 的调用，给未来才注册的
 *      宿主工具兜底（schema 可能仍可见，但执行必被拒）。
 *
 * 若没有 restrict，只有 guard 时退到 guard；两者都没有则由调用方决定 strict
 * 拒绝激活，或 degraded 继续并留痕。返回的 leaked 是仍可能被模型看见的宿主工具。
 */

/** 这个世界只留这些工具；其它一律不该被居民看见。 */
export const OWN_TOOLS = [
    'whoami', 'world', 'promise', 'list_files', 'read_file', 'write_file', 'read_diary',
    'list_posts', 'post', 'delete_post', 'town_list', 'town_read', 'town_message', 'moments',
    // T30：记忆检索。加进这张表是**硬要求**——不在表里就会被 restrict 当成宿主工具藏掉，
    // 而她调 `memory_find` 时会得到「这个世界里没有这个工具」（二阶 §7.1）。
    'memory_find', 'memory_read',
    // C 系列：主 agent 主动给主人发消息（非回合、不耗 AP；网关校验 primaryAgent 与频率）。
    'tell_owner',
];

/**
 * @param {object} options
 * @param {any} options.tools Cordis 的 tools 服务（只用到 restrict / guard / definitions）
 * @returns {{mode: 'restrict'|'guard'|'none', verified: boolean, leaked: string[], inherited: number, guarded: boolean}}
 */
export function isolateTools({ tools } = {}) {
    const own = new Set(OWN_TOOLS);
    const listGlobal = () => {
        try {
            // 不传 scope：读取全局（宿主）注册。自家工具尚未注册/在 preset 作用域，
            // 不属于全局层；再按 OWN_TOOLS 过滤一次，防止同名/已注册场景误伤。
            const defs = typeof tools?.definitions === 'function' ? tools.definitions() : [];
            return (Array.isArray(defs) ? defs : []).map((def) => def && def.name).filter(Boolean);
        }
        catch {
            return [];
        }
    };

    const inherited = listGlobal().filter((name) => !own.has(name));

    let guarded = false;
    if (typeof tools?.guard === 'function') {
        try {
            tools.guard((exec) => (own.has(exec && exec.name) ? undefined : '这个世界里没有这个工具'));
            guarded = true;
        }
        catch { /* 没有 guard 就只靠 restrict；下面如实报告 */ }
    }

    let restricted = false;
    if (typeof tools?.restrict === 'function') {
        try {
            tools.restrict({ deny: inherited });
            restricted = true;
        }
        catch { restricted = false; }
    }

    if (restricted) {
        // guard 是执行期的硬闸门；有它兜底即可视为已收紧。若只有 restrict，
        // 无法在无真实 agent scope 的情况下复核时诚实报 verified=false。
        return {
            mode: 'restrict',
            verified: guarded || inherited.length === 0,
            leaked: guarded ? [] : inherited,
            inherited: inherited.length,
            guarded,
        };
    }
    if (guarded)
        return { mode: 'guard', verified: true, leaked: [], inherited: inherited.length, guarded: true };
    return { mode: 'none', verified: false, leaked: inherited, inherited: inherited.length, guarded: false };
}

/**
 * 按回合类型裁工具（T06 / D-44）。
 *
 * 日结那一轮只写日记，用不到 `world` / `town_*` / `moments`；用户回合里
 * `world` 必然返回 `USER_TURN`，留着只是多发一份 schema。
 * 其余回合（slot / manual）保持全量——她真正要过日子的是那三拍。
 */
export const TURN_PROFILES = Object.freeze({
    // 日结那一轮只写日记：检索用不上，留着只是多发两份 schema（T30 / D-60 明确 summary 不可见）
    summary: Object.freeze(['read_diary', 'write_file', 'list_files', 'read_file']),
    user: Object.freeze(['whoami', 'promise', 'list_files', 'read_file', 'write_file', 'read_diary', 'list_posts', 'post', 'delete_post', 'town_list', 'town_read', 'town_message', 'moments', 'memory_find', 'memory_read']),
});

/** 这一回合该不该看见这个工具；不认识的回合一律放行（宁可多发，不可少发）。 */
export function allowsInTurn(name, kind) {
    const profile = kind ? TURN_PROFILES[kind] : undefined;
    if (!profile)
        return true;
    return profile.includes(name);
}
