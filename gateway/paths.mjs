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

// T11.5：`world:` 落在共享区、`town:` 落在别人家——这两个目录名归 layout 管
import { homeDir as layoutHomeDir, sharedDir as layoutSharedDir } from '../plugin/lib/layout.mjs';
// T02a：软链接逃逸的判定在 safepath（纯函数，可单测），这里只负责映射成 HTTP 错误
import { realPathOf, isInside } from '../plugin/lib/safepath.mjs';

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
 * 真实路径守卫：`safeResolve()` 之后再确认一遍，目标没有借软链接跑出作用域。
 *
 * 为什么不用新错误码：对客户端来说「路径越界」只有一种处理方式（换一个路径），
 * 新增 `SYMLINK_ESCAPE` 只会让 `mcp.mjs`、控制台、冒烟脚本各多一个分支。
 * 拒绝理由写进 message，排查时看得见。
 *
 * @param {string} base   作用域根（可能不存在，例如还没建过的家目录）
 * @param {string} target `safeResolve()` 的结果
 * @returns {string} 真实路径（调用方可以拿它去读，避免「检查一个、打开另一个」）
 */
export function assertRealPath(base, target) {
    let realBase;
    let realTarget;
    try {
        realBase = realPathOf(base);
        realTarget = realPathOf(target);
    }
    catch (error) {
        // 解析失败一律拒绝：宁可 403，也不要「检查不了就放行」
        throw fail(403, 'TRAVERSAL', `path cannot be resolved: ${String(error && error.message || error)}`);
    }
    if (!isInside(realBase, realTarget))
        throw fail(403, 'TRAVERSAL', 'path escapes its scope through a link');
    return realTarget;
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
        return { base: sharedBase(dirs), rel: world[1] ?? '', writable: principal.kind === 'owner', kind: 'world' };
    }

    const town = /^town:([\w.-]+):(.*)$/.exec(logical);
    if (town) {
        const [, other, rest = ''] = town;
        if (!rest.startsWith('public'))
            throw fail(403, 'NOT_PUBLIC', `only public areas are visible (asked for ${rest || 'root'})`);
        return { base: homeBase(dirs, other), rel: rest, writable: false, kind: 'town' };
    }

    throw fail(400, 'BAD_SCOPE', 'path must start with my:, world: or town:<agent>:');
}

/**
 * 共享区目录：`<root>/worlds/<w>/shared`。
 *
 * `dirs` 由调用方给（网关给 `{ worldDir, agentHome }`），这里要的是 root + world。
 * `worldDir` 一定是 `<root>/worlds/<w>`，所以退两层就是根；形状对不上（单测常这样传）
 * 才退回按目录拼——单测里的 `worldDir` 本来就不是真世界的布局。
 */
function sharedBase(dirs) {
    const found = splitWorldDir(dirs && dirs.worldDir);
    // lint-layout-ignore: 同上，形状推不出时的直连拼法
    return found ? layoutSharedDir(found.root, found.world) : join(dirs.worldDir, 'shared');
}

function homeBase(dirs, agent) {
    const found = splitWorldDir(dirs && dirs.worldDir);
    // lint-layout-ignore: worldDir 不是布局形状（单测）时的直连拼法
    return found ? layoutHomeDir(found.root, found.world, agent) : join(dirs.worldDir, 'homes', agent);
}

/** `<root>/worlds/<w>` → `{ root, world }`；形状不对返回 undefined。 */
function splitWorldDir(worldDir) {
    if (typeof worldDir !== 'string' || !worldDir)
        return undefined;
    const world = worldDir.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
    const rest = worldDir.replace(/[\\/]+$/, '').slice(0, worldDir.replace(/[\\/]+$/, '').length - world.length);
    const parent = rest.replace(/[\\/]+$/, '');
    if (!world || !parent || !/[\\/]worlds$/.test(parent))
        return undefined;
    return { root: parent.replace(/[\\/]worlds$/, ''), world };
}

/** 造一个 principal；测试和路由层共用，保证形状一致。 */
export function makePrincipal(kind, id) {
    return { kind, id };
}
