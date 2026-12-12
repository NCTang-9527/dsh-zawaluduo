/**
 * 工具隔离（T03 / D-41）。
 *
 * 为什么单独一个文件：这段判断是「居民能不能看见宿主工具」的唯一闸门，
 * 而它最容易被写成**快照**——以前是「激活时算一次 deny 列表」，之后任何插件
 * 再注册的工具都不在名单里，居民立刻可见。这里改成 allow 列表，并允许用假
 * tools 服务把三种降级路径全测一遍。
 *
 * 三层降级（从强到弱）：
 *   1. `restrict({ allow: [] })`：只保留列出的全局工具，空列表 = 全隐。
 *      自己的工具是 scoped registration，**不受 restriction 影响**。
 *   2. `guard`：执行期硬拒；schema 仍会发给模型（费 token、模型会试），次优。
 *   3. 两者都没有：由调用方决定 strict（拒绝激活）还是 degraded（继续跑并留痕）。
 */

/** 这个世界只留这些工具；其它一律不该被居民看见。 */
export const OWN_TOOLS = [
    'whoami', 'world', 'promise', 'list_files', 'read_file', 'write_file', 'read_diary',
    'list_posts', 'post', 'delete_post', 'town_list', 'town_read', 'town_message', 'moments',
    // T30：记忆检索。加进这张表是**硬要求**——不在表里就会被 restrict 当成宿主工具藏掉，
    // 而她调 `memory_find` 时会得到「这个世界里没有这个工具」（二阶 §7.1）。
    'memory_find', 'memory_read',
];

/**
 * @param {object} options
 * @param {any} options.tools  Cordis 的 tools 服务（只用到 restrict / guard / definitions / get）
 * @param {any} [options.scope] 传给 definitions/get 的作用域（通常是插件的 ctx）
 * @returns {{mode: 'restrict'|'guard'|'none', verified: boolean, leaked: string[], inherited: number}}
 */
export function isolateTools({ tools, scope } = {}) {
    const own = new Set(OWN_TOOLS);
    const listVisible = () => {
        try {
            const defs = typeof tools?.definitions === 'function' ? tools.definitions(scope) : [];
            return (Array.isArray(defs) ? defs : []).map((def) => def && def.name).filter(Boolean);
        }
        catch {
            return [];
        }
    };

    const before = listVisible();
    const inherited = before.filter((name) => !own.has(name));

    if (typeof tools?.restrict === 'function') {
        tools.restrict({ allow: [] });
        // 复核：优先用 `get(name, scope)`（按作用域算 restriction），没有再退回 definitions。
        // 只信「调用没报错」是不够的——DSH 换了 restriction 语义时，那会变成静默失效。
        let leaked;
        if (typeof tools.get === 'function') {
            leaked = inherited.filter((name) => {
                try {
                    return Boolean(tools.get(name, scope));
                }
                catch {
                    return false;
                }
            });
        }
        else {
            leaked = listVisible().filter((name) => !own.has(name));
        }
        return { mode: 'restrict', verified: leaked.length === 0, leaked, inherited: inherited.length };
    }

    if (typeof tools?.guard === 'function') {
        tools.guard((exec) => (own.has(exec && exec.name) ? undefined : '这个世界里没有这个工具'));
        return { mode: 'guard', verified: true, leaked: [], inherited: inherited.length };
    }

    return { mode: 'none', verified: false, leaked: inherited, inherited: inherited.length };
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