/**
 * 世界数据的落盘原语：原子写、完整行追加、JSONL 压缩。
 *
 * 为什么单独一个文件：世界引擎（`world.mjs`）的每一次状态变更都要落盘，
 * 而「写到一半进程被杀」是这套系统最常见的故障——回合是模型驱动的，可能跑三分钟。
 * 以前全用 `writeFileSync` 直写，进程在中间死掉就留下半截 JSON，
 * 下一次 `readJson` 静默返回 undefined，整个世界像被重置（实际上只是文件坏了）。
 *
 * 三条约定：
 *   1. **JSON 一律原子写**：写 `.tmp-<pid>-<seq>` → fsync → rename，读者永远看到完整文件；
 *   2. **JSONL 一行一条**：追加前先确认上一行有换行，别让新记录粘在被写坏的行上；
 *   3. **日志自己会缩**：超过 1 万行或超过 3 天就压缩，只留尾部，避免无限膨胀。
 *
 * 不引第三方包，保持零依赖。
 */
import {
    appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync,
    readFileSync, renameSync, writeSync,
} from 'node:fs';import { dirname } from 'node:path';

/** 同进程内临时文件名的序号：并发写同一个文件时不会撞名。 */
let tmpSeq = 0;

/**
 * 去掉 UTF-8 BOM。
 *
 * 为什么要专门管这个：Windows 上 `PowerShell 5.1` 的 `Set-Content -Encoding UTF8`
 * 会写 `EF BB BF`，而 Node 的 `readFileSync(file, 'utf8')` **不会**替你去掉它。
 * 结果是 `JSON.parse` 直接抛 `Unexpected token ''`——一份人眼看起来完全正常的配置
 * 把整个网关拉不起来，而且报错位置在 `loadConfig` 里，根本看不出是 BOM 的锅。
 */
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

/**
 * 原子写文本：临时文件 → fsync → rename。
 *
 * rename 在同一卷上是原子的（Windows 走 MoveFileEx 的替换语义），
 * 所以读者要么看到旧文件、要么看到新文件，不会看到半截。
 */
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

/**
 * 每个文件的内存记账：行数 + 上一行有没有换行。
 *
 * 不每次 `stat`/`wc` 是因为追加是热路径（每个动作至少一条事件），
 * 而「这个文件现在有多少行」只在压缩判断时才有意义。
 */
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
 * @param options.fsync     落盘前同步刷盘（幂等记录用，代价是每次一次 syscall）
 * @param options.maxLines  超过多少行触发压缩；不传就不压缩
 * @param options.maxAgeDays 压缩时保留几天
 * @param options.keepTail  压缩后最多留多少行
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
 * 那里每一条都是一笔钱，删了就对不上账，轮转归档是另一件事（见 31 · T12.1）。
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
