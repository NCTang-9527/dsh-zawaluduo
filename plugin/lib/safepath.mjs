/**
 * 真实路径守卫（T02a / D-40）。
 *
 * 为什么需要：`safeResolve()` 只做**字符串**层面的规范化——`..`、反斜杠、NUL 都挡住了，
 * 但挡不住**软链接**。`my:link-to-other/x.md` 在字符串上完全合法，`resolve()` 之后也确实
 * 落在自己的家目录里，可真正的文件在别人家。所以策略判定必须再看一眼 realpath。
 *
 * 三条约定：
 *
 *   1. **目标不存在也要能判**。写新文件时目标还没有实体，这时退到「最近存在的祖先」，
 *      解析它的真实路径，再把剩余段接回去——否则新建文件会绕过检查。
 *   2. **用 `path.relative()` 判越界，不比字符串前缀**。Windows 的大小写、分隔符、
 *      8.3 短名（`PROGRA~1`）都会让前缀比较失效；`relative()` 在 win32 上本身就是
 *      大小写不敏感的，跨盘时返回绝对路径（`isAbsolute` 即可识别）。
 *   3. **纯函数、不抛业务错误**。这里只回答「在不在里面」，映射成 403 还是 404 由调用方决定
 *      （网关用 `TRAVERSAL`，只读窗户用 404，语义不同）。
 *
 * 零依赖，可单测：`tests/safepath.test.mjs`。
 */
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** 往上找最近一个**存在**的祖先（含自己）；一直找不到就返回根。 */
function nearestExisting(abs) {
    let current = abs;
    for (;;) {
        if (existsSync(current))
            return current;
        const parent = dirname(current);
        if (parent === current)
            return current;
        current = parent;
    }
}

/**
 * 解析真实路径；目标不存在时，解析最近存在的祖先再拼回剩余段。
 *
 * @param {string} target 绝对或相对路径（内部先 `resolve`）
 * @returns {string} 真实路径（软链接已解开）
 */
export function realPathOf(target) {
    const abs = resolve(target);
    const existing = nearestExisting(abs);
    // realpathSync.native 要求路径存在；existing 一定存在（或已到根）
    const real = realpathSync.native(existing);
    const rest = relative(existing, abs);
    return rest ? join(real, rest) : real;
}

/**
 * target 是否在 base 之内（含 base 自己）。
 *
 * @param {string} base   作用域根（真实路径或普通路径都行）
 * @param {string} target 待判定的目标
 */
export function isInside(base, target) {
    const rel = relative(resolve(base), resolve(target));
    if (rel === '')
        return true;
    if (isAbsolute(rel))          // win32 跨盘：relative 直接返回绝对路径
        return false;
    return rel !== '..' && !rel.startsWith('..' + sep);
}

/**
 * 真实路径层面的越界判定：任一侧先解开软链接，再看包含关系。
 *
 * @returns {boolean} true = 逃出去了
 */
export function escapesRealPath(base, target) {
    return !isInside(realPathOf(base), realPathOf(target));
}
