/**
 * 静态检查：**在声明之前就用了的变量**（「声明过、但用早了」）。
 *
 * 为什么要有：2026-12-07 把路径收进 `layout.mjs` 时，一次批量替换把变量名写错
 * （`world` 该是 `targetWorld`）。`node --check` 只查语法，单测又覆盖不到 HTTP 路由，
 * 于是**本地全绿、推到 VM 重启后冒烟立刻 500**（`targetWorld is not defined`）。
 * 这类错只在真机触发，所以做成脚本、进 `npm run check`。
 *
 * 判据（刻意保守，只抓一类错误）：
 *   把「**声明行本身**」和「**按缩进闭合的块**」认出来，然后要求：
 *   一个名字**第一次作为声明出现的那一行**，必须在它**第一次被使用**那行的前面；
 *   或者它的 `const/let` 声明与使用处在**同一层缩进**（同一块兄弟语句之间——
 *   JS 的 TDZ 只在这类情况下真会炸）。
 *   不满足就报，并给出两处行号。
 *
 * 局限（写清楚，免得下次有人指望它全包）：它不做完整的 JS 解析，
 * 函数参数、对象属性、标签、正则都在尽力而为地跳过；误报时按报告里的行号复核，
 * 确实没问题就修脚本的规则，而不是加忽略标记。
 *
 * 用法：`node scripts/lint-scope.mjs`。退出码 0 干净 / 1 有命中。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const SCAN_DIRS = ['plugin', 'gateway', 'agent'];
/** 浏览器端 JSX + 内联 CSS 字符串，形状差太多，不在此检查范围（有单独的 UI 预览）。 */
const SKIP_FILES = new Set(['plugin/client.js']);

const RESERVED = new Set([
    'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do',
    'else', 'export', 'extends', 'finally', 'for', 'function', 'if', 'in', 'instanceof', 'let',
    'new', 'return', 'static', 'super', 'switch', 'this', 'throw', 'try', 'typeof', 'var', 'void',
    'while', 'with', 'yield', 'await', 'async', 'of', 'from', 'as', 'get', 'set', 'true', 'false',
    'null', 'undefined', 'NaN', 'Infinity',
]);
const GLOBALS = new Set([
    'console', 'process', 'Buffer', 'globalThis', 'window', 'document', 'JSON', 'Math', 'Date',
    'Object', 'Array', 'String', 'Number', 'Boolean', 'Promise', 'Map', 'Set', 'WeakMap', 'WeakSet',
    'Symbol', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'RegExp', 'URL', 'URLSearchParams',
    'Intl', 'AbortController', 'AbortSignal', 'TextEncoder', 'TextDecoder', 'fetch', 'Response',
    'Request', 'Headers', 'FormData', 'Blob', 'File', 'structuredClone', 'setTimeout', 'clearTimeout',
    'setInterval', 'clearInterval', 'setImmediate', 'queueMicrotask', 'require', 'module', 'exports',
    '__dirname', '__filename', 'arguments', 'BigInt', 'Proxy', 'Reflect', 'isNaN', 'parseInt',
    'parseFloat', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'atob',
    'btoa', 'performance', 'crypto', 'localStorage', 'sessionStorage', 'navigator', 'Uint8Array',
    'ArrayBuffer', 'DataView', 'Event', 'Function', 'eval',
]);

/** 去掉注释、字符串、模板串字面部分与正则；保留 `${…}` 里的真代码。 */
function scrub(line) {
    let out = '';
    let i = 0;
    while (i < line.length) {
        const ch = line[i];
        const next = line[i + 1];
        if (ch === '/' && next === '/')
            break;
        if (ch === '/' && next === '*') {
            const end = line.indexOf('*/', i + 2);
            i = end === -1 ? line.length : end + 2;
            continue;
        }
        if (ch === '\'' || ch === '"') {
            i += 1;
            while (i < line.length && line[i] !== ch) {
                if (line[i] === '\\')
                    i += 1;
                i += 1;
            }
            i += 1;
            out += ' "" ';
            continue;
        }
        if (ch === '`') {
            i += 1;
            while (i < line.length && line[i] !== '`') {
                if (line[i] === '\\') {
                    i += 2;
                    continue;
                }
                if (line[i] === '$' && line[i + 1] === '{') {
                    let depth = 1;
                    i += 2;
                    const start = i;
                    while (i < line.length && depth > 0) {
                        if (line[i] === '{')
                            depth += 1;
                        else if (line[i] === '}')
                            depth -= 1;
                        if (depth > 0)
                            i += 1;
                    }
                    out += ` ${line.slice(start, i)} `;
                    i += 1;
                    continue;
                }
                i += 1;
            }
            i += 1;
            out += ' "" ';
            continue;
        }
        if (ch === '/' && /[=(,:!&|?{};]\s*$/.test(out)) {
            // 正则字面量：/…/ 后面跟 flags 或分隔符
            let j = i + 1;
            let inClass = false;
            while (j < line.length) {
                const c = line[j];
                if (c === '\\') {
                    j += 2;
                    continue;
                }
                if (c === '[')
                    inClass = true;
                else if (c === ']')
                    inClass = false;
                else if (c === '/' && !inClass)
                    break;
                j += 1;
            }
            if (j < line.length) {
                j += 1;
                while (j < line.length && /[a-z]/i.test(line[j])) j += 1;
                out += ' "" ';
                i = j;
                continue;
            }
        }
        out += ch;
        i += 1;
    }
    return out;
}

/** 这一行声明了哪些名字（`const/let/var`、解构、`function`、`class`、`import`、`catch`、箭头参数）。 */
function declarations(line) {
    const names = new Set();
    const push = (name) => {
        if (name && /^[A-Za-z_$][\w$]*$/.test(name) && !RESERVED.has(name))
            names.add(name);
    };
    let m;
    for (const re of [
        /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g,
        /\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)/g,
        /\bclass\s+([A-Za-z_$][\w$]*)/g,
        /\bimport\s+\*\s+as\s+([A-Za-z_$][\w$]*)/g,
        /\bcatch\s*\(\s*([A-Za-z_$][\w$]*)/g,
        /\b([A-Za-z_$][\w$]*)\s*=>/g,
    ]) {
        while ((m = re.exec(line)) !== null) push(m[1]);
    }
    const reDestruct = /\b(?:const|let|var|import)\s*\{([^}]*)\}/g;
    while ((m = reDestruct.exec(line)) !== null) {
        for (const part of m[1].split(',')) {
            const bits = part.trim().split(/\s+as\s+|:/);
            push(bits[bits.length - 1].trim().replace(/=.*$/, '').trim());
        }
    }
    if (/\bfunction\b|=>/.test(line)) {
        const reParam = /\(([^()]*)\)/g;
        while ((m = reParam.exec(line)) !== null) {
            for (const part of m[1].split(',')) {
                const name = part.trim().replace(/=.*$/, '').replace(/^\.\.\./, '').trim();
                if (/^[A-Za-z_$][\w$]*$/.test(name)) push(name);
            }
        }
    }
    return names;
}

