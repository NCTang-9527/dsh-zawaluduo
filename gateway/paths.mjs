/**
 * 网关的路径策略：逻辑路径（`my:` / `world:` / `town:`）→ 真实目录 + 是否可写。
 *
 * 为什么单独一个文件：这段是全部文件权限的唯一闸门，但以前长在 `server.mjs` 里，
 * 而那个文件在顶层就 `loadConfig()` 读 `gateway/config.json`——想给策略写单元测试，
 * 得先造一份真配置、真世界目录，结果只能靠端到端冒烟「合法请求能过」来间接验证，
 * **非法请求被挡**这一半根本没断言。抽出来以后 `tests/gateway-paths.test.mjs`
 * 可以直接 import 纯函数，不启服务、不读配置。
 *
 * 不引第三方包，保持零依赖。
 */
import { join, resolve, sep } from 'node:path';

/** 带 HTTP 状态码的错误；路由层直接拿来当响应。 */
export function fail(status, error, message) {
    const err = new Error(message ?? error);
    err.status = status;
    err.code = error;
    return err;
}

/** 把相对路径解析到 base 之下；越界、反斜杠、NUL 一律拒。 */
export function safeResolve(base, rel) {
    if (typeof rel !== 'string' || rel.includes('\\') || rel.includes('\0'))
        throw fail(400, 'BAD_PATH', 'path must not contain backslash');
    const trimmed = rel.replace(/^\/+/, '');
    if (trimmed.split('/').some((part) => part === '..'))
        throw fail(403, 'TRAVERSAL', 'path traversal is not allowed');
    const target = resolve(join(base, trimmed));
    const baseResolved = resolve(base);
    if (target !== baseResolved && !target.startsWith(baseResolved + sep))
        throw fail(403, 'TRAVERSAL', 'path escapes its scope');
    return target;
}

/**
 * 把逻辑路径解析成「真实目录 + 相对路径 + 是否可写」。
 *
 * @param principal `{ kind: 'owner' | 'agent', id }`
 * @param logical   `my:…` / `world:…` / `town:<agent>:public/…`
 * @param dirs      `{ worldDir, agentHome }`——由调用方注入，避免这里读全局配置
 */
export function resolveScope(principal, logical, dirs) {
    if (typeof logical !== 'string' || !logical)
        throw fail(400, 'BAD_PATH', 'path required');

    const my = /^my:(.*)$/.exec(logical);
    if (my) {
        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'my: is only for agents');
        const rel = my[1] ?? '';
        if (rel.startsWith('.dsh') || rel.startsWith('workspace'))
            throw fail(403, 'PRIVATE_INTERNAL', 'reserved area');
        return { base: dirs.agentHome(principal.id), rel, writable: true, kind: 'my' };
    }

    const world = /^world:(.*)$/.exec(logical);
    if (world) {
        return { base: join(dirs.worldDir, 'shared'), rel: world[1] ?? '', writable: principal.kind === 'owner', kind: 'world' };
    }

    const town = /^town:([\w.-]+):(.*)$/.exec(logical);
    if (town) {
        const [, other, rest = ''] = town;
        if (!rest.startsWith('public'))
            throw fail(403, 'NOT_PUBLIC', `only public areas are visible (asked for ${rest || 'root'})`);
        return { base: join(dirs.worldDir, 'homes', other), rel: rest, writable: false, kind: 'town' };
    }

    throw fail(400, 'BAD_SCOPE', 'path must start with my:, world: or town:<agent>:');
}

/** 造一个 principal；测试和路由层共用，保证形状一致。 */
export function makePrincipal(kind, id) {
    return { kind, id };
}
