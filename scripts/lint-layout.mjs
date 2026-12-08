#!/usr/bin/env node
/**
 * 路径字面量哨兵（T11.5）。
 *
 * 规矩只有一条：**「世界文件放在哪」只在 `plugin/lib/layout.mjs` 里回答**。
 * 其它模块要路径就调 layout 的具名函数；在别处拼 `join(root, 'data', 'roster', …)` 一律算违规。
 *
 * 为什么用哨兵而不是靠 review：这条规矩是**结构性**的——
 * 今天拼错一个 `data/` 与 `worlds/` 的前后缀，程序不会报错，只会写到一个谁也找不到的地方，
 * 等发现时已经跑了几天。所以宁可让一条 grep 当成测试失败。
 *
 * 判据（只认这几种形状，尽量不误伤）：
 *   1. `join(<任意>, 'data' …)` —— `data/` 下的任何东西都必须走 layout；
 *   2. `join(<任意>, 'roster' | 'deadletter' | 'roster-archive' …)` —— 同上；
 *   3. `join(<任意>, 'worlds' …)` 与 `join(<任意>, 'homes' …)` —— 世界根结构；
 *   4. 任何位置出现 `'checkpoints'`、`'dead.jsonl'`、`'usage.json'`、`'spend.json'`、
 *      `'slots.json'`、`'.gateway-token'`、`'commitments.json'` 这类**文件名字面量**
 *      （除非它就在 `layout.mjs` 的 `ROOT_FILE` / `WORLD_FILE` / `HOME_FILE` 表里）。
 *
 * 不看 `scripts/`：一次性运维脚本可以自己拼路径，它们不参与运行时的世界读写。
 *
 * 用法：`node scripts/lint-layout.mjs`（`npm run check` 会顺手跑它）。
 * 退出码：0 干净；1 有命中。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');

/** 要扫的目录（运行时会读写世界的代码）。 */
const SCAN_DIRS = ['plugin', 'gateway', 'agent'];
/** 白名单：它自己就是「唯一来源」。 */
const ALLOWED = [join(REPO, 'plugin', 'lib', 'layout.mjs')];

/** 目录名字面量：出现在 `join(...)` 里就是违规。 */
const DIR_LITERALS = ['data', 'roster', 'roster-archive', 'deadletter', 'worlds', 'homes', 'checkpoints', 'chronicle', 'says', 'turns'];
/** 文件名字面量：出现在任何地方都要问一句「为什么不是 layout 的常量」。 */
const FILE_LITERALS = ['usage.json', 'spend.json', 'slots.json', 'dead.jsonl', 'commitments.json', 'seen.json', 'fog.json'];

/** 从一行里抠出所有字符串字面量。 */
function stringLiterals(line) {
    const out = [];
    const re = /'([^'\\]*)'|"([^"\\]*)"/g;
    let m;
    while ((m = re.exec(line)) !== null)
        out.push({ value: m[1] ?? m[2], at: m.index });
    return out;
}

function hasJoinCall(line) {
    return /\bjoin\s*\(/.test(line);
}

/** 一行里的命中；返回说明文字或 undefined。 */
function inspect(line, previous = '') {
    // 行内或上一行写了 `lint-layout-ignore` 就放过（必须写理由，见文件头）
    if (line.includes('lint-layout-ignore') || previous.includes('lint-layout-ignore'))
        return undefined;
    const literals = stringLiterals(line).map((item) => item.value);
    if (!literals.length)
        return undefined;
    if (hasJoinCall(line)) {
        for (const literal of literals) {
            if (DIR_LITERALS.includes(literal))
                return `join() 里拼了目录名 '${literal}'`;
        }
    }
    for (const literal of literals) {
        if (FILE_LITERALS.includes(literal))
            return `文件名字面量 '${literal}'`;
    }
    return undefined;
}

function walk(dir, out = []) {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    }
    catch {
        return out;
    }
    for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === '.git')
                continue;
            walk(full, out);
        }
        else if (/\.(mjs|js)$/.test(entry.name)) {
            out.push(full);
        }
    }
    return out;
}

const files = [];
for (const dir of SCAN_DIRS)
    walk(join(REPO, dir), files);

const findings = [];
for (const file of files) {
    if (ALLOWED.includes(file))
        continue;
    const text = readFileSync(file, 'utf8');
    text.split('\n').forEach((line, index, all) => {
        const why = inspect(line, all[index - 1] ?? '');
        if (why)
            findings.push({ file: relative(REPO, file).split('\\').join('/'), line: index + 1, why, text: line.trim() });
    });
}

if (!findings.length) {
    process.stdout.write(`✓ 路径字面量检查：${files.length - ALLOWED.length} 个文件干净（唯一来源 plugin/lib/layout.mjs）\n`);
    process.exit(0);
}

process.stdout.write(`✗ 路径字面量检查：${findings.length} 处违规\n`);
for (const item of findings)
    process.stdout.write(`  ${item.file}:${item.line}  ${item.why}\n      ${item.text.slice(0, 120)}\n`);
process.stdout.write('\n这些路径应当来自 plugin/lib/layout.mjs 的具名函数；确实必须在别处拼的，在该行加 `lint-layout-ignore` 并写明理由。\n');
process.exit(1);