function indentOf(line) {
    const match = /^[ \t]*/.exec(line);
    return match ? match[0].replace(/\t/g, '    ').length : 0;
}

/** 这一行里的「用法」：既不是声明、也不是属性名/对象键的名字。 */
function uses(line) {
    const out = [];
    const declared = declarations(line);
    const re = /(?<![.\w$])[A-Za-z_$][\w$]*(?![\w$])/g;
    let m;
    while ((m = re.exec(line)) !== null) {
        const name = m[0];
        if (RESERVED.has(name) || GLOBALS.has(name))
            continue;
        const before = line.slice(0, m.index).trimEnd();
        const after = line.slice(m.index + name.length).trimStart();
        if (before.endsWith('.'))
            continue;
        // 对象字面量的键：`{ name: …` 或 `name,`（后面前是 `:` 且前面不是接续符）
        if (/^:/.test(after) && /[{,]\s*$/.test(before))
            continue;
        if (declared.has(name)) {
            // 声明行里出现两次（`const x = x()`）时，右值那次也算用法，但太绕；跳过
            continue;
        }
        out.push({ name, at: m.index });
    }
    return out;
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
            if (entry.name !== 'node_modules' && entry.name !== '.git')
                walk(full, out);
        }
        else if (/\.(mjs|js)$/.test(entry.name)) {
            out.push(full);
        }
    }
    return out;
}

const findings = [];

for (const dir of SCAN_DIRS) {
    for (const file of walk(join(REPO, dir))) {
        const rel = relative(REPO, file).split('\\').join('/');
        if (SKIP_FILES.has(rel))
            continue;
        const rawLines = readFileSync(file, 'utf8').split('\n');
        const lines = rawLines.map(scrub);

        // 记录每个名字的所有声明与使用（行号 + 缩进）
        const decl = new Map(); // name → [{ line, indent, kind }]
        const used = new Map(); // name → [{ line, indent }]
        lines.forEach((line, index) => {
            const indent = indentOf(rawLines[index]);
            for (const name of declarations(line)) {
                if (!decl.has(name))
                    decl.set(name, []);
                decl.get(name).push({ line: index, indent });
            }
            for (const item of uses(line)) {
                if (!used.has(item.name))
                    used.set(item.name, []);
                used.get(item.name).push({ line: index, indent });
            }
        });

        for (const [name, decls] of decl) {
            const uses_ = used.get(name);
            if (!uses_ || !uses_.length)
                continue;
            const firstDecl = Math.min(...decls.map((d) => d.line));
            for (const usage of uses_) {
                if (usage.line <= firstDecl)
                    continue; // 声明在前：正常
                // 声明在后：只有「同一块兄弟语句」才真会 TDZ 报错
                const sameBlock = decls.some((d) => d.indent === usage.indent && d.line > usage.line);
                if (!sameBlock)
                    continue;
                findings.push({
                    file: rel,
                    line: usage.line + 1,
                    name,
                    firstDecl: firstDecl + 1,
                    declLine: decls.find((d) => d.indent === usage.indent && d.line > usage.line).line + 1,
                    text: rawLines[usage.line].trim().slice(0, 120),
                });
            }
        }
    }
}

if (!findings.length) {
    process.stdout.write('✓ 作用域检查：没有「同一块里先用后声明」的变量\n');
    process.exit(0);
}

process.stdout.write(`✗ 作用域检查：${findings.length} 处\n`);
for (const item of findings)
    process.stdout.write(`  ${item.file}:${item.line}  ${item.name}（首次声明在第 ${item.firstDecl} 行，本块内的声明在第 ${item.declLine} 行）\n      ${item.text}\n`);
process.exit(1);