/**
 * 网关限流（T02b / D-40）。
 *
 * 为什么单独一个文件：限流的判断是**纯逻辑**（给定时间戳与计数，回答放不放行），
 * 而它又是最容易被写错、写错就掐断三拍调度的一处。抽出来以后可以用假时钟把
 * 「窗口滚动」「单路由更严」「429 的 Retry-After」全测一遍，不启服务、不真等一分钟。
 *
 * 算法：滑动窗口 = 每个 principal 记一条时间戳队列，超过窗口的从头部剪掉。
 * 请求量在每分钟几十的量级，队列很短，不需要更复杂的近似。
 *
 * 三条约定：
 *   1. **先算后记**：被拒的请求不占用配额（否则越拒越久）。
 *   2. **全局与单路由同时看**，谁先满报谁；`retryAfter` 按「最早那条什么时候过期」算。
 *   3. **键由调用方给**（`agent:<id>` / `owner` / `anonymous:<ip>`），这里不认 HTTP。
 */

/** 路由前缀匹配：`/v1/town` 覆盖 `/v1/town/<agent>/messages`，但不会覆盖 `/v1/townx`。 */
export function matchRoute(routes, path) {
    if (!routes)
        return undefined;
    let best;
    for (const key of Object.keys(routes)) {
        if (path === key || path.startsWith(key.endsWith('/') ? key : key + '/')) {
            if (!best || key.length > best.length)
                best = key;
        }
    }
    return best;
}

/**
 * @param {object} options
 * @param {number} [options.windowMs]  窗口长度，默认 60000
 * @param {number} [options.perMinute] 每个键的全局上限；0/undefined = 不限
 * @param {Record<string, number>} [options.routes] 单路由更严的上限
 * @param {() => number} [options.now] 时钟（测试注入）
 */
export function createLimiter({ windowMs = 60_000, perMinute = 300, routes = {}, now = () => Date.now() } = {}) {
    /** key → [{ t, route }]，按 t 升序 */
    const hits = new Map();
    const cap = Math.max(1, perMinute || 0, ...Object.values(routes || {}).filter((n) => Number.isFinite(n)));
    /** 内存上限：正常情况下永远到不了（到了就说明在拒），纯粹防止配置写错时爆内存。 */
    const maxEntries = cap * 4 + 16;

    return {
        /**
         * 记一次请求并回答放不放行。
         *
         * @param {string} key   principal 标识
         * @param {string} path  请求路径（用于匹配单路由上限）
         * @returns {{ok: true} | {ok: false, scope: 'global'|'route', limit: number, retryAfter: number}}
         */
        check(key, path) {
            const t = now();
            const cutoff = t - windowMs;
            let list = hits.get(key);
            if (!list) {
                list = [];
                hits.set(key, list);
            }
            // 剪掉过期（含边界：恰好等于 cutoff 的算过期，保证窗口不会多留一条）
            let drop = 0;
            while (drop < list.length && list[drop].t <= cutoff)
                drop += 1;
            if (drop)
                list.splice(0, drop);

            const route = matchRoute(routes, path);
            const routeLimit = route ? routes[route] : undefined;

            if (perMinute && list.length >= perMinute) {
                return {
                    ok: false,
                    scope: 'global',
                    limit: perMinute,
                    retryAfter: retryAfterOf(list[0], windowMs, t),
                };
            }

            if (routeLimit) {
                const sameRoute = list.filter((entry) => entry.route === route);
                if (sameRoute.length >= routeLimit) {
                    // 需要过期的是「让计数降到上限以下」的那一条
                    const mustExpire = sameRoute[sameRoute.length - routeLimit];
                    return {
                        ok: false,
                        scope: 'route',
                        limit: routeLimit,
                        retryAfter: retryAfterOf(mustExpire, windowMs, t),
                    };
                }
            }

            list.push({ t, route });
            if (list.length > maxEntries)
                list.splice(0, list.length - maxEntries);
            return { ok: true };
        },

        /** 当前键的窗口内请求数（诊断用，不进审计）。 */
        count(key) {
            const t = now();
            const list = hits.get(key) ?? [];
            return list.filter((entry) => entry.t > t - windowMs).length;
        },

        reset() {
            hits.clear();
        },
    };
}

/** 距离某条记录过期还有几秒（向上取整，最小 1）。 */
function retryAfterOf(entry, windowMs, t) {
    if (!entry)
        return 1;
    return Math.max(1, Math.ceil((entry.t + windowMs - t) / 1000));
}
