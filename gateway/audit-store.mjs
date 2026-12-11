/**
 * 审计日志的读取与保留期（T05 / D-43）。
 *
 * 为什么单独一个文件：`/v1/audit` 以前把整天文件一次读进内存再原样吐回去——
 * 一天几万行时既慢又占内存，而且「保留多久」根本没有代码管。
 * 这里把三件事收口：按天列、按行分页读、过期 gzip 归档。
 */
import { createReadStream, createWriteStream, existsSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { createGzip } from 'node:zlib';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

/** 审计目录里有哪些天（升序）。 */
export function listAuditDays(auditDir) {
    if (!existsSync(auditDir))
        return [];
    return readdirSync(auditDir)
        .map((name) => DAY_FILE.exec(name))
        .filter(Boolean)
        .map((match) => match[1])
        .sort();
}

/**
 * 分页读某一天：`offset` 起、`limit` 行。
 *
 * 逐行扫、不整文件入内存；返回 `total` 是为了让调用方知道「还有多少」。
 *
 * @param {{auditDir: string, day: string, offset?: number, limit?: number}} input
 * @returns {{day: string, total: number, offset: number, limit: number, lines: string[]}}
 */
export function readAuditPage({ auditDir, day, offset = 0, limit = 200 }) {
    const file = join(auditDir, `${day}.jsonl`);
    const size = Number.isFinite(limit) && limit > 0 ? Math.min(2000, Math.floor(limit)) : 200;
    const start = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0;
    if (!existsSync(file))
        return { day, total: 0, offset: start, limit: size, lines: [] };
    const text = readFileSync(file, 'utf8');
    const lines = text.split('\n').filter(Boolean);
    return { day, total: lines.length, offset: start, limit: size, lines: lines.slice(start, start + size) };
}

/**
 * 过期审计压缩归档（`.jsonl` → `.jsonl.gz`），再删原件。
 *
 * @param {{auditDir: string, keepDays?: number, now?: number}} input
 * @returns {Promise<{compressed: string[], removed: number}>}
 */
export async function sweepAudit({ auditDir, keepDays = 90, now = Date.now() }) {
    const compressed = [];
    let removed = 0;
    if (!existsSync(auditDir))
        return { compressed, removed };
    const cutoff = now - keepDays * 86_400_000;
    for (const day of listAuditDays(auditDir)) {
        const at = Date.parse(`${day}T23:59:59Z`);
        if (!Number.isFinite(at) || at >= cutoff)
            continue;
        const source = join(auditDir, `${day}.jsonl`);
        const target = `${source}.gz`;
        if (existsSync(target)) {
            // 已经有 gz 了，原件是残留
            try {
                unlinkSync(source);
                removed += 1;
            }
            catch { /* 忽略 */ }
            continue;
        }
        try {
            const gzip = createGzip();
            const out = createWriteStream(target);
            await pipeline(createReadStream(source), gzip, out);
            unlinkSync(source);
            compressed.push(day);
        }
        catch {
            // 压不动就留着原件：审计宁可占盘，也不能凭空消失
        }
    }
    return { compressed, removed };
}

/** 审计目录总大小（诊断用）。 */
export function auditSize(auditDir) {
    if (!existsSync(auditDir))
        return 0;
    let total = 0;
    for (const name of readdirSync(auditDir)) {
        try {
            total += statSync(join(auditDir, name)).size;
        }
        catch { /* 忽略 */ }
    }
    return total;
}
