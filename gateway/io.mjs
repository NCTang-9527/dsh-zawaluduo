// T11.5：网关的读写原语 = 插件侧 lib/store.mjs 的同一份实现，转发一次。
//
// 不写 `../../plugin/lib/store.mjs` 这种相对路径：profile 里 `plugin/` 与 `gateway/`
// 是两次独立的 link，相对路径会跨包解析到 profile 目录里去（今天踩过一次）。
// 所以按 `import.meta.url` 算仓库根，再 pathToFileURL 转出去。
//
// 新代码请直接 import 'plugin/lib/store.mjs'；这里只负责不让 world.mjs / server.mjs /
// tests 里的旧引用断掉。
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const store = await import(pathToFileURL(join(import.meta.dirname, '..', 'plugin', 'lib', 'store.mjs')).href);

export const {
    appendLine, compactJsonl, readJson, readJsonl, readText,
    resetIoCache, stripBom, writeJson, writeTextAtomic,
} = store;