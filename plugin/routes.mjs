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

/** 路径是否已登记为控制台路由。 */
export function routeKnown(path) {
    return ROUTE_SET.has(path);
}
