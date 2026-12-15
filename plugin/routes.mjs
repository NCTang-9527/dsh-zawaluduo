/**
 * 控制台路由清单（T57 的第 2 步起步）。
 *
 * 现状边界：本文件先收口「有哪些路径」这一层契约，供 route-probe 与单测对账；
 * handler 仍内联在 plugin/index.js（routes.mjs 尚未承担 handler 映射，T57 仍为部分完成）。
 * 新增路由时必须同时登记这里与 scripts/route-probe.mjs，否则静态对账会失败。
 */
export const ROUTE_PREFIX = '/dsh-zawaluduo';

/** 不需要 DSH 会话 cookie 的唯一路由（/health 只报活，不含路径或身份）。 */
export const PUBLIC_ROUTES = Object.freeze(['/health']);

/** 当前 plugin/index.js 声明的全部路径（48 条；与 route-probe.staticCheck().declared 对账）。 */
export const ROUTE_PATHS = Object.freeze([
    '/agent', '/agent-model', '/agent-say', '/agent-session', '/agent-status', '/agent-stop',
    '/agent-wake', '/agent-world', '/agents', '/album', '/audit', '/browse', '/browse/mkdir',
    '/checkpoint', '/chronicle', '/chronicle/promote', '/chronicle/ref', '/chronicle/run',
    '/clock', '/clock/run', '/config', '/config/model', '/diary', '/economy', '/file', '/health',
    '/map', '/models', '/persona', '/photo', '/posts', '/prompt', '/prompt/turn', '/roster',
    '/schedule', '/schedule/run', '/service-start', '/service-stop', '/services', '/session-health',
    '/settings/memory', '/time', '/watch', '/watch/wake', '/world', '/world-start', '/world-stop',
    '/worlds',
]);

const ROUTE_SET = new Set(ROUTE_PATHS);

/**
 * 每条路径的 HTTP 方法（T57 第二步：路由契约从「路径」扩到「路径+方法」）。
 * `'*'` 表示该 handler 不检查 method（当前只有 /health）。handler 仍内联，故这里只是声明，不是可执行映射。
 */
export const ROUTE_METHODS = Object.freeze({
    '/agent': ['DELETE', 'GET'],
    '/agent-model': ['POST'],
    '/agent-say': ['POST'],
    '/agent-session': ['POST'],
    '/agent-status': ['GET'],
    '/agent-stop': ['POST'],
    '/agent-wake': ['POST'],
    '/agent-world': ['GET'],
    '/agents': ['POST'],
    '/album': ['GET'],
    '/audit': ['GET'],
    '/browse': ['GET'],
    '/browse/mkdir': ['POST'],
    '/checkpoint': ['GET'],
    '/chronicle': ['GET', 'POST'],
    '/chronicle/promote': ['POST'],
    '/chronicle/ref': ['GET'],
    '/chronicle/run': ['POST'],
    '/clock': ['GET', 'POST'],
    '/clock/run': ['POST'],
    '/config': ['GET', 'POST'],
    '/config/model': ['POST'],
    '/diary': ['GET'],
    '/economy': ['GET', 'POST'],
    '/file': ['GET', 'PUT'],
    '/health': ['*'],
    '/map': ['GET', 'POST'],
    '/models': ['GET'],
    '/persona': ['GET', 'POST'],
    '/photo': ['GET'],
    '/posts': ['POST'],
    '/prompt': ['GET'],
    '/prompt/turn': ['GET'],
    '/roster': ['GET'],
    '/schedule': ['GET', 'POST'],
    '/schedule/run': ['POST'],
    '/service-start': ['POST'],
    '/service-stop': ['POST'],
    '/services': ['GET'],
    '/session-health': ['GET'],
    '/settings/memory': ['GET', 'POST'],
    '/time': ['GET'],
    '/watch': ['GET', 'POST'],
    '/watch/wake': ['POST'],
    '/world': ['GET'],
    '/world-start': ['POST'],
    '/world-stop': ['POST'],
    '/worlds': ['GET', 'POST'],
});

/** 路径是否已登记为控制台路由。 */
export function routeKnown(path) {
    return ROUTE_SET.has(path);
}

/** 该路径声明的方法；未知路径返回空数组，'*' 表示 handler 不检查 method。 */
export function methodsForRoute(path) {
    return ROUTE_METHODS[path] ? [...ROUTE_METHODS[path]] : [];
}

/** 路径+方法是否在契约内（'*' 匹配任意大写方法）。 */
export function routeAllows(path, method) {
    const methods = ROUTE_METHODS[path];
    if (!methods)
        return false;
    return methods.includes('*') || methods.includes(String(method).toUpperCase());
}
