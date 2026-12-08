// T11.5 的真身：读写原语的唯一实现。
// 网关的 gateway/io.mjs 只是按 import.meta.url 转出这里（不写相对路径：
// 插件安装到 profile 时 plugin/ 与 gateway/ 是两次独立的 link，相对路径会跨包解析）。
//
// 三条约定：JSON 一律原子写（tmp → fsync → rename）；JSONL 追加前先补换行；
// 日志自己会缩（超 1 万行或超 3 天只留尾部）。路径不在这里拼——那是 lib/layout.mjs 的事。
import {
    appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync,
    readFileSync, renameSync, writeSync,
} from 'node:fs';
import { dirname } from 'node:path';

/** 同进程内临时文件名的序号：并发写同一个文件时不会撞名。 */
let tmpSeq = 0;

/** 去掉 UTF-8 BOM（PowerShell 5.1 的 `Set-Content -Encoding UTF8` 会写 EF BB BF）。 */
export function stripBom(text) {
    return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

/** 读文本并去掉 BOM；文件不存在返回 undefined。 */
export function readText(file) {
    try {
        return stripBom(readFileSync(file, 'utf8'));
    }
    catch {
        return undefined;
    }
}

/** 读 JSON；文件不存在、半截、类型不对都返回 undefined，调用方按「没有」处理。 */
export function readJson(file) {
    try {
        const text = readText(file);
        return text === undefined ? undefined : JSON.parse(text);
    }
    catch {
        return undefined;
    }
}

/** 读 JSONL；坏行跳过，不让一行坏数据拖死整个日志。 */
export function readJsonl(file) {
    const text = readText(file);
    if (text === undefined)
        return [];
    const out = [];
    for (const line of text.split('\n')) {
        const raw = line.trim();
        if (!raw)
            continue;
        try {
            out.push(JSON.parse(raw));
        }
        catch { /* 坏行忽略：压缩时会顺手清掉 */ }
    }
    return out;
}

/** 原子写文本：临时文件 → fsync → rename（同卷上 rename 原子，读者看不到半截）。 */
export function writeTextAtomic(file, text) {
    mkdirSync(dirname(file), { recursive: true });
    tmpSeq += 1;
    const tmp = `${file}.tmp-${process.pid}-${tmpSeq}`;
    const fd = openSync(tmp, 'w');
    try {
        writeSync(fd, text);
        fsyncSync(fd);
    }
    finally {
        closeSync(fd);
    }
    renameSync(tmp, file);
}

/** 原子写 JSON（默认两空格缩进 + 结尾换行，和仓库里其它文件一致）。 */
export function writeJson(file, value, options = {}) {
    writeTextAtomic(file, `${JSON.stringify(value, null, options.indent ?? 2)}\n`);
}

/** 每个文件的内存记账：行数 + 上一行有没有换行（压缩判断用，不在热路径 stat）。 */
const ledger = new Map();

function ledgerOf(file) {
    const known = ledger.get(file);
    if (known)
        return known;
    let text = '';
    try {
        text = readFileSync(file, 'utf8');
    }
    catch {
        text = '';
    }
    const info = {
        lines: text ? text.split('\n').filter((line) => line.trim()).length : 0,
        endsWithNewline: !text || text.endsWith('\n'),
    };
    ledger.set(file, info);
    return info;
}

/** 测试用：清掉内存记账，让下一次追加重新数行。 */
export function resetIoCache() {
    ledger.clear();
}

/**
 * 追加一行 JSON。
 *
 * @param file   目标 JSONL
 * @param value  记录内容；`at` 自动补（传了就以传的为准）
 * @param options.fsync      落盘前同步刷盘（幂等记录用，代价是每次一次 syscall）
 * @param options.maxLines   超过多少行触发压缩；不传就不压缩
 * @param options.maxAgeDays 压缩时保留几天
 * @param options.keepTail   压缩后最多留多少行
 * @returns 追加后的行数
 */
export function appendLine(file, value, options = {}) {
    mkdirSync(dirname(file), { recursive: true });
    const info = ledgerOf(file);
    let line = `${JSON.stringify({ at: new Date().toISOString(), ...value })}\n`;
    if (!info.endsWithNewline) {
        // 上一行没有收尾：先补换行。宁可多一个空行，也不要把新记录焊在坏行屁股上，
        // 否则一条坏数据会连带吃掉后面 N 条好记录。
        line = `\n${line}`;
    }
    if (options.fsync) {
        const fd = openSync(file, 'a');
        try {
            writeSync(fd, line);
            fsyncSync(fd);
        }
        finally {
            closeSync(fd);
        }
    }
    else {
        appendFileSync(file, line, 'utf8');
    }
    info.lines += 1;
    info.endsWithNewline = true;
    if (Number.isFinite(options.maxLines) && info.lines > options.maxLines) {
        compactJsonl(file, {
            maxAgeDays: options.maxAgeDays,
            keepTail: options.keepTail,
            maxLines: options.maxLines,
        });
    }
    return info.lines;
}

/**
 * 压缩 JSONL：丢掉超过 `maxAgeDays` 的记录，并且最多留 `keepTail` 行。
 *
 * 只给**日志类**文件用（事件、幂等记录）。账本 `ledger.jsonl` 不用：
 * 那里每一条都是一笔钱，删了就对不上账（轮转归档是 T12.1 的事）。
 */
export function compactJsonl(file, options = {}) {
    const maxAgeDays = Number.isFinite(options.maxAgeDays) ? options.maxAgeDays : 3;
    const keepTail = Number.isFinite(options.keepTail) ? options.keepTail : 5000;
    const now = Date.now();
    const lines = existsSync(file)
        ? readFileSync(file, 'utf8').split('\n').filter((line) => line.trim())
        : [];
    if (!lines.length) {
        ledger.set(file, { lines: 0, endsWithNewline: true });
        return { before: 0, after: 0, dropped: 0 };
    }
    const cutoff = now - maxAgeDays * 86400000;
    const fresh = [];
    for (const line of lines) {
        let at;
        try {
            at = Date.parse(JSON.parse(line).at ?? '');
        }
        catch {
            at = Number.NaN;
        }
        // 没有时间戳的记录当作新数据保留：宁可多留，不要因为格式问题误删
        if (!Number.isFinite(at) || at >= cutoff)
            fresh.push(line);
    }
    const kept = fresh.slice(-keepTail);
    if (kept.length === lines.length)
        return { before: lines.length, after: lines.length, dropped: 0 };
    writeTextAtomic(file, kept.length ? `${kept.join('\n')}\n` : '');
    ledger.set(file, { lines: kept.length, endsWithNewline: true });
    return { before: lines.length, after: kept.length, dropped: lines.length - kept.length };
